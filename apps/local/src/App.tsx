import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import {
  ARCHIVE_EXTENSION,
  LABEL_CHARS_MAX,
  LABEL_CHARS_MIN,
  IMAGE_WIDTH_MAX,
  IMAGE_WIDTH_MIN,
  NODE_GAP_MAX,
  NODE_GAP_MIN,
  LABEL_LINES_MAX,
  LABEL_LINES_MIN,
  isAuditPath,
  isProposalPath,
  toArchive,
  writeProject,
  type OpenProject,
  type ProjectRef,
  type DiagramStyle,
} from '@tricc/core'
import {
  AuditProvider,
  Button,
  Dialog,
  DiscussionsButton,
  HistoryButton,
  Input,
  NotificationBell,
  ProfileFields,
  ProposalsButton,
  ProposalsProvider,
  HistoryButtons,
  ProjectWorkspace,
  routeFromPath,
  routeToPath,
  Textarea,
  TriccRuntimeProvider,
  useAudit,
  useSave,
  useThemeMode,
  Icon,
  type ThemeMode,
  type WorkspaceRoute,
} from '@tricc/editor'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import { requestDurableStorage } from '@tricc/adapters-local'
import type { LocalRuntime } from './adapters.js'
import { TopBar } from './shell/TopBar.js'
import { PreferencesContext, usePreferencesPanel } from './shell/preferences-panel.js'
import { HomePage } from './home/HomePage.js'
import { deleteNote, deleteProject } from './projects.js'
import {
  ChooseCopyDialog,
  RepoTools,
  checkCopy,
  fetchBranch,
  needsChoice,
  repositoryOfFiles,
  writeBranch,
  type CopyCheck,
  type FetchedBranch,
} from './git/ui.js'

export function App({ local }: { local: LocalRuntime }) {
  const [storageLabel, setStorageLabel] = useState(defaultStorageLabel(local))
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Preferences open over the current page rather than replacing it, so closing them returns
  // to the same activity, selection and side view (feature/20261109-preferences-close.md).
  // A direct /preferences link opens them over the home page; closing goes home.
  const [prefsOpen, setPrefsOpen] = useState(pathname === '/preferences')
  const panel = useMemo(() => {
    const close = () => {
      setPrefsOpen(false)
      if (pathname === '/preferences') navigate('/', { replace: true })
    }
    return {
      open: prefsOpen || pathname === '/preferences',
      close,
      toggle: () => (prefsOpen || pathname === '/preferences' ? close() : setPrefsOpen(true)),
    }
  }, [prefsOpen, pathname, navigate])
  return (
    <TriccRuntimeProvider runtime={local.runtime} preferences={local.preferences}>
      <PreferencesContext.Provider value={panel}>
        <Routes>
          <Route
            path="/"
            element={
              <Shell local={local} storageLabel={storageLabel}>
                <HomePage local={local} />
              </Shell>
            }
          />
          <Route
            path="/project/:id/*"
            element={
              <ProjectPage
                local={local}
                storageLabel={storageLabel}
                onStorageLabel={setStorageLabel}
              />
            }
          />
          <Route
            path="/preferences"
            element={
              <Shell local={local} storageLabel={storageLabel}>
                <HomePage local={local} />
              </Shell>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </PreferencesContext.Provider>
    </TriccRuntimeProvider>
  )
}

/** Shown beside the storage label while the browser may delete what it keeps. */
const MAY_BE_DELETED =
  'This browser has not agreed to keep its data: it may delete this project when disk space runs low. Export a copy, or save it to a folder, to keep it safe.'

function Shell({
  local,
  storageLabel,
  storageWarning,
  tools,
  crumbs,
  bell,
  children,
}: {
  local: LocalRuntime
  storageLabel: string
  /** Why what the label names may not last; shown as a warning next to it. */
  storageWarning?: string
  tools?: ReactNode
  /** Where the author is, in place of the app name: inside a project. */
  crumbs?: ReactNode
  /** The project's own bell; without one, the bell gathers every project. */
  bell?: ReactNode
  children: ReactNode
}) {
  const prefs = usePreferencesPanel()
  return (
    <>
      <TopBar
        local={local}
        storageLabel={storageLabel}
        storageWarning={storageWarning}
        tools={tools}
        crumbs={crumbs}
        bell={bell ?? <AllProjectsBell />}
      />
      <main>
        {children}
        {/* Over the page, not in its place: the page keeps its state while they are open. */}
        {prefs.open && (
          <div className="tricc-preferences-overlay">
            <Preferences local={local} onClose={prefs.close} />
          </div>
        )}
      </main>
    </>
  )
}

/** Home: notifications from every project; one opens its project. */
function AllProjectsBell() {
  const navigate = useNavigate()
  return (
    <NotificationBell onOpen={(n) => navigate(`/project/${encodeURIComponent(n.projectId)}`)} />
  )
}

/** Download the open project as a single file, with its audit log and proposals. */
function ExportButton({ open, local }: { open: OpenProject; local: LocalRuntime }) {
  const audit = useAudit()
  return (
    <Button
      variant="outline"
      size="sm"
      type="button"
      data-testid="export-archive"
      onClick={async () => {
        // Pending changes are written to the audit log first, so the export carries them.
        await audit.record()
        const files = writeProject(open.document.snapshot())
        const stored = await local.persistence.read(open.ref).catch(() => ({}))
        for (const [path, content] of Object.entries(stored)) {
          if (isAuditPath(path) || isProposalPath(path)) files[path] = content
        }
        const bytes = toArchive(files)
        // Copy into a plain ArrayBuffer: a Uint8Array may be backed by a SharedArrayBuffer,
        // which Blob does not accept.
        const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/zip' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `${open.ref.name || 'project'}${ARCHIVE_EXTENSION}`
        a.click()
        URL.revokeObjectURL(url)
      }}
    >
      Export {ARCHIVE_EXTENSION}
    </Button>
  )
}

function defaultStorageLabel(local: LocalRuntime): string {
  return local.canUseFolders
    ? 'New projects are kept in this browser until you save them to a folder'
    : 'This browser cannot write to a folder, so projects are kept in browser storage'
}

/** Opens the project from the URL, then hands it to the shared workspace. */
function ProjectPage({
  local,
  storageLabel,
  onStorageLabel,
}: {
  local: LocalRuntime
  storageLabel: string
  onStorageLabel: (label: string) => void
}) {
  const { id } = useParams()
  const [search, setSearch] = useSearchParams()
  // Read once: the gear on the project list asks for the settings as the project opens.
  const [settingsOnOpen] = useState(() => search.get('settings') === '1')
  const [open, setOpen] = useState<OpenProject | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [storageWarning, setStorageWarning] = useState<string | undefined>(undefined)
  /** A copy from a repository whose branch has something to decide before it opens. */
  const [choice, setChoice] = useState<{ ref: ProjectRef; check: CopyCheck } | undefined>(undefined)
  /** Bumped to open the project again, after its files were replaced by a branch. */
  const [generation, setGeneration] = useState(0)
  /** The project whose copy-or-branch choice is made: open it without asking again. */
  const [chosenFor, setChosenFor] = useState<string | undefined>(undefined)
  const navigate = useNavigate()
  const location = useLocation()
  // What follows /project/:id, read from the raw (still encoded) path so ids holding a slash
  // or a percent sign come back as they were.
  const subPath = location.pathname.split('/').slice(3).join('/') + location.search
  const route = useMemo(() => routeFromPath(subPath), [subPath])
  const onRouteChange = useCallback(
    (next: WorkspaceRoute) => {
      const path = routeToPath(next)
      if (path === routeToPath(route) || !id) return
      navigate(`/project/${encodeURIComponent(id)}${path ? `/${path}` : ''}`)
    },
    [id, navigate, route],
  )

  useEffect(() => {
    if (settingsOnOpen) setSearch({}, { replace: true })
  }, [settingsOnOpen, setSearch])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const summaries = await local.catalog.list()
        const summary = summaries.find((s) => s.id === id)
        if (!summary) {
          if (!cancelled) setError('That project is not in this browser.')
          return
        }
        const handle = await local.catalog.handleFor(summary)
        const ref = handle ? { ...summary, handle } : summary
        if (chosenFor !== id && local.storeFor(ref) === 'browser') {
          const files = await local.persistence.read(ref)
          const repository = repositoryOfFiles(files)
          const check = repository ? await checkCopy(ref.id, files, repository) : undefined
          if (check && needsChoice(check)) {
            if (!cancelled) setChoice({ ref, check })
            return
          }
        }
        const result = await local.runtime.open(ref)
        if (!cancelled) {
          const inBrowser = local.storeFor(ref) === 'browser'
          setOpen(result)
          onStorageLabel(inBrowser ? 'Saved in this browser' : 'Saving to your project folder')
          setStorageWarning(undefined)
          // A project kept only in this browser is lost if the browser clears its storage,
          // which it does to best-effort sites when the disk runs low. Ask it not to.
          if (inBrowser) {
            const durability = await requestDurableStorage()
            if (!cancelled)
              setStorageWarning(durability === 'persisted' ? undefined : MAY_BE_DELETED)
          }
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id, local, onStorageLabel, generation, chosenFor])

  const reopen = useCallback(() => {
    setOpen(undefined)
    setChoice(undefined)
    setChosenFor(id)
    setGeneration((g) => g + 1)
  }, [id])

  /** Close the project, so its autosave stops, then write the branch over it and open it again. */
  const replaceWith = useCallback(
    async (ref: ProjectRef, fetched: FetchedBranch) => {
      setOpen(undefined)
      // A save already under way when the editor closed finishes first.
      await new Promise((resolve) => setTimeout(resolve, 100))
      try {
        await writeBranch(local, ref, fetched)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return
      }
      reopen()
    },
    [local, reopen],
  )

  if (error) {
    return (
      <Shell local={local} storageLabel={storageLabel}>
        <p data-testid="project-error">{error}</p>
      </Shell>
    )
  }
  if (!open) {
    return (
      <Shell local={local} storageLabel={storageLabel}>
        <p data-testid="project-loading">Opening…</p>
        {choice && (
          <ChooseCopyDialog
            check={choice.check}
            onContinue={reopen}
            onClose={() => (choice.check.state ? reopen() : navigate('/'))}
            onLoad={async (branch) => {
              const fetched = await fetchBranch(choice.check.repository, branch)
              await replaceWith(choice.ref, fetched)
            }}
          />
        )}
      </Shell>
    )
  }

  return (
    <AuditProvider project={open} store={local.audit} recovery={local.auditRecovery}>
      <ProposalsProvider project={open} store={local.proposals} files={local.proposalFiles}>
        <ProjectWorkspace
          project={open}
          initialSettingsOpen={settingsOnOpen}
          route={route}
          onRouteChange={onRouteChange}
          onRename={(name) => void local.catalog.rename(open.ref, name)}
          deleteNote={deleteNote(local, open.ref)}
          onDelete={() => void deleteProject(local, open.ref, () => navigate('/'))}
          frame={({ crumbs, body, showDiscussion }) => (
            <Shell
              local={local}
              storageLabel={storageLabel}
              storageWarning={storageWarning}
              crumbs={crumbs}
              bell={
                <NotificationBell
                  projectId={open.ref.id}
                  onOpen={(n) =>
                    n.anchor && n.discussionId && showDiscussion(n.anchor, n.discussionId)
                  }
                />
              }
              tools={
                <>
                  <SaveIndicator />
                  <HistoryButtons />
                  <DiscussionsButton onShow={showDiscussion} />
                  <HistoryButton />
                  <ProposalsButton />
                  <ExportButton open={open} local={local} />
                  <RepoTools
                    local={local}
                    open={open}
                    onReplace={(fetched) => void replaceWith(open.ref, fetched)}
                  />
                </>
              }
            >
              {body}
            </Shell>
          )}
        />
      </ProposalsProvider>
    </AuditProvider>
  )
}

function SaveIndicator() {
  const status = useSave()
  return (
    <p
      data-testid="save-status"
      data-state={status.state}
      title={saveLabel(status.state, status.error)}
    >
      {saveLabel(status.state, status.error)}
    </p>
  )
}

function saveLabel(state: string, error?: string): string {
  if (state === 'saved') return 'Saved'
  if (state === 'saving') return 'Saving…'
  if (state === 'unsaved') return 'Unsaved changes. They will be saved automatically.'
  return `Could not save${error ? `: ${error}` : ''}. Export a copy so the work is not only in this browser.`
}

function Preferences({ local, onClose }: { local: LocalRuntime; onClose: () => void }) {
  const [name, setName] = useState(local.identity.current().displayName)
  const [lines, setLines] = useState(String(local.preferences.current().labelLines))
  const [chars, setChars] = useState(String(local.preferences.current().labelChars))
  const [imageWidth, setImageWidth] = useState(String(local.preferences.current().imageMaxWidth))
  const [types, setTypes] = useState(local.preferences.current().conceptTypes)
  const [editingTypes, setEditingTypes] = useState(false)
  const [diagramStyle, setDiagramStyle] = useState(local.preferences.current().diagramStyle)
  const [nodeGap, setNodeGap] = useState(String(local.preferences.current().nodeGap))
  useEffect(() => {
    // The concept types dialog handles its own Escape; this one only closes the page.
    if (editingTypes) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [editingTypes, onClose])
  return (
    <div data-testid="preferences" role="region" aria-labelledby="preferences-heading">
      <div className="tricc-preferences__header">
        <h1 id="preferences-heading">Preferences</h1>
        <Button
          variant="outline"
          size="sm"
          type="button"
          data-testid="preferences-close"
          onClick={onClose}
        >
          Close
        </Button>
      </div>
      <div className="tricc-form-grid">
        <h2>You</h2>
        {/* No accounts and no authentication - a display name, used for authorship. */}
        <PrefRow
          label="Display name"
          htmlFor="display-name"
          hint="Shown as the author of your changes."
        >
          <Input
            id="display-name"
            data-testid="display-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              local.identity.update({ displayName: e.target.value })
            }}
          />
        </PrefRow>
        <ThemeChoice />

        <h2>Diagram</h2>
        <PrefRow
          label="Diagram style"
          labelId="pref-diagram-style-label"
          hint="Flowchart draws a Decision as a rhombus; BPMN draws it as a rectangle. This is your setting; it is not saved in the project."
        >
          <div
            role="radiogroup"
            aria-labelledby="pref-diagram-style-label"
            className="pref-diagram-style"
            data-testid="pref-diagram-style"
          >
            {(
              [
                ['flowchart', 'Flowchart'],
                ['bpmn', 'BPMN'],
              ] as [DiagramStyle, string][]
            ).map(([value, text]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="pref-diagram-style"
                  value={value}
                  data-testid={`pref-diagram-style-${value}`}
                  checked={diagramStyle === value}
                  onChange={() => {
                    setDiagramStyle(value)
                    local.preferences.update({ diagramStyle: value })
                  }}
                />
                {text}
              </label>
            ))}
          </div>
        </PrefRow>
        <PrefRow
          label="Profile"
          labelId="pref-profile-label"
          hint="What you do suggests how the editor opens, such as CQL. This is your setting; it is not saved in the project."
        >
          <ProfileFields preferences={local.preferences} />
        </PrefRow>
        <PrefRow
          label="Lines of text on a node"
          htmlFor="pref-label-lines"
          hint="Longer text is cut after this many lines. The full text shows when you hover the node. This is your setting; it is not saved in the project."
        >
          <Input
            id="pref-label-lines"
            data-testid="pref-label-lines"
            className="pref-number"
            type="number"
            min={LABEL_LINES_MIN}
            max={LABEL_LINES_MAX}
            value={lines}
            onChange={(e) => {
              setLines(e.target.value)
              if (e.target.value !== '')
                local.preferences.update({ labelLines: Number(e.target.value) })
            }}
          />
        </PrefRow>
        <PrefRow
          label="Space between side-by-side nodes (pixels)"
          htmlFor="pref-node-gap"
          hint="How far apart Tidy layout puts branches, so the Yes / No and answer labels on the links stay readable. The default, 108, is half a node plus 8. Nodes you placed yourself only move when you tidy."
        >
          <Input
            id="pref-node-gap"
            data-testid="pref-node-gap"
            className="pref-number"
            type="number"
            min={NODE_GAP_MIN}
            max={NODE_GAP_MAX}
            step={4}
            value={nodeGap}
            onChange={(e) => {
              setNodeGap(e.target.value)
              if (e.target.value !== '')
                local.preferences.update({ nodeGap: Number(e.target.value) })
            }}
          />
        </PrefRow>

        <h2>Lists and labels</h2>
        <PrefRow
          label="Characters of a label in short lists"
          htmlFor="pref-label-chars"
          hint="How much of a label shows on an answer link and in the Insert data list. The full text is on hover."
        >
          <Input
            id="pref-label-chars"
            data-testid="pref-label-chars"
            className="pref-number"
            type="number"
            min={LABEL_CHARS_MIN}
            max={LABEL_CHARS_MAX}
            value={chars}
            onChange={(e) => {
              setChars(e.target.value)
              if (e.target.value !== '')
                local.preferences.update({ labelChars: Number(e.target.value) })
            }}
          />
        </PrefRow>

        <h2>Data dictionary</h2>
        <PrefRow
          label="Concept types"
          labelId="pref-concept-types-label"
          hint="The data dictionary offers these as a concept's type; tricc_oo maps them to a FHIR resource."
        >
          <div className="tricc-form-grid__summary">
            <span data-testid="pref-concept-types-summary">{typesSummary(types)}</span>
            <Button
              variant="outline"
              size="sm"
              type="button"
              aria-describedby="pref-concept-types-label"
              data-testid="pref-concept-types-edit"
              onClick={() => setEditingTypes(true)}
            >
              Edit…
            </Button>
          </div>
        </PrefRow>
        {editingTypes && (
          <ConceptTypesDialog
            types={types}
            onCancel={() => setEditingTypes(false)}
            onSave={(next) => {
              local.preferences.update({ conceptTypes: next })
              setTypes(local.preferences.current().conceptTypes)
              setEditingTypes(false)
            }}
          />
        )}

        <h2>Media</h2>
        <PrefRow
          label="Maximum image width (pixels)"
          htmlFor="pref-image-width"
          hint="A wider picture is made smaller when it is added, so forms stay light on a health worker's device. Drawings (SVG) are kept as they are."
        >
          <Input
            id="pref-image-width"
            data-testid="pref-image-width"
            className="pref-number"
            type="number"
            min={IMAGE_WIDTH_MIN}
            max={IMAGE_WIDTH_MAX}
            step={50}
            value={imageWidth}
            onChange={(e) => {
              setImageWidth(e.target.value)
              if (e.target.value !== '')
                local.preferences.update({ imageMaxWidth: Number(e.target.value) })
            }}
          />
        </PrefRow>

        <h2>Storage</h2>
        <p data-testid="storage-explanation">
          {local.canUseFolders
            ? 'A project can be bound to a folder on disk; until then it is kept in this browser.'
            : 'This browser cannot write to a folder, so projects are kept in browser storage.'}
        </p>
      </div>
    </div>
  )
}

/** One setting: its name on the left, its control and explanation on the right. */
function PrefRow({
  label,
  htmlFor,
  labelId,
  hint,
  children,
}: {
  label: string
  /** The control's id, for a single field. */
  htmlFor?: string
  /** The label's id, for a group named with aria-labelledby. */
  labelId?: string
  hint: string
  children: ReactNode
}) {
  return (
    <>
      <label htmlFor={htmlFor} id={labelId}>
        {label}
      </label>
      <div>
        {children}
        <p className="tricc-form-grid__hint">{hint}</p>
      </div>
    </>
  )
}

/** "26 types: Observation, Value, Condition, …" */
function typesSummary(types: readonly string[]): string {
  if (types.length === 0) return 'No types'
  const head = types.slice(0, 3).join(', ')
  return `${types.length} ${types.length === 1 ? 'type' : 'types'}: ${head}${types.length > 3 ? ', …' : ''}`
}

/** The concept types, one per line. Applies on Save; Cancel, Close and Escape keep the old list. */
function ConceptTypesDialog({
  types,
  onSave,
  onCancel,
}: {
  types: readonly string[]
  onSave: (types: string[]) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(types.join('\n'))
  return (
    <Dialog
      testId="pref-concept-types-dialog"
      titleId="pref-concept-types-title"
      title="Concept types"
      onClose={onCancel}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave(
            draft
              .split('\n')
              .map((t) => t.trim())
              .filter((t) => t !== ''),
          )
        }}
      >
        <label htmlFor="pref-concept-types">One per line</label>
        <Textarea
          id="pref-concept-types"
          data-testid="pref-concept-types"
          rows={14}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="tricc-library-modal__actions">
          <Button size="sm" type="submit" data-testid="pref-concept-types-save">
            Save
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="pref-concept-types-cancel"
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** System / Light / Dark. A per-browser setting, like the others on this page. */
function ThemeChoice() {
  const { mode, setMode } = useThemeMode()
  return (
    <PrefRow
      label="Theme"
      labelId="pref-theme-label"
      hint="System follows your computer's light or dark setting."
    >
      <ToggleButtonGroup
        exclusive
        size="small"
        value={mode}
        aria-labelledby="pref-theme-label"
        data-testid="pref-theme"
        onChange={(_, value: ThemeMode | null) => value && setMode(value)}
      >
        {(
          [
            ['system', 'contrast', 'System'],
            ['light', 'light_mode', 'Light'],
            ['dark', 'dark_mode', 'Dark'],
          ] as const
        ).map(([value, icon, text]) => (
          <ToggleButton key={value} value={value} data-testid={`pref-theme-${value}`}>
            <Icon name={icon} size={18} style={{ marginRight: 6 }} />
            {text}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </PrefRow>
  )
}
