import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  DEFAULT_PREFERENCES,
  type Capability,
  type EditorPreferences,
  type OpenProject,
  type PreferencesPort,
  type ProjectDocument,
  type TriccRuntime,
} from '@tricc/core'
import { useRegisterCommands } from '../commands/registry.js'
import { unlessHeld, useIgnoreHeldChanges } from './held.js'

/**
 * The runtime provider.
 *
 * An instantiation composes adapters and renders the editor beneath this. A hosted shell
 * replaces the adapters and nothing else about the tree differs
 * (feature/20260825-library-architecture.md §5).
 */

const RuntimeContext = createContext<TriccRuntime | undefined>(undefined)
const OpenProjectContext = createContext<OpenProject | undefined>(undefined)
const PreferencesContext = createContext<PreferencesPort | undefined>(undefined)
/**
 * The document the views edit when it is not the project's own: an open proposal's branch
 * (feature/20261213-proposed-changes.md §5). Set by `ProposalsProvider`.
 */
export const ActiveDocumentContext = createContext<ProjectDocument | undefined>(undefined)
const MainProjectContext = createContext<OpenProject | undefined>(undefined)

export function TriccRuntimeProvider({
  runtime,
  preferences,
  children,
}: {
  runtime: TriccRuntime
  /** Per-viewer editor preferences. Without it the editor uses the defaults. */
  preferences?: PreferencesPort
  children: ReactNode
}) {
  return (
    <RuntimeContext.Provider value={runtime}>
      <PreferencesContext.Provider value={preferences}>{children}</PreferencesContext.Provider>
    </RuntimeContext.Provider>
  )
}

/** The viewer's editor preferences, kept current when they change. */
export function useEditorPreferences(): EditorPreferences {
  const port = useContext(PreferencesContext)
  const [value, setValue] = useState(() => port?.current() ?? DEFAULT_PREFERENCES)
  useEffect(() => {
    if (!port) return
    setValue(port.current())
    return port.onChange(() => setValue(port.current()))
  }, [port])
  return value
}

export function OpenProjectProvider({
  project,
  children,
}: {
  project: OpenProject
  children: ReactNode
}) {
  const runtime = useContext(RuntimeContext)
  const active = useContext(ActiveDocumentContext)
  // A change the host holds back (offline: it asks how to work) is not an error to show.
  useIgnoreHeldChanges()
  // A port that derives notifications from the files reads the open project live.
  useEffect(
    () => runtime?.notifications.attach?.(project.ref.id, project.document),
    [runtime, project],
  )
  // In propose mode every view edits the proposal's branch; saving stays on the project.
  const shown = useMemo(
    () => (active && active !== project.document ? { ...project, document: active } : project),
    [active, project],
  )
  return (
    <MainProjectContext.Provider value={project}>
      <OpenProjectContext.Provider value={shown}>
        <UndoKeys />
        {children}
      </OpenProjectContext.Provider>
    </MainProjectContext.Provider>
  )
}

export function useRuntime(): TriccRuntime {
  const runtime = useContext(RuntimeContext)
  if (!runtime) throw new Error('useRuntime must be used inside a TriccRuntimeProvider')
  return runtime
}

/**
 * The project as opened and saved, also while a proposal is on screen. Saving, the audit log
 * and merging use it; views use `useOpenProject`.
 */
export function useMainProject(): OpenProject {
  const main = useContext(MainProjectContext)
  if (!main) throw new Error('useMainProject must be used inside an OpenProjectProvider')
  return main
}

export function useOpenProject(): OpenProject {
  const open = useContext(OpenProjectContext)
  if (!open) throw new Error('useOpenProject must be used inside an OpenProjectProvider')
  return open
}

/**
 * Re-renders on every document change, local or remote.
 *
 * Subscribing to the whole document is correct for the screens that read project-level
 * data. Per-node subscription (`useNode`) is what the canvas will need at 500 nodes.
 */
export function useProjectSnapshot() {
  const { document } = useOpenProject()
  const [, force] = useState(0)
  useEffect(() => document.subscribe(() => force((n) => n + 1)), [document])
  return document.snapshot()
}

export function useActivity(activityId: string) {
  return useProjectSnapshot().activities[activityId]
}

/**
 * Capability gating.
 *
 * The document refuses writes independently, so this is defence in depth rather than the
 * only guard — a component that forgets to gate still cannot mutate.
 */
export function useCapability(capability: Capability): boolean {
  const runtime = useRuntime()
  const [, force] = useState(0)
  useEffect(() => runtime.identity.onChange(() => force((n) => n + 1)), [runtime])
  return runtime.identity.capabilities().has(capability)
}

/**
 * Whether the views may edit what is on screen. Inside an open proposal's branch,
 * `proposal.write` is enough: the branch never changes the guideline (a contributor).
 * Merging into the guideline asks for `project.write` itself.
 */
export function useCanWrite(): boolean {
  const inBranch = useContext(ActiveDocumentContext) !== undefined
  const write = useCapability('project.write')
  const propose = useCapability('proposal.write')
  return write || (inBranch && propose)
}

/** Start, edit and save proposals (`proposal.write`). */
export function useCanPropose(): boolean {
  return useCapability('proposal.write')
}

export function RequireCapability({
  capability,
  children,
  fallback = null,
}: {
  capability: Capability
  children: ReactNode
  fallback?: ReactNode
}) {
  return useCapability(capability) ? <>{children}</> : <>{fallback}</>
}

/** Mutate the open project, re-rendering afterwards. */
export function useMutate() {
  const { document } = useOpenProject()
  return useCallback(
    (fn: Parameters<typeof document.transact>[0]) => document.transact(fn),
    [document],
  )
}

/**
 * Ctrl+Z undoes the last local change. Ctrl+Shift+Z and Ctrl+Y restore it.
 * Cmd is accepted as well. A search box or an open dialog keeps the browser's own undo.
 */
function UndoKeys() {
  const { document } = useOpenProject()
  const canWrite = useCanWrite()
  useRegisterCommands([
    {
      id: 'edit.undo',
      group: 'Edit',
      label: 'Undo',
      shortcut: 'Ctrl+Z',
      writes: true,
      run: () => unlessHeld(() => document.undo.undo()),
    },
    {
      id: 'edit.redo',
      group: 'Edit',
      label: 'Redo',
      shortcut: 'Ctrl+Shift+Z',
      writes: true,
      run: () => unlessHeld(() => document.undo.redo()),
    },
  ])

  useEffect(() => {
    if (!canWrite) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const redo = key === 'y' || (key === 'z' && event.shiftKey)
      const undo = key === 'z' && !event.shiftKey
      if (!undo && !redo) return
      if (keepsNativeUndo(event.target)) return
      // A dialog is a draft. Undo waits until it closes, so a preview cannot land on a stale id.
      // `document` here is the project document, so the page is reached through the window.
      if (window.document.querySelector('[role="dialog"]')) return
      event.preventDefault()
      unlessHeld(() => (redo ? document.undo.redo() : document.undo.undo()))
    }
    // Capture so a focused field or the canvas cannot swallow the shortcut.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [canWrite, document])

  return null
}

/** Search fields, dialog drafts and CQL editors are not document edits yet. */
function keepsNativeUndo(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const field = target.closest('input, textarea, select, [contenteditable="true"]')
  if (!field) return false
  // A CQL editor keeps its own history (feature/20261128-cql-editor-and-readable-view.md).
  if (field.closest('[data-own-undo]')) return true
  if (field.closest('[role="dialog"]')) return true
  return field instanceof HTMLInputElement && (field.type === 'search' || field.type === 'file')
}
