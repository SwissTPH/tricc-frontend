import { openDB, type IDBPDatabase } from 'idb'
import type { Proposal, ProposalFilesPort, ProposalSource, ProjectRef } from '@tricc/core'

const STORE = 'outbox'

/** A proposal file call waiting to be sent. */
export interface OutboxEntry {
  projectId: string
  projectName: string
  /** The proposal's id; a remove that carries none is keyed by its tag. */
  proposalId: string
  op: 'write' | 'remove'
  /** The whole proposal for a write; what the editor passed for a remove. */
  proposal: Pick<Proposal, 'tag'> & Partial<Proposal>
  /** A write's content. */
  source?: ProposalSource
  /** When the call was made (ms); the queue is sent in this order. */
  at: number
  /** The server's answer when it refused the call: the entry stays until it is accepted or cleared. */
  error?: { reason: string; status?: number }
}

export interface OutboxOptions {
  /** The IndexedDB database holding the queue (the platform names it per person). */
  dbName: string
  /** Whether `error` means the call got no answer (offline), rather than an answer refusing it. */
  unreachable: (error: unknown) => boolean
}

type Call = Pick<OutboxEntry, 'op' | 'proposal' | 'source'>

const keyOf = (proposal: Pick<Proposal, 'tag'> & { id?: string }) => proposal.id ?? proposal.tag

function errorOf(error: unknown): NonNullable<OutboxEntry['error']> {
  const reason = error instanceof Error ? error.message : String(error)
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? { reason, status } : { reason }
}

/**
 * Proposal files that reach the server later (feature/20261223-offline-building-blocks.md §1 E).
 * Wraps any `ProposalFilesPort`: a write or remove that gets no answer is kept in IndexedDB (the
 * last call per proposal wins) and resolves, so the editor goes on; `flush()` sends the queue in
 * order. A call the server answers with a refusal is thrown at once as before; in the queue it
 * stays, with the reason, until it is accepted or `clear()`ed. `read` shows the queued calls over
 * the server's files, so the editor never drops a proposal that is not sent yet.
 */
export class OutboxProposalFiles implements ProposalFilesPort {
  private db: Promise<IDBPDatabase> | undefined
  private readonly listeners = new Set<() => void>()
  private flushing: Promise<{ sent: number; kept: number }> | undefined
  private last = 0

  constructor(
    private readonly inner: ProposalFilesPort,
    private readonly options: OutboxOptions,
  ) {
    if (inner.subscribe) this.subscribe = (ref, onChange) => inner.subscribe!(ref, onChange)
  }

  subscribe?: ProposalFilesPort['subscribe']

  private connect(): Promise<IDBPDatabase> {
    this.db ??= openDB(this.options.dbName, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE))
          db.createObjectStore(STORE, { keyPath: ['projectId', 'proposalId'] })
      },
    })
    return this.db
  }

  /** A strictly increasing time, so two calls in one millisecond keep their order. */
  private now(): number {
    this.last = Math.max(Date.now(), this.last + 1)
    return this.last
  }

  private changed(): void {
    for (const fn of [...this.listeners]) fn()
  }

  async write(ref: ProjectRef, proposal: Proposal, source: ProposalSource): Promise<void> {
    await this.call(ref, { op: 'write', proposal, source }, () =>
      this.inner.write(ref, proposal, source),
    )
  }

  async remove(ref: ProjectRef, proposal: Pick<Proposal, 'tag'> & { id?: string }): Promise<void> {
    await this.call(ref, { op: 'remove', proposal }, () => this.inner.remove(ref, proposal))
  }

  async read(ref: ProjectRef): ReturnType<ProposalFilesPort['read']> {
    const read = await this.inner.read(ref)
    const queued = (await this.pending()).filter((e) => e.projectId === ref.id)
    if (queued.length === 0) return read
    const files = new Map(read.proposals.map((p) => [p.proposal.id, p]))
    for (const e of queued) {
      if (e.op === 'write' && e.source && e.proposal.id) {
        files.set(e.proposal.id, { proposal: e.proposal as Proposal, source: e.source })
      } else if (e.op === 'remove') {
        for (const [id, f] of files)
          if (id === e.proposal.id || f.proposal.tag === e.proposal.tag) files.delete(id)
      }
    }
    return { proposals: [...files.values()], unreadable: read.unreadable }
  }

  private async call(ref: ProjectRef, call: Call, run: () => Promise<void>): Promise<void> {
    const at = this.now()
    try {
      await run()
    } catch (error) {
      if (!this.options.unreachable(error)) throw error
      await this.put({
        ...call,
        projectId: ref.id,
        projectName: ref.name,
        proposalId: keyOf(call.proposal),
        at,
      })
      return
    }
    // Reached the server: an older queued call for the proposal is out of date.
    await this.removeEntry(ref.id, keyOf(call.proposal), at)
  }

  private async put(entry: OutboxEntry): Promise<void> {
    const db = await this.connect()
    await db.put(STORE, entry)
    this.changed()
  }

  /** Deletes the queued entry for the proposal if it was queued before `at`. */
  private async removeEntry(projectId: string, proposalId: string, at: number): Promise<boolean> {
    const db = await this.connect()
    const tx = db.transaction(STORE, 'readwrite')
    const entry = (await tx.store.get([projectId, proposalId])) as OutboxEntry | undefined
    const stale = entry !== undefined && entry.at <= at
    if (stale) await tx.store.delete([projectId, proposalId])
    await tx.done
    if (stale) this.changed()
    return stale
  }

  /** Every queued call, oldest first. */
  async pending(): Promise<OutboxEntry[]> {
    const db = await this.connect()
    const all = (await db.getAll(STORE)) as OutboxEntry[]
    return all.sort((a, b) => a.at - b.at)
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /**
   * Sends the queue in order. An entry leaves it only once sent; one refused stays with the
   * reason, and the rest go on; no answer stops the flush (still offline). One flush at a time.
   */
  flush(): Promise<{ sent: number; kept: number }> {
    this.flushing ??= this.send().finally(() => {
      this.flushing = undefined
    })
    return this.flushing
  }

  private async send(): Promise<{ sent: number; kept: number }> {
    const entries = await this.pending()
    let sent = 0
    for (const [i, e] of entries.entries()) {
      const ref = { id: e.projectId, name: e.projectName }
      try {
        if (e.op === 'write' && e.source)
          await this.inner.write(ref, e.proposal as Proposal, e.source)
        else await this.inner.remove(ref, e.proposal)
      } catch (error) {
        if (this.options.unreachable(error)) return { sent, kept: entries.length - i }
        const db = await this.connect()
        const tx = db.transaction(STORE, 'readwrite')
        const now = (await tx.store.get([e.projectId, e.proposalId])) as OutboxEntry | undefined
        // Unless a newer call replaced it meanwhile.
        if (now?.at === e.at) await tx.store.put({ ...e, error: errorOf(error) })
        await tx.done
        this.changed()
        continue
      }
      // A call made while this one was on its way stays queued.
      await this.removeEntry(e.projectId, e.proposalId, e.at)
      sent++
    }
    return { sent, kept: entries.length - sent }
  }

  /** Empties the queue (sign-out). The host warns before, when there is something in it. */
  async clear(): Promise<void> {
    const db = await this.connect()
    await db.clear(STORE)
    this.changed()
  }
}
