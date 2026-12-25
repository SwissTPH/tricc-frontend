import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import type { Proposal, ProposalFilesPort, ProposalSource } from '@tricc/core'
import { OutboxProposalFiles } from './outbox.js'

/** The proposal outbox (feature/20261223-offline-building-blocks.md §1 E, §3). */

const ref = { id: 'proj', name: 'Project' }

function proposal(id: string, title = `Proposal ${id}`): Proposal {
  return {
    id,
    tag: id,
    title,
    authors: [{ kind: 'person', id: 'u', name: 'Ada' }],
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T00:00:00Z',
    base: '',
    status: 'open',
  }
}

const source = (n: number) =>
  ({ files: { 'activities/a.activity.yaml': `n: ${n}` } }) as unknown as ProposalSource

class Unreachable extends Error {}
class Answered extends Error {
  constructor(readonly status: number) {
    super(`refused (${status})`)
  }
}

/** A server that can be down, and remembers what reached it. */
function server() {
  let down = false
  const refuse = new Map<string, number>()
  const files = new Map<string, { proposal: Proposal; source: ProposalSource }>()
  const calls: string[] = []
  const gate = () => {
    if (down) throw new Unreachable('no answer')
  }
  const inner: ProposalFilesPort = {
    write: vi.fn(async (_ref, p: Proposal, s: ProposalSource) => {
      gate()
      const status = refuse.get(p.id)
      if (status) throw new Answered(status)
      calls.push(`write ${p.id} ${p.title}`)
      files.set(p.id, { proposal: p, source: s })
    }),
    remove: vi.fn(async (_ref, p: { tag: string; id?: string }) => {
      gate()
      calls.push(`remove ${p.id ?? p.tag}`)
      for (const [id, f] of files) if (f.proposal.tag === p.tag) files.delete(id)
    }),
    read: vi.fn(async (r: { id: string }) => {
      gate()
      return { proposals: r.id === ref.id ? [...files.values()] : [], unreadable: [] }
    }),
  }
  return {
    inner,
    files,
    calls,
    down: (value: boolean) => (down = value),
    refuse: (id: string, status: number | undefined) =>
      status ? refuse.set(id, status) : refuse.delete(id),
  }
}

let n = 0
function outbox(inner: ProposalFilesPort) {
  return new OutboxProposalFiles(inner, {
    dbName: `outbox-test-${++n}`,
    unreachable: (e) => e instanceof Unreachable,
  })
}

describe('OutboxProposalFiles', () => {
  it('sends at once while the server answers', async () => {
    const s = server()
    const o = outbox(s.inner)
    await o.write(ref, proposal('p1'), source(1))
    expect(s.calls).toEqual(['write p1 Proposal p1'])
    expect(await o.pending()).toEqual([])
  })

  it('queues a call that gets no answer, and resolves so the editor goes on', async () => {
    const s = server()
    const o = outbox(s.inner)
    const changed = vi.fn()
    o.onChange(changed)
    s.down(true)
    await expect(o.write(ref, proposal('p1'), source(1))).resolves.toBeUndefined()
    const pending = await o.pending()
    expect(pending.map((e) => [e.op, e.proposalId, e.projectId])).toEqual([['write', 'p1', 'proj']])
    expect(changed).toHaveBeenCalled()
  })

  it('keeps the last call per proposal: a later write, or a remove after a write', async () => {
    const s = server()
    const o = outbox(s.inner)
    s.down(true)
    await o.write(ref, proposal('p1', 'first'), source(1))
    await o.write(ref, proposal('p2'), source(1))
    await o.write(ref, proposal('p1', 'second'), source(2))
    expect((await o.pending()).map((e) => `${e.op} ${e.proposalId} ${e.proposal.title}`)).toEqual([
      'write p2 Proposal p2',
      'write p1 second',
    ])
    await o.remove(ref, proposal('p2'))
    expect((await o.pending()).map((e) => `${e.op} ${e.proposalId}`)).toEqual([
      'write p1',
      'remove p2',
    ])
  })

  it('flushes in order, and an entry leaves only once sent', async () => {
    const s = server()
    const o = outbox(s.inner)
    s.down(true)
    await o.write(ref, proposal('p1'), source(1))
    await o.write(ref, proposal('p2'), source(1))
    // Still down: nothing leaves.
    expect(await o.flush()).toEqual({ sent: 0, kept: 2 })
    expect(await o.pending()).toHaveLength(2)
    s.down(false)
    expect(await o.flush()).toEqual({ sent: 2, kept: 0 })
    expect(s.calls).toEqual(['write p1 Proposal p1', 'write p2 Proposal p2'])
    expect(await o.pending()).toEqual([])
  })

  it('keeps answered errors with the reason, and sends them once accepted', async () => {
    const s = server()
    const o = outbox(s.inner)
    s.down(true)
    await o.write(ref, proposal('p1'), source(1))
    await o.write(ref, proposal('p2'), source(1))
    s.down(false)
    s.refuse('p1', 409)
    expect(await o.flush()).toEqual({ sent: 1, kept: 1 })
    const [kept] = await o.pending()
    expect(kept?.proposalId).toBe('p1')
    expect(kept?.error).toEqual({ reason: 'refused (409)', status: 409 })
    s.refuse('p1', undefined)
    await o.flush()
    expect(await o.pending()).toEqual([])
    expect(s.files.has('p1')).toBe(true)
  })

  it('an answered error at once is thrown as before, and not queued', async () => {
    const s = server()
    const o = outbox(s.inner)
    s.refuse('p1', 403)
    await expect(o.write(ref, proposal('p1'), source(1))).rejects.toThrow('refused (403)')
    expect(await o.pending()).toEqual([])
  })

  it('a call that reaches the server replaces a queued one for the same proposal', async () => {
    const s = server()
    const o = outbox(s.inner)
    s.down(true)
    await o.write(ref, proposal('p1', 'old'), source(1))
    s.down(false)
    await o.write(ref, proposal('p1', 'new'), source(2))
    expect(await o.pending()).toEqual([])
    await o.flush()
    expect(s.calls).toEqual(['write p1 new'])
  })

  it('read shows the queued calls over the server files, so nothing unsent is dropped', async () => {
    const s = server()
    const o = outbox(s.inner)
    await o.write(ref, proposal('gone'), source(1))
    s.down(true)
    await o.write(ref, proposal('p1'), source(1))
    await o.remove(ref, proposal('gone'))
    await expect(o.read(ref)).rejects.toThrow('no answer')
    s.down(false)
    const read = await o.read(ref)
    expect(read.proposals.map((p) => p.proposal.id)).toEqual(['p1'])
    // Another project's queue stays out of this one.
    expect((await o.read({ id: 'other', name: 'Other' })).proposals).toEqual([])
  })

  it('clear() empties the queue (sign-out)', async () => {
    const s = server()
    const o = outbox(s.inner)
    s.down(true)
    await o.write(ref, proposal('p1'), source(1))
    await o.clear()
    expect(await o.pending()).toEqual([])
  })

  it('survives a reload: the queue is in IndexedDB', async () => {
    const s = server()
    const dbName = `outbox-reload-${++n}`
    const options = { dbName, unreachable: (e: unknown) => e instanceof Unreachable }
    s.down(true)
    await new OutboxProposalFiles(s.inner, options).write(ref, proposal('p1'), source(1))
    s.down(false)
    const again = new OutboxProposalFiles(s.inner, options)
    expect(await again.pending()).toHaveLength(1)
    await again.flush()
    expect(s.calls).toEqual(['write p1 Proposal p1'])
  })
})
