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
  AuditRecorder,
  auditHeads,
  type AuditAuthor,
  type AuditEntry,
  type AuditQuery,
  type AuditRecorderState,
  type AuditStore,
  type OpenProject,
  type ProjectRef,
} from '@tricc/core'
import { useRuntime } from '../runtime/context.js'

/**
 * Where the pending state of the recorder is kept between sessions, so changes not written
 * before the editor closed unexpectedly are written on the next open
 * (feature/20261213-audit-log.md §2).
 */
export interface AuditRecovery {
  load(ref: ProjectRef): Promise<AuditRecorderState | undefined>
  save(ref: ProjectRef, state: AuditRecorderState): Promise<void>
}

export interface AuditApi {
  /** The project keeps an audit log (`tricc.yaml` `audit: true`). */
  enabled: boolean
  /** The project has not said: an existing project, offered the switch once. */
  undecided: boolean
  /** The author has changes not written to an entry yet. */
  pending: boolean
  /** Write the pending changes as one entry, with an optional note, and wait for it. */
  record(note?: string): Promise<AuditEntry | undefined>
  /** The entries, oldest first. */
  list(query?: AuditQuery): Promise<AuditEntry[]>
  /** Changes whenever an entry is written: a key for reloading lists. */
  version: number
  /** The running recorder while the log is on: a merge writes its entry through it. */
  recorder(): AuditRecorder | undefined
}

const DISABLED: AuditApi = {
  enabled: false,
  undecided: false,
  pending: false,
  record: async () => undefined,
  list: async () => [],
  version: 0,
  recorder: () => undefined,
}

const AuditContext = createContext<AuditApi>(DISABLED)

/** The audit log of the open project, or a disabled one when no provider is mounted. */
export function useAudit(): AuditApi {
  return useContext(AuditContext)
}

/**
 * Runs an `AuditRecorder` on the open project while its audit log is on, writing entries to
 * `store`. Entries are written at the triggers the recorder has (another person's edit on the
 * same part), on `record`, when the page is hidden and when the project closes. Mount it around
 * the project workspace, with the same open project.
 */
export function AuditProvider({
  project,
  store,
  recovery,
  children,
}: {
  project: OpenProject
  store: AuditStore
  recovery?: AuditRecovery
  children: ReactNode
}) {
  const runtime = useRuntime()
  const { document, ref } = project
  const [audit, setAudit] = useState(() => document.snapshot().audit)
  const [version, setVersion] = useState(0)
  const [pending, setPending] = useState(false)
  const recorderRef = useRef<AuditRecorder | undefined>(undefined)

  useEffect(
    () =>
      document.subscribe(() => {
        setAudit(document.snapshot().audit)
        setPending(recorderRef.current?.hasPending ?? false)
      }),
    [document],
  )

  useEffect(() => {
    if (audit !== true) return
    const author = (): AuditAuthor => {
      const me = runtime.identity.current()
      return { kind: 'person', id: me.id, name: me.displayName }
    }
    const recorder = new AuditRecorder(document, {
      author,
      onEntry: async (entry) => {
        await store.append(ref, entry)
        setVersion((v) => v + 1)
      },
      onState: (state) => {
        setPending(state.dirty.length > 0)
        void recovery?.save(ref, state)
      },
    })
    recorderRef.current = recorder
    let live = true
    void (async () => {
      const [entries, saved] = await Promise.all([
        store.list(ref).catch(() => []),
        recovery?.load(ref).catch(() => undefined),
      ])
      if (!live) return
      recorder.follow(auditHeads(entries))
      if (saved) recorder.recover(saved)
    })()
    const onHide = () => {
      if (globalThis.document?.visibilityState === 'hidden') recorder.record()
    }
    globalThis.document?.addEventListener('visibilitychange', onHide)
    return () => {
      live = false
      globalThis.document?.removeEventListener('visibilitychange', onHide)
      recorder.close()
      if (recorderRef.current === recorder) recorderRef.current = undefined
    }
  }, [audit, document, recovery, ref, runtime, store])

  const record = useCallback(async (note?: string) => {
    const recorder = recorderRef.current
    if (!recorder) return undefined
    const entry = recorder.record(note)
    await recorder.whenWritten()
    setPending(recorder.hasPending)
    return entry
  }, [])
  const list = useCallback((query?: AuditQuery) => store.list(ref, query), [ref, store])
  const recorder = useCallback(() => recorderRef.current, [])

  const api = useMemo<AuditApi>(
    () => ({
      enabled: audit === true,
      undecided: audit === undefined,
      pending,
      record,
      list,
      version,
      recorder,
    }),
    [audit, list, pending, record, recorder, version],
  )
  return <AuditContext.Provider value={api}>{children}</AuditContext.Provider>
}
