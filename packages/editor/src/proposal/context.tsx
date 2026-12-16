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
  withAuthor,
  type MergeChoices,
  type MergeResult,
  type OpenProject,
  type Proposal,
  type ProposalAuthor,
  type ProposalBranch,
  type ProposalSource,
  type ProposalStore,
  type ProjectDocumentOptions,
  type ProjectRef,
} from '@tricc/core'
import { ActiveDocumentContext, useRuntime } from '../runtime/context.js'
import { useAudit } from '../audit/context.js'

/**
 * Where proposal files go with the project's own files (`ProposalFiles` in `@tricc/core`):
 * `proposals/<tag>.proposal.json`, so a folder, a repository or an export carries them.
 */
export interface ProposalFilesPort {
  write(ref: ProjectRef, proposal: Proposal, source: ProposalSource): Promise<void>
  remove(ref: ProjectRef, proposal: Pick<Proposal, 'tag'>): Promise<void>
  read(ref: ProjectRef): Promise<{
    proposals: { proposal: Proposal; source: ProposalSource }[]
    unreadable: { path: string; reason: string }[]
  }>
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
  /** Start a proposal from the guideline as it is now and switch to it. */
  start(meta: { tag: string; title: string; summary?: string }): Promise<Proposal>
  /** Edit an open proposal. */
  open(id: string): Promise<void>
  /** Back to the guideline. The proposal is kept. */
  leave(): Promise<void>
  /** The proposal's branch: its document and the guideline it started from. */
  load(id: string): Promise<ProposalBranch>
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
  start: () => Promise.reject(new Error('No proposals here.')),
  open: async () => undefined,
  leave: async () => undefined,
  load: () => Promise.reject(new Error('No proposals here.')),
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
  /** Branches loaded this session, by proposal id. */
  const loaded = useRef(new Map<string, Loaded>())
  /** Proposals known only from their file, until their branch is rebuilt. */
  const fromFiles = useRef(new Map<string, ProposalSource>())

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

  /** Store the proposal (with its branch when given) and rewrite its file. */
  const persist = useCallback(
    async (proposal: Proposal, entry?: Loaded) => {
      const known = loaded.current.get(proposal.id)
      const l = entry ?? known
      if (l) l.branch = { ...l.branch, proposal }
      // Read the branch before waiting: the project may close (and the branch go) meanwhile.
      const docs = l ? { state: l.branch.document.encodeState(), base: l.base } : undefined
      const source = l ? branchSource(l.branch) : fromFiles.current.get(proposal.id)
      await store.save(ref, proposal, docs)
      if (files && source) await files.write(ref, proposal, source)
    },
    [files, ref, store],
  )

  // Proposals that arrived as files (a repository, an import of the project) join the store.
  useEffect(() => {
    let live = true
    void (async () => {
      if (files) {
        const read = await files.read(ref).catch(() => ({ proposals: [], unreadable: [] }))
        if (!live) return
        setUnreadable(read.unreadable)
        const stored = new Set((await store.list(ref)).map((p) => p.id))
        for (const { proposal, source } of read.proposals) {
          if (stored.has(proposal.id)) continue
          fromFiles.current.set(proposal.id, source)
          await store.save(ref, proposal)
        }
      }
      if (live) await refresh()
    })()
    return () => {
      live = false
    }
  }, [files, ref, refresh, store])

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

  // Edits on the open branch: the editor joins its authors, and it is stored a moment later.
  useEffect(() => {
    if (!active) return
    const doc = active.branch.document
    let timer: ReturnType<typeof setTimeout> | undefined
    let joined = false
    const flush = async () => {
      timer = undefined
      const current = loaded.current.get(active.branch.proposal.id) ?? active
      let proposal = current.branch.proposal
      if (!joined) {
        proposal = withAuthor(proposal, me())
        joined = true
      } else {
        proposal = { ...proposal, updatedAt: new Date().toISOString() }
      }
      await persist(proposal, current)
      await refresh()
    }
    const off = doc.subscribe(() => {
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
    return () => {
      for (const l of branches.values()) l.branch.document.destroy()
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

  const leave = useCallback(async () => setActive(undefined), [])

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
      await store.remove(ref, id)
      await files?.remove(ref, proposal)
      loaded.current.get(id)?.branch.document.destroy()
      loaded.current.delete(id)
      fromFiles.current.delete(id)
      await refresh()
    },
    [files, proposalOf, ref, refresh, store],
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
      start,
      open,
      leave,
      load,
      merge,
      discard,
      remove,
      removeClosed,
      importFile,
      fileOf,
    }),
    [
      active,
      discard,
      fileOf,
      importFile,
      leave,
      load,
      merge,
      open,
      proposals,
      remove,
      removeClosed,
      start,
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
