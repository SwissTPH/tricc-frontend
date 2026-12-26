import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  PROPOSAL_TAG,
  ProjectDocument,
  applyMerge,
  branchCapabilities,
  branchFromSource,
  branchSource,
  decodeProposalFile,
  encodeProposalFile,
  forkProposal,
  markMerged,
  mergeAllowed,
  openBranch,
  planMerge,
  resolveInProposal,
  withAuthor,
  type ElementKey,
  type ElementValue,
  type MergeChoices,
  type MergeResult,
  type OpenProject,
  type Proposal,
  type ProposalAuthor,
  type ProposalBranch,
  type ProposalSource,
  type ProposalStore,
  type ProjectDocumentOptions,
  type ProposalFilesPort,
} from '@tricc/core'
import { ActiveDocumentContext, useRuntime } from '../runtime/context.js'
import { useAudit } from '../audit/context.js'

export type { ProposalFilesPort }

/** How a review was left for "Open in the proposal", to show it again as it was. */
export interface ReviewView {
  /** The item selected in Changes. */
  selected?: string
  /** Display only conflicts. */
  onlyConflicts?: boolean
  tab?: 'proposal' | 'changes' | 'problems'
}

/** A review left for the proposal (`openAt`): which one, how, and what was open before. */
export interface ReviewReturn {
  id: string
  view: ReviewView
  /** The proposal open in propose mode before, or none: the guideline. */
  previous: string | undefined
}

export interface ProposalsApi {
  /** Whether a provider is mounted: without one, the proposal tools are hidden. */
  available: boolean
  /** Every proposal of the project, most recently updated first. */
  proposals: Proposal[]
  /** The proposal being edited (propose mode), or none: the guideline itself. */
  active: Proposal | undefined
  /** Proposal files of the project that could not be read, with the reason. */
  unreadable: { path: string; reason: string }[]
  /**
   * Proposals changed elsewhere while this browser has edits on them not yet written to their
   * file: this browser's copy is kept; `reload` takes the other one.
   */
  changedElsewhere: string[]
  /** Read the proposal files again: new ones join, newer ones replace, gone ones are dropped. */
  sync(): Promise<void>
  /** Take the proposal's file as it is now, dropping this browser's edits on it. */
  reload(id: string): Promise<void>
  /** The proposal whose review is open, if any. */
  reviewing: string | undefined
  /**
   * Open the review of a proposal (a host's link, a notification), or close it with undefined.
   * `ProposalsButton` shows it.
   */
  review(id: string | undefined): void
  /** Start a proposal from the guideline as it is now and switch to it. */
  start(meta: { tag: string; title: string; summary?: string }): Promise<Proposal>
  /** Edit an open proposal. */
  open(id: string): Promise<void>
  /** Back to the guideline. The proposal is kept. */
  leave(): Promise<void>
  /** The proposal's branch: its document and the guideline it started from. */
  load(id: string): Promise<ProposalBranch>
  /**
   * Resolve a conflict in place (feature/20261226-merge-conflicts.md): the element gets `value` in
   * the proposal, and its base becomes the guideline's value now. Recorded and saved like any edit
   * of the proposal; the guideline is untouched. Returns the branch to plan with.
   */
  resolve(id: string, key: ElementKey, value: ElementValue | undefined): Promise<ProposalBranch>
  /**
   * "Open in the proposal": edit the proposal, show the element (`jump`) and close the review,
   * remembering how it was left (`returnTo`).
   */
  openAt(id: string, key: ElementKey, view: ReviewView): Promise<void>
  /** The element to show after `openAt`; `seq` changes on every request. The workspace follows it. */
  jump: { key: ElementKey; seq: number } | undefined
  /** The review left by `openAt`, until `backToReview` or leaving the proposal. */
  returnTo: ReviewReturn | undefined
  /** Back to the review left by `openAt`, as it was, in the mode it was opened from. */
  backToReview(): Promise<void>
  /** How the review being opened by `backToReview` was left; undefined for any other review. */
  resume: (ReviewView & { id: string }) | undefined
  /** Merge into the guideline (one undo step, one audit entry). */
  merge(
    id: string,
    choices: MergeChoices,
    note?: string,
    only?: Iterable<string>,
  ): Promise<MergeResult>
  /** Close without changes. */
  discard(id: string): Promise<void>
  /** Delete a merged or discarded proposal, or all of them. */
  remove(id: string): Promise<void>
  removeClosed(): Promise<void>
  /** Read a proposal file and keep it. @throws with the reason when it cannot be used. */
  importFile(text: string): Promise<Proposal>
  /** The proposal as a file, for Download. */
  fileOf(id: string): Promise<{ name: string; text: string }>
}

const NONE: ProposalsApi = {
  available: false,
  proposals: [],
  active: undefined,
  unreadable: [],
  changedElsewhere: [],
  sync: async () => undefined,
  reload: async () => undefined,
  reviewing: undefined,
  review: () => undefined,
  start: () => Promise.reject(new Error('No proposals here.')),
  open: async () => undefined,
  leave: async () => undefined,
  load: () => Promise.reject(new Error('No proposals here.')),
  resolve: () => Promise.reject(new Error('No proposals here.')),
  openAt: async () => undefined,
  jump: undefined,
  returnTo: undefined,
  backToReview: async () => undefined,
  resume: undefined,
  merge: () => Promise.reject(new Error('No proposals here.')),
  discard: async () => undefined,
  remove: async () => undefined,
  removeClosed: async () => undefined,
  importFile: () => Promise.reject(new Error('No proposals here.')),
  fileOf: () => Promise.reject(new Error('No proposals here.')),
}

const ProposalsContext = createContext<ProposalsApi>(NONE)

/** The project's proposals, or an empty, unavailable set when no provider is mounted. */
export function useProposals(): ProposalsApi {
  return useContext(ProposalsContext)
}

/** How long the branch waits after an edit before it is stored and its file rewritten. */
const SAVE_DELAY_MS = 800

interface Loaded {
  branch: ProposalBranch
  /** The base document's state, stored beside the branch. */
  base: Uint8Array
}

/**
 * Proposals of the open project (feature/20261213-proposed-changes.md §4, §5). Mount it around
 * the project workspace, inside the `AuditProvider`, with the same open project. While a proposal
 * is open every view edits its branch; the guideline, its saving and its audit log are untouched
 * until Merge.
 */
export function ProposalsProvider({
  project,
  store,
  files,
  children,
}: {
  project: OpenProject
  store: ProposalStore
  files?: ProposalFilesPort
  children: ReactNode
}) {
  const runtime = useRuntime()
  const audit = useAudit()
  const { ref, document: main } = project
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [active, setActive] = useState<Loaded | undefined>(undefined)
  const [unreadable, setUnreadable] = useState<{ path: string; reason: string }[]>([])
  const [reviewing, setReviewing] = useState<string | undefined>(undefined)
  const [jump, setJump] = useState<{ key: ElementKey; seq: number } | undefined>(undefined)
  const [returnTo, setReturnTo] = useState<ReviewReturn | undefined>(undefined)
  const [resume, setResume] = useState<(ReviewView & { id: string }) | undefined>(undefined)
  /** Any review but the one `backToReview` opens starts afresh. */
  const review = useCallback((id: string | undefined) => {
    setResume(undefined)
    setReviewing(id)
  }, [])
  /** Branches loaded this session, by proposal id. */
  const loaded = useRef(new Map<string, Loaded>())
  /** Proposals known only from their file, until their branch is rebuilt. */
  const fromFiles = useRef(new Map<string, ProposalSource>())
  /** Branches replaced by a newer file; a review may still show one, so destroyed on close. */
  const retired = useRef<Loaded[]>([])
  /** Proposals with branch edits made here and not yet handed to their file. */
  const dirty = useRef(new Set<string>())
  /** Proposals being stored or written right now, with how many writes. */
  const writing = useRef(new Map<string, number>())
  /** Proposals changed elsewhere while this browser had unsaved edits on them. */
  const elsewhere = useRef(new Set<string>())
  const [changedElsewhere, setChangedElsewhere] = useState<string[]>([])
  /** Stops the open branch's pending save, by proposal id (`reload` drops those edits). */
  const cancelSave = useRef(new Map<string, () => void>())
  /** The open proposal, for the re-reads (which outlive a render). */
  const activeRef = useRef(active)
  useEffect(() => {
    activeRef.current = active
  }, [active])

  const me = useCallback((): ProposalAuthor => {
    const who = runtime.identity.current()
    return { kind: 'person', id: who.id, name: who.displayName }
  }, [runtime])

  const docOptions = useCallback(
    (): ProjectDocumentOptions => ({
      // A branch never changes the guideline: proposal.write is enough to edit it.
      capabilities: () => branchCapabilities(runtime.identity.capabilities()),
      discussionDoc: main.discussionDoc,
    }),
    [main, runtime],
  )

  const refresh = useCallback(async () => {
    setProposals(await store.list(ref))
  }, [ref, store])

  /** Count a write of the proposal while it runs: a re-read leaves the proposal alone meanwhile. */
  const whileWriting = useCallback(async <T,>(id: string, fn: () => Promise<T>): Promise<T> => {
    writing.current.set(id, (writing.current.get(id) ?? 0) + 1)
    try {
      return await fn()
    } finally {
      const n = (writing.current.get(id) ?? 1) - 1
      if (n > 0) writing.current.set(id, n)
      else writing.current.delete(id)
    }
  }, [])

  /** Store the proposal (with its branch when given) and rewrite its file. */
  const persist = useCallback(
    async (proposal: Proposal, entry?: Loaded) => {
      const known = loaded.current.get(proposal.id)
      const l = entry ?? known
      if (l) l.branch = { ...l.branch, proposal }
      // Read the branch before waiting: the project may close (and the branch go) meanwhile.
      const docs = l ? { state: l.branch.document.encodeState(), base: l.base } : undefined
      const source = l ? branchSource(l.branch) : fromFiles.current.get(proposal.id)
      await whileWriting(proposal.id, async () => {
        await store.save(ref, proposal, docs)
        if (files && source) await files.write(ref, proposal, source)
      })
    },
    [files, ref, store, whileWriting],
  )

  const load = useCallback(
    async (id: string): Promise<ProposalBranch> => {
      const known = loaded.current.get(id)
      if (known) return known.branch
      const stored = await store.load(ref, id)
      if (!stored) throw new Error('That proposal is not in this project.')
      let entry: Loaded
      if (stored.state && stored.base) {
        entry = {
          branch: openBranch(stored.proposal, stored.state, stored.base, docOptions()),
          base: stored.base,
        }
      } else {
        let source = fromFiles.current.get(id)
        if (!source && files) {
          const read = await files.read(ref)
          source = read.proposals.find((p) => p.proposal.id === id)?.source
        }
        if (!source) throw new Error('The proposal has no changes stored with it.')
        const branch = branchFromSource(main, stored.proposal, source, docOptions())
        entry = { branch, base: ProjectDocument.fromProject(branch.base).encodeState() }
        fromFiles.current.delete(id)
        await store.save(ref, stored.proposal, {
          state: branch.document.encodeState(),
          base: entry.base,
        })
      }
      loaded.current.set(id, entry)
      return entry.branch
    },
    [docOptions, files, main, ref, store],
  )

  /** This browser has edits on the proposal that its file does not have yet. */
  const unsavedHere = useCallback(
    (id: string) => dirty.current.has(id) || writing.current.has(id),
    [],
  )

  /** Forget the loaded branch; a review still showing it loads the new one. */
  const retire = useCallback((id: string) => {
    const l = loaded.current.get(id)
    if (l) retired.current.push(l)
    loaded.current.delete(id)
    cancelSave.current.get(id)?.()
  }, [])

  /** The proposal's file replaces this browser's copy (its branch is rebuilt from the file). */
  const replace = useCallback(
    async (proposal: Proposal, source: ProposalSource) => {
      const id = proposal.id
      await store.remove(ref, id)
      await store.save(ref, proposal)
      fromFiles.current.set(id, source)
      retire(id)
      dirty.current.delete(id)
      elsewhere.current.delete(id)
      if (activeRef.current?.branch.proposal.id !== id) return
      if (proposal.status !== 'open') {
        setActive(undefined)
        return
      }
      await load(id)
      const entry = loaded.current.get(id)
      // The person keeps editing the proposal, now with the other edits in it.
      if (entry) setActive(entry)
    },
    [load, ref, retire, store],
  )

  /** The proposal's file is gone (withdrawn, deleted elsewhere): so is this browser's copy. */
  const drop = useCallback(
    async (id: string) => {
      await store.remove(ref, id)
      fromFiles.current.delete(id)
      retire(id)
      dirty.current.delete(id)
      elsewhere.current.delete(id)
      if (activeRef.current?.branch.proposal.id === id) setActive(undefined)
    },
    [ref, retire, store],
  )

  /**
   * The files as they are now against this browser's store: a file not in the store joins it, a
   * newer file replaces the stored copy unless this browser has unsaved edits on it (then it is
   * kept and listed in `changedElsewhere`), a stored proposal without a file is dropped.
   */
  const readFiles = useCallback(async () => {
    if (files) {
      let read: Awaited<ReturnType<ProposalFilesPort['read']>>
      try {
        read = await files.read(ref)
      } catch {
        // Offline or refused: keep what this browser has, and try again on the next occasion.
        return
      }
      setUnreadable(read.unreadable)
      const stored = new Map((await store.list(ref)).map((p) => [p.id, p]))
      const onServer = new Set<string>()
      for (const { proposal, source } of read.proposals) {
        onServer.add(proposal.id)
        const mine = stored.get(proposal.id)
        if (unsavedHere(proposal.id)) {
          if (mine && Date.parse(proposal.updatedAt) > Date.parse(mine.updatedAt))
            elsewhere.current.add(proposal.id)
          continue
        }
        if (!mine) {
          fromFiles.current.set(proposal.id, source)
          await store.save(ref, proposal)
        } else if (Date.parse(proposal.updatedAt) > Date.parse(mine.updatedAt)) {
          await replace(proposal, source)
        }
      }
      for (const id of stored.keys()) {
        if (!onServer.has(id) && !unsavedHere(id)) await drop(id)
      }
      setChangedElsewhere([...elsewhere.current])
    }
    await refresh()
  }, [drop, files, ref, refresh, replace, store, unsavedHere])

  /** One read at a time; a request while one runs reads once more after it. */
  const syncing = useRef<Promise<void> | undefined>(undefined)
  const again = useRef(false)
  const sync = useCallback((): Promise<void> => {
    if (syncing.current) {
      again.current = true
      return syncing.current
    }
    const run = async () => {
      do {
        again.current = false
        await readFiles()
      } while (again.current)
    }
    syncing.current = run().finally(() => {
      syncing.current = undefined
    })
    return syncing.current
  }, [readFiles])

  // Proposal files that arrived (a repository, an import, someone else on the platform) join the
  // store: when the project opens, when the tab gets the focus back, and when the host says so.
  useEffect(() => {
    void sync()
    const onFocus = () => {
      if (globalThis.document?.visibilityState !== 'hidden') void sync()
    }
    globalThis.window?.addEventListener('focus', onFocus)
    globalThis.document?.addEventListener('visibilitychange', onFocus)
    const off = files?.subscribe?.(ref, () => void sync())
    return () => {
      globalThis.window?.removeEventListener('focus', onFocus)
      globalThis.document?.removeEventListener('visibilitychange', onFocus)
      off?.()
    }
  }, [files, ref, sync])

  const reload = useCallback(
    async (id: string) => {
      cancelSave.current.get(id)?.()
      dirty.current.delete(id)
      const read = files ? await files.read(ref) : undefined
      const found = read?.proposals.find((p) => p.proposal.id === id)
      if (found) await replace(found.proposal, found.source)
      else if (files) await drop(id)
      setChangedElsewhere([...elsewhere.current])
      await refresh()
    },
    [drop, files, ref, refresh, replace],
  )

  // Edits on the open branch: the editor joins its authors, and it is stored a moment later.
  useEffect(() => {
    if (!active) return
    const doc = active.branch.document
    let timer: ReturnType<typeof setTimeout> | undefined
    let joined = false
    const id = active.branch.proposal.id
    const flush = async () => {
      timer = undefined
      const current = loaded.current.get(id) ?? active
      dirty.current.delete(id)
      let proposal = current.branch.proposal
      if (!joined) {
        proposal = withAuthor(proposal, me())
        joined = true
      } else {
        proposal = { ...proposal, updatedAt: new Date().toISOString() }
      }
      try {
        await persist(proposal, current)
      } catch {
        // Not written (offline, refused): the edits stay unsaved here and are sent with the next.
        dirty.current.add(id)
        return
      }
      await refresh()
    }
    const cancels = cancelSave.current
    cancels.set(id, () => {
      if (timer) clearTimeout(timer)
      timer = undefined
    })
    const off = doc.subscribe(() => {
      dirty.current.add(id)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void flush(), SAVE_DELAY_MS)
    })
    const onHide = () => {
      if (globalThis.document?.visibilityState === 'hidden' && timer) {
        clearTimeout(timer)
        void flush()
      }
    }
    globalThis.document?.addEventListener('visibilitychange', onHide)
    return () => {
      off()
      cancels.delete(id)
      globalThis.document?.removeEventListener('visibilitychange', onHide)
      if (timer) {
        clearTimeout(timer)
        void flush()
      }
    }
  }, [active, me, persist, refresh])

  // Branches are only memory while the project is open.
  useEffect(() => {
    const branches = loaded.current
    const old = retired.current
    return () => {
      for (const l of branches.values()) l.branch.document.destroy()
      for (const l of old.splice(0)) l.branch.document.destroy()
      branches.clear()
    }
  }, [main])

  const start = useCallback(
    async (meta: { tag: string; title: string; summary?: string }) => {
      const tag = meta.tag.trim()
      const title = meta.title.trim()
      if (!PROPOSAL_TAG.test(tag))
        throw new Error('The tag is letters, digits, - and _ (up to 64), starting with a letter.')
      if (!title) throw new Error('Give the proposal a title.')
      if ((await store.list(ref)).some((p) => p.tag === tag))
        throw new Error(`A proposal tagged ${tag} exists already.`)
      const summary = meta.summary?.trim()
      const branch = forkProposal(
        main,
        { tag, title, ...(summary ? { summary } : {}), author: me() },
        docOptions(),
      )
      const entry: Loaded = { branch, base: main.encodeState() }
      loaded.current.set(branch.proposal.id, entry)
      await persist(branch.proposal, entry)
      await refresh()
      setActive(entry)
      return branch.proposal
    },
    [docOptions, main, me, persist, ref, refresh, store],
  )

  const open = useCallback(
    async (id: string) => {
      await load(id)
      const entry = loaded.current.get(id)!
      if (entry.branch.proposal.status !== 'open')
        throw new Error(`The proposal is ${entry.branch.proposal.status}.`)
      setActive(entry)
    },
    [load],
  )

  const leave = useCallback(async () => {
    setReturnTo(undefined)
    setActive(undefined)
  }, [])

  const resolve = useCallback(
    async (id: string, key: ElementKey, value: ElementValue | undefined) => {
      await load(id)
      const entry = loaded.current.get(id)!
      if (entry.branch.proposal.status !== 'open')
        throw new Error(`The proposal is ${entry.branch.proposal.status}.`)
      const next = resolveInProposal(main, entry.branch, key, value)
      // The same entry the open branch and its saving use: they see the new base too.
      entry.branch = next
      entry.base = ProjectDocument.fromProject(next.base).encodeState()
      if (activeRef.current?.branch.proposal.id !== id) {
        // Not open in propose mode: nothing else saves it, so it is saved now.
        await persist(withAuthor(next.proposal, me()), entry)
        await refresh()
      }
      return entry.branch
    },
    [load, main, me, persist, refresh],
  )

  const openAt = useCallback(
    async (id: string, key: ElementKey, view: ReviewView) => {
      const previous = activeRef.current?.branch.proposal.id
      await open(id)
      setReturnTo({ id, view, previous })
      setJump({ key, seq: Date.now() })
      review(undefined)
    },
    [open, review],
  )

  const backToReview = useCallback(async () => {
    const back = returnTo
    if (!back) return
    setReturnTo(undefined)
    if (back.previous !== back.id) {
      if (back.previous) await open(back.previous)
      else setActive(undefined)
    }
    setResume({ id: back.id, ...back.view })
    setReviewing(back.id)
  }, [open, returnTo])

  const proposalOf = useCallback(
    async (id: string) => {
      const l = loaded.current.get(id)
      if (l) return l.branch.proposal
      const stored = await store.load(ref, id)
      if (!stored) throw new Error('That proposal is not in this project.')
      return stored.proposal
    },
    [ref, store],
  )

  const merge = useCallback(
    async (id: string, choices: MergeChoices, note?: string, only?: Iterable<string>) => {
      const branch = await load(id)
      const allowed = mergeAllowed(branch.proposal, {
        capabilities: runtime.identity.capabilities(),
      })
      if (!allowed.ok) throw new Error(allowed.reason)
      const recorder = audit.recorder()
      const result = applyMerge(main, branchSource(branch), choices, {
        proposal: branch.proposal,
        ...(note ? { note } : {}),
        ...(recorder ? { recorder } : {}),
        ...(only ? { only } : {}),
      })
      if (!result.ok) return result
      await recorder?.whenWritten()
      // A partial merge leaves the proposal open while something in it still differs.
      const rest = planMerge(main, branchSource(branch)).items.filter(
        (i) => i.state === 'take' || i.state === 'conflict' || i.state === 'unsupported',
      )
      if (rest.length > 0) {
        await persist({ ...branch.proposal, updatedAt: new Date().toISOString() })
        await refresh()
        return result
      }
      if (active?.branch.proposal.id === id) setActive(undefined)
      await persist(markMerged(branch.proposal, me(), result.entry))
      await refresh()
      return result
    },
    [active, audit, load, main, me, persist, refresh, runtime],
  )

  const discard = useCallback(
    async (id: string) => {
      const proposal = await proposalOf(id)
      if (active?.branch.proposal.id === id) setActive(undefined)
      await persist({ ...proposal, status: 'discarded', updatedAt: new Date().toISOString() })
      await refresh()
    },
    [active, persist, proposalOf, refresh],
  )

  const remove = useCallback(
    async (id: string) => {
      const proposal = await proposalOf(id)
      if (proposal.status === 'open') throw new Error('Merge or discard the proposal first.')
      await whileWriting(id, async () => {
        await store.remove(ref, id)
        await files?.remove(ref, proposal)
      })
      loaded.current.get(id)?.branch.document.destroy()
      loaded.current.delete(id)
      fromFiles.current.delete(id)
      await refresh()
    },
    [files, proposalOf, ref, refresh, store, whileWriting],
  )

  const removeClosed = useCallback(async () => {
    for (const p of await store.list(ref)) if (p.status !== 'open') await remove(p.id)
  }, [ref, remove, store])

  const importFile = useCallback(
    async (text: string) => {
      const { proposal, source } = decodeProposalFile(text)
      const known = await store.list(ref)
      if (known.some((p) => p.id === proposal.id))
        throw new Error(`The proposal “${proposal.title}” is in this project already.`)
      if (known.some((p) => p.tag === proposal.tag))
        throw new Error(`A proposal tagged ${proposal.tag} exists already.`)
      // Rebuilt now, so a change this guideline cannot take is refused before anything is kept.
      const branch = branchFromSource(main, proposal, source, docOptions())
      const entry: Loaded = {
        branch,
        base: ProjectDocument.fromProject(branch.base).encodeState(),
      }
      loaded.current.set(proposal.id, entry)
      await persist(proposal, entry)
      await refresh()
      return proposal
    },
    [docOptions, main, persist, ref, refresh, store],
  )

  const fileOf = useCallback(
    async (id: string) => {
      const branch = await load(id)
      return {
        name: `${branch.proposal.tag}.proposal.json`,
        text: encodeProposalFile(branch.proposal, branchSource(branch)),
      }
    },
    [load],
  )

  const api = useMemo<ProposalsApi>(
    () => ({
      available: true,
      proposals,
      active: active
        ? (proposals.find((p) => p.id === active.branch.proposal.id) ?? active.branch.proposal)
        : undefined,
      unreadable,
      changedElsewhere,
      sync,
      reload,
      reviewing,
      review,
      start,
      open,
      leave,
      load,
      resolve,
      openAt,
      jump,
      returnTo,
      backToReview,
      resume,
      merge,
      discard,
      remove,
      removeClosed,
      importFile,
      fileOf,
    }),
    [
      active,
      backToReview,
      changedElsewhere,
      discard,
      fileOf,
      importFile,
      jump,
      leave,
      load,
      merge,
      open,
      openAt,
      proposals,
      reload,
      remove,
      removeClosed,
      resolve,
      resume,
      returnTo,
      review,
      reviewing,
      start,
      sync,
      unreadable,
    ],
  )

  return (
    <ProposalsContext.Provider value={api}>
      <ActiveDocumentContext.Provider value={active?.branch.document}>
        {children}
      </ActiveDocumentContext.Provider>
    </ProposalsContext.Provider>
  )
}
