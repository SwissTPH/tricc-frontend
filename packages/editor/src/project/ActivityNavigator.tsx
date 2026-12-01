import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  CPG_PROCESSES,
  activityKind,
  moveTextsToConcepts,
  createActivity,
  createBlock,
  effectiveParams,
  mergeImages,
  projectDictionaries,
  projectFunctions,
  readActivityFile,
  resolve,
  type ConceptKey,
  type ParsedActivity,
  type Project,
} from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot } from '../runtime/context.js'
import { uniqueId } from './Overview.js'
import { ProjectSearchCommand, type PaletteMode } from './ProjectSearch.js'
import { useRegisterCommands } from '../commands/registry.js'
import { dictionaryLabel } from '../terminology/ConceptDialog.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { Icon } from '../theme/Icon.js'
import { TERMS } from '../blocks/terms.js'
import { retrievalRows, type LogicItem } from '../logic/LogicView.js'
import {
  EMPTY_SEGMENT,
  NewSegmentFields,
  createSegment,
  plannedSegment,
  type SegmentDraft,
} from './NewSegmentFields.js'

type LibraryTab = 'process' | 'activity' | 'block'

type LibraryDraft =
  | { kind: 'activity'; name: string }
  | { kind: 'block'; name: string }
  | { kind: 'process'; segment: SegmentDraft }

type ImportRow = ParsedActivity & { filename: string; kind: LibraryTab }

interface ImportPreview {
  /** The tab the import was started from. Every page is imported as what its start says. */
  kind: LibraryTab
  rows: ImportRow[]
  errors: { filename: string; message: string }[]
}

/**
 * Processes and activities live on two tabs.
 *
 * A process activity is the entry point for a segment of care. A normal activity is the
 * reusable page it calls. One tab is open at a time. Search narrows that tab. The row
 * scrolls sideways (a mouse wheel scrolls it too); Expand opens the rest of the list downward.
 * Clicking the Segments or Activities tab also shows that list as a grid in the main area.
 */
export function ActivityNavigator({
  selected,
  onSelect,
  dictionaryOpen,
  dictionarySystem,
  onOpenDictionary,
  mediaOpen,
  onOpenMedia,
  tablesOpen,
  onOpenTables,
  onOpenConcept,
  onOpenNode,
  blocksOpen,
  onOpenBlocks,
  libraryOpen,
  onOpenLibrary,
  logicOpen,
  logicItem,
  onOpenLogic,
}: {
  selected: string | undefined
  onSelect: (id: string | undefined) => void
  /** Whether the data dictionary fills the main area. */
  dictionaryOpen?: boolean
  /** The dictionary open in the main area (canonical url). */
  dictionarySystem?: string
  /**
   * Shows the Data dictionary tab, which lists the dictionaries; choosing one opens it in the
   * main area. The tab itself opens the default dictionary.
   */
  onOpenDictionary?: (system: string) => void
  /** Whether the image library fills the main area. */
  mediaOpen?: boolean
  /** Shows the Media tab; choosing it opens the image library in the main area. */
  onOpenMedia?: () => void
  /** Whether the decision tables fill the main area. */
  tablesOpen?: boolean
  /** Shows the Tables tab; choosing it opens the decision tables in the main area. */
  onOpenTables?: () => void
  /** A concept found by the project search. */
  onOpenConcept?: (key: ConceptKey) => void
  /** A node found by the project search. */
  onOpenNode?: (activityId: string, nodeId: string) => void
  /** Whether the building blocks list fills the main area. */
  blocksOpen?: boolean
  /** Shows the Building blocks list in the main area, from its tab. */
  onOpenBlocks?: () => void
  /** The Segments or Activities grid open in the main area. */
  libraryOpen?: 'process' | 'activity'
  /** Shows the Segments or Activities grid in the main area, from its tab. */
  onOpenLibrary?: (kind: 'process' | 'activity') => void
  /** Whether the Logic tab's view fills the main area, and what it has open. */
  logicOpen?: boolean
  logicItem?: LogicItem
  /**
   * Shows the Logic tab (feature/20261201-calculate-functions.md §3): functions and retrievals.
   * Choosing one opens it in the main area; the tab itself opens the lists.
   */
  onOpenLogic?: (item?: LogicItem) => void
}) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const lang = project.languages.default
  const [draft, setDraft] = useState<LibraryDraft | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<LibraryTab | 'dictionary' | 'logic' | 'media' | 'tables'>(
    'activity',
  )
  const [functionQuery, setFunctionQuery] = useState('')
  const [retrievalQuery, setRetrievalQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [blockQuery, setBlockQuery] = useState('')
  const [overflows, setOverflows] = useState(false)
  const [projectQuery, setProjectQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [paletteMode, setPaletteMode] = useState<PaletteMode>('search')
  const openPalette = useCallback((mode: PaletteMode) => {
    setPaletteMode(mode)
    setSearching(true)
  }, [])
  // Closing the palette clears the query, so the bar is empty for the next search.
  const closeSearch = useCallback(() => {
    setSearching(false)
    setProjectQuery('')
  }, [])
  const searchingRef = useRef(searching)
  searchingRef.current = searching
  // Ctrl+F (Cmd+F) opens the project search; pressed again while it is open, it closes it and
  // lets the browser's find through. Ctrl+K (Cmd+K) opens the palette with the actions.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 'f') {
        if (searchingRef.current) {
          // No preventDefault: the browser opens its own find.
          closeSearch()
          return
        }
        event.preventDefault()
        openPalette('search')
      } else if (key === 'k') {
        // preventDefault keeps the browser from moving focus to its address bar.
        event.preventDefault()
        openPalette('commands')
      }
    }
    // Capture, so a handler further down cannot stop it.
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [closeSearch, openPalette])
  // Retrievals are listed on the Logic tab, not with the concepts.
  const dictionaries = projectDictionaries(project).filter((d) => d.kind !== 'retrieve')
  const functions = projectFunctions(project)
  const retrievals = retrievalRows(project)
  const libraries = Object.keys(project.libraries).sort()

  const ids = Object.keys(project.activities).sort()
  const processActivities = ids.filter((id) => activityKind(project.activities[id]!) === 'process')
  const normalActivities = ids.filter((id) => activityKind(project.activities[id]!) === 'activity')
  const blocks = ids.filter((id) => activityKind(project.activities[id]!) === 'block')
  const blockUses = new Map<string, number>()
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) {
      if (n.type === 'block' && n.link) blockUses.set(n.link, (blockUses.get(n.link) ?? 0) + 1)
    }
  }
  const conceptCount = dictionaries.reduce(
    (n, d) => n + (d.codeSystem?.conceptOrder.length ?? 0),
    0,
  )
  const selectedActivity = selected ? project.activities[selected] : undefined
  const selectedKind: LibraryTab | undefined = selectedActivity
    ? activityKind(selectedActivity)
    : undefined

  // Opening an entry shows the tab it belongs to. A manual tab click stays until the
  // open entry changes, so looking at the other list does not jump back.
  useEffect(() => {
    if (selectedKind) setTab(selectedKind)
  }, [selected, selectedKind])

  // The dictionary and media tabs follow the main area: open there, selected here.
  useEffect(() => {
    if (dictionaryOpen) setTab('dictionary')
    else if (logicOpen) setTab('logic')
    else if (mediaOpen) setTab('media')
    else if (tablesOpen) setTab('tables')
    else if (blocksOpen) setTab('block')
    else if (libraryOpen) setTab(libraryOpen)
    else
      setTab((current) =>
        current === 'dictionary' ||
        current === 'logic' ||
        current === 'media' ||
        current === 'tables'
          ? (selectedKind ?? 'activity')
          : current,
      )
  }, [dictionaryOpen, logicOpen, mediaOpen, tablesOpen, blocksOpen, libraryOpen, selectedKind])

  const label = (id: string) => resolve(project.activities[id]?.title, lang, lang) ?? id
  const taken = new Set(ids)

  const openDraft = (kind: LibraryTab) => {
    if (kind === 'activity') setDraft({ kind, name: uniqueId('activity', taken) })
    else if (kind === 'block') setDraft({ kind, name: uniqueId('block', taken) })
    else setDraft({ kind, segment: EMPTY_SEGMENT })
  }

  const confirmDraft = () => {
    if (!draft) return
    if (draft.kind === 'activity') {
      const title = draft.name.trim()
      const base = slugId(title)
      if (!base) return
      const id = uniqueId(base, taken)
      mutate((tx) => tx.addActivity(createActivity({ id, title, language: lang })))
      setDraft(null)
      onSelect(id)
      return
    }
    if (draft.kind === 'block') {
      const title = draft.name.trim()
      const base = slugId(title)
      if (!base) return
      const id = uniqueId(base, taken)
      mutate((tx) => tx.addActivity(createBlock({ id, title, language: lang })))
      setDraft(null)
      onSelect(id)
      return
    }
    const plan = plannedSegment(draft.segment, taken)
    if (!plan) return
    mutate((tx) => tx.addActivity(createSegment(plan, lang)))
    setDraft(null)
    onSelect(plan.id)
  }

  const cancelDraft = useCallback(() => setDraft(null), [])
  const cancelImport = useCallback(() => setPreview(null), [])

  useEffect(() => {
    if (!canWrite) {
      setDraft(null)
      setPreview(null)
    }
  }, [canWrite])

  const openImport = () => {
    setDraft(null)
    fileRef.current?.click()
  }

  useRegisterCommands([
    {
      id: 'create.activity',
      group: 'Create',
      label: 'New activity',
      keywords: ['add'],
      writes: true,
      run: () => openDraft('activity'),
    },
    {
      id: 'create.segment',
      group: 'Create',
      label: 'New segment',
      keywords: ['add', 'process'],
      writes: true,
      run: () => openDraft('process'),
    },
    {
      id: 'create.block',
      group: 'Create',
      label: `New ${TERMS.block.toLowerCase()}`,
      keywords: ['add', 'block'],
      writes: true,
      run: () => openDraft('block'),
    },
    {
      id: 'create.import',
      group: 'Create',
      label: 'Import activities',
      keywords: ['file', 'yaml', 'upload'],
      writes: true,
      run: () => {
        // The import reads the open tab to know what it imports.
        setTab('activity')
        openImport()
      },
    },
  ])

  const onImportFiles = async (list: FileList | null) => {
    const files = list ? [...list] : []
    if (fileRef.current) fileRef.current.value = ''
    if (files.length === 0) return
    const kind: LibraryTab = tab === 'process' ? 'process' : tab === 'block' ? 'block' : 'activity'
    const reserved = new Set(Object.keys(project.activities))
    const rows: ImportRow[] = []
    const errors: ImportPreview['errors'] = []
    for (const file of files) {
      let text: string
      try {
        text = await readFileText(file)
      } catch (error) {
        errors.push({
          filename: file.name,
          message: error instanceof Error ? error.message : String(error),
        })
        continue
      }
      let parsed: ParsedActivity[]
      try {
        parsed = readActivityFile(file.name, text, new Set(reserved), lang)
      } catch (error) {
        errors.push({
          filename: file.name,
          message: error instanceof Error ? error.message : String(error),
        })
        continue
      }
      // A page with a main start is a process, any other page an activity. One import
      // takes both, whichever tab it was started from.
      for (const item of parsed) {
        const itemKind: LibraryTab = activityKind(item.activity)
        reserved.add(item.activity.id)
        rows.push({ ...item, filename: file.name, kind: itemKind })
      }
    }
    setPreview({ kind, rows, errors })
  }

  const confirmImport = () => {
    if (!preview || preview.rows.length === 0) return
    const rows = preview.rows
    // Imported texts move to the dictionary, as they do when a project is opened.
    const staged = structuredClone(project)
    for (const row of rows) staged.activities[row.activity.id] = structuredClone(row.activity)
    // Pictures drawn on draw.io pages join the library first: a clash renames the page's refs,
    // and the text move then puts each picture in its concept's questionnaire text.
    const images = rows.flatMap((row) =>
      row.images ? mergeImages(staged, row.images, [staged.activities[row.activity.id]!]) : [],
    )
    const moved = moveTextsToConcepts(
      staged,
      rows.map((row) => row.activity.id),
    )
    mutate((tx) => {
      for (const image of images) tx.addImage(image)
      if (moved.createdCodeSystem) {
        tx.addCodeSystem(staged.codeSystems[moved.createdCodeSystem.url]!)
        tx.setMeta('defaultCodeSystem', moved.createdCodeSystem.url)
      }
      for (const key of moved.touched) {
        if (key.system === moved.createdCodeSystem?.url) continue
        const concept = staged.codeSystems[key.system]?.concepts[key.code]
        if (concept) tx.upsertConcept(key.system, concept)
      }
      for (const row of rows) tx.addActivity(staged.activities[row.activity.id]!)
    })
    setPreview(null)
    // Open the first entry of the first group shown: processes, then activities.
    const first = rows.find((row) => row.kind === 'process') ?? rows[0]!
    setTab(first.kind)
    onSelect(first.activity.id)
  }

  const addLabel =
    tab === 'activity' ? 'New activity' : tab === 'block' ? TERMS.newBlock : 'New segment'
  const importLabel = `Import ${tab === 'activity' ? 'an activity' : tab === 'block' ? 'a block' : 'a segment'}`
  // Expand sits at the end of the list row: collapsed, the row scrolls sideways.
  const expandButton = (
    <Button
      variant="outline"
      size="icon-sm"
      type="button"
      className="tricc-nav__expand"
      data-testid="nav-expand"
      aria-expanded={expanded}
      aria-controls={`${tab}-panel`}
      aria-label={expanded ? 'Collapse the list' : 'Expand the list'}
      title={expanded ? 'Collapse the list' : 'Show the whole list'}
      disabled={!expanded && !overflows}
      onClick={() => setExpanded((open) => !open)}
    >
      <Icon name={expanded ? 'unfold_less' : 'unfold_more'} size={18} />
    </Button>
  )

  return (
    <nav data-testid="activity-navigator" data-expanded={expanded ? 'true' : 'false'}>
      <div className="tricc-nav__bar">
        <div className="tricc-nav__tabs" role="tablist" aria-label="Segments and activities">
          <button
            type="button"
            role="tab"
            id="tab-processes"
            aria-selected={tab === 'process'}
            data-testid="tab-processes"
            onClick={() => {
              setTab('process')
              onOpenLibrary?.('process')
            }}
          >
            Segments
            <span className="tricc-nav__count" data-testid="tab-processes-count">
              {processActivities.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            id="tab-activities"
            aria-selected={tab === 'activity'}
            data-testid="tab-activities"
            onClick={() => {
              setTab('activity')
              onOpenLibrary?.('activity')
            }}
          >
            Activities
            <span className="tricc-nav__count" data-testid="tab-activities-count">
              {normalActivities.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            id="tab-blocks"
            aria-selected={tab === 'block'}
            aria-controls="block-panel"
            data-testid="tab-blocks"
            onClick={() => {
              setTab('block')
              onOpenBlocks?.()
            }}
          >
            {TERMS.blocks}
            <span className="tricc-nav__count">{blocks.length}</span>
          </button>
          {onOpenDictionary && (
            <button
              type="button"
              role="tab"
              id="tab-dictionary"
              aria-selected={tab === 'dictionary'}
              aria-controls="dictionary-panel"
              data-testid="tab-dictionary"
              onClick={() => {
                setTab('dictionary')
                onOpenDictionary(dictionarySystem ?? dictionaries[0]!.url)
              }}
            >
              Data dictionary
              <span className="tricc-nav__count">{conceptCount}</span>
            </button>
          )}
          {onOpenLogic && (
            <button
              type="button"
              role="tab"
              id="tab-logic"
              aria-selected={tab === 'logic'}
              aria-controls="logic-panel"
              data-testid="tab-logic"
              title="Functions and retrievals: how values are obtained"
              onClick={() => {
                setTab('logic')
                onOpenLogic()
              }}
            >
              Logic
              <span className="tricc-nav__count" data-testid="tab-logic-count">
                {functions.length + retrievals.length}
              </span>
            </button>
          )}
          {onOpenMedia && (
            <button
              type="button"
              role="tab"
              id="tab-media"
              aria-selected={tab === 'media'}
              aria-controls="media-panel"
              data-testid="tab-media"
              onClick={() => {
                setTab('media')
                onOpenMedia()
              }}
            >
              Media
              <span className="tricc-nav__count">{Object.keys(project.images ?? {}).length}</span>
            </button>
          )}
          {onOpenTables && (
            <button
              type="button"
              role="tab"
              id="tab-tables"
              aria-selected={tab === 'tables'}
              aria-controls="tables-panel"
              data-testid="tab-tables"
              onClick={() => {
                setTab('tables')
                onOpenTables()
              }}
            >
              Tables
              <span className="tricc-nav__count">
                {Object.keys(project.decisionTables ?? {}).length}
              </span>
            </button>
          )}
        </div>
        <span className="tricc-nav__project-search-field">
          <Icon name="search" size={16} className="tricc-nav__project-search-icon" />
          <Input
            size="sm"
            type="search"
            className="tricc-nav__project-search"
            data-testid="project-search"
            aria-label="Search the project"
            title="Concepts, segments, activities and nodes (Ctrl+F). Ctrl+K adds commands."
            placeholder="Search the project"
            // The bar only opens the palette; the query is typed there.
            readOnly
            value={projectQuery}
            onFocus={() => openPalette('search')}
            onClick={() => openPalette('search')}
          />
        </span>
        {tab !== 'dictionary' && tab !== 'logic' && tab !== 'media' && tab !== 'tables' && (
          <>
            {canWrite && (
              <span className="tricc-nav__create">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  data-testid={
                    tab === 'activity'
                      ? 'add-activity'
                      : tab === 'block'
                        ? 'add-building-block'
                        : 'add-process'
                  }
                  title={addLabel}
                  onClick={() => {
                    setPreview(null)
                    openDraft(tab)
                  }}
                >
                  <Icon name="add" size={16} />
                  {addLabel}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  data-testid={`import-${tab}`}
                  aria-label={importLabel}
                  title={importLabel}
                  onClick={openImport}
                >
                  <Icon name="upload_file" size={16} />
                  Import
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  hidden
                  accept=".yaml,.yml,.drawio,.xml"
                  data-testid={`import-${tab}-file`}
                  onChange={(event) => void onImportFiles(event.target.files)}
                />
              </span>
            )}
          </>
        )}
      </div>
      <datalist id="cpg-processes">
        {CPG_PROCESSES.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>

      {tab === 'tables' ? (
        <p
          id="tables-panel"
          role="tabpanel"
          aria-labelledby="tab-tables"
          className="tricc-nav__note"
        >
          Decision tables: doses and other values looked up from inputs. Expressions call them with
          DMN('name', …).
        </p>
      ) : tab === 'logic' ? (
        <section
          id="logic-panel"
          role="tabpanel"
          aria-labelledby="tab-logic"
          className="tricc-nav__logic"
        >
          <h3 className="tricc-nav__section">
            Functions <span className="tricc-nav__count">{functions.length}</span>
          </h3>
          <Input
            size="sm"
            type="search"
            data-testid="logic-function-filter"
            aria-label="Filter functions"
            placeholder="Filter"
            value={functionQuery}
            onChange={(e) => setFunctionQuery(e.target.value)}
          />
          <ul data-testid="logic-function-list">
            {functions
              .filter((f) => f.code.toLowerCase().includes(functionQuery.trim().toLowerCase()))
              .map((f) => (
                <li key={f.code}>
                  <button
                    type="button"
                    className="tricc-chip"
                    data-testid={`nav-function-${f.code}`}
                    aria-current={logicItem?.kind === 'function' && logicItem.code === f.code}
                    onClick={() => onOpenLogic?.({ kind: 'function', code: f.code })}
                  >
                    {f.code}
                    <span className="tricc-nav__process">{f.params.length}</span>
                  </button>
                </li>
              ))}
          </ul>
          {canWrite && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="nav-function-add"
              onClick={() => onOpenLogic?.({ kind: 'new-function' })}
            >
              + Function
            </Button>
          )}
          <h3 className="tricc-nav__section">
            Retrievals <span className="tricc-nav__count">{retrievals.length}</span>
          </h3>
          <Input
            size="sm"
            type="search"
            data-testid="logic-retrieval-filter"
            aria-label="Filter retrievals"
            placeholder="Filter"
            value={retrievalQuery}
            onChange={(e) => setRetrievalQuery(e.target.value)}
          />
          <ul data-testid="logic-retrieval-list">
            {retrievals
              .filter((r) =>
                `${r.code} ${r.display}`
                  .toLowerCase()
                  .includes(retrievalQuery.trim().toLowerCase()),
              )
              .map((r) => (
                <li key={r.code}>
                  <button
                    type="button"
                    className="tricc-chip"
                    data-testid={`nav-retrieval-${r.code}`}
                    title={r.display}
                    aria-current={logicItem?.kind === 'retrieval' && logicItem.code === r.code}
                    onClick={() => onOpenLogic?.({ kind: 'retrieval', code: r.code })}
                  >
                    {r.code}
                  </button>
                </li>
              ))}
          </ul>
          {libraries.length > 0 && (
            <>
              <h3 className="tricc-nav__section">Libraries</h3>
              <ul data-testid="logic-library-list">
                {libraries.map((key) => (
                  <li key={key}>
                    <button
                      type="button"
                      className="tricc-chip"
                      data-testid={`nav-library-${key}`}
                      title={`Open ${key} as text`}
                      aria-current={logicItem?.kind === 'library' && logicItem.key === key}
                      onClick={() => onOpenLogic?.({ kind: 'library', key })}
                    >
                      {key} · Open as text
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ) : tab === 'media' ? (
        <p id="media-panel" role="tabpanel" aria-labelledby="tab-media" className="tricc-nav__note">
          The pictures of the project. Texts show them; add, rename or replace them here.
        </p>
      ) : tab === 'dictionary' ? (
        <section id="dictionary-panel" role="tabpanel" aria-labelledby="tab-dictionary">
          <ul data-testid="dictionary-list">
            {dictionaries.map((d) => (
              <li key={d.url}>
                <button
                  type="button"
                  className="tricc-chip"
                  data-testid={`nav-dictionary-${d.id}`}
                  data-kind="dictionary"
                  data-dictionary={d.kind}
                  aria-current={dictionarySystem === d.url}
                  title={dictionaryLabel(d)}
                  onClick={() => onOpenDictionary?.(d.url)}
                >
                  {d.id}
                  <span className="tricc-nav__process">
                    {d.codeSystem?.conceptOrder.length ?? 0}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : tab === 'block' ? (
        <LibraryPanel
          tab="block"
          panelLabel={TERMS.blocks}
          listTestId="block-list"
          ids={blocks}
          selected={selected}
          query={blockQuery}
          filter={
            <Input
              size="sm"
              type="search"
              data-testid="block-search"
              aria-label="Find a block"
              placeholder="Filter"
              value={blockQuery}
              onChange={(e) => setBlockQuery(e.target.value)}
            />
          }
          expanded={expanded}
          action={expandButton}
          itemLabel={label}
          onOverflow={setOverflows}
          empty={
            <p className="tricc-nav__hint" data-testid="no-blocks">
              No building blocks yet. Use + New block to make one. {TERMS.blockOrGoto}
            </p>
          }
          renderItem={(id) => {
            const count = effectiveParams(project, id).length
            const uses = blockUses.get(id) ?? 0
            return (
              <button
                type="button"
                className="tricc-chip"
                data-testid={`nav-activity-${id}`}
                data-kind="block"
                aria-current={selected === id}
                title={`${count} parameter${count === 1 ? '' : 's'}, used in ${uses} place${uses === 1 ? '' : 's'}`}
                onClick={() => onSelect(id)}
              >
                {label(id)}
                <span className="tricc-nav__process">
                  {count} param{count === 1 ? '' : 's'} · {uses} use{uses === 1 ? '' : 's'}
                </span>
              </button>
            )
          }}
        />
      ) : null}
      {draft && canWrite && (
        <LibraryDraftDialog
          project={project}
          draft={draft}
          taken={taken}
          onChange={setDraft}
          onCancel={cancelDraft}
          onConfirm={confirmDraft}
        />
      )}
      <ProjectSearchCommand
        open={searching}
        mode={paletteMode}
        query={projectQuery}
        onQueryChange={setProjectQuery}
        onClose={closeSearch}
        onOpenActivity={(id) => onSelect(id)}
        {...(onOpenConcept ? { onOpenConcept } : {})}
        {...(onOpenNode ? { onOpenNode } : {})}
      />
      {preview && canWrite && (
        <ImportDialog
          preview={preview}
          lang={lang}
          onCancel={cancelImport}
          onConfirm={confirmImport}
        />
      )}
    </nav>
  )
}

function LibraryPanel({
  tab,
  panelLabel,
  listTestId,
  ids,
  selected,
  query,
  expanded,
  itemLabel,
  onOverflow,
  action,
  empty,
  filter,
  renderItem,
}: {
  tab: LibraryTab
  panelLabel: string
  listTestId: string
  ids: string[]
  selected: string | undefined
  query: string
  expanded: boolean
  itemLabel: (id: string) => string
  onOverflow: (overflows: boolean) => void
  /** A control at the end of the list row, after the chips. */
  action?: ReactNode
  empty?: ReactNode
  /** The search over this list, at the start of its row. */
  filter?: ReactNode
  renderItem: (id: string) => ReactNode
}) {
  const listRef = useRef<HTMLUListElement>(null)
  const needle = query.trim().toLowerCase()
  const shown = needle
    ? ids.filter(
        (id) => itemLabel(id).toLowerCase().includes(needle) || id.toLowerCase().includes(needle),
      )
    : ids
  const signature = `${shown.join('|')}|${expanded ? 'open' : 'closed'}`

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const update = () => onOverflow(listOverflows(el, expanded))
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [signature, expanded, onOverflow])

  // Collapsed, the row scrolls sideways: a vertical wheel moves it left and right.
  useEffect(() => {
    const el = listRef.current
    if (!el || expanded) return
    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      if (el.scrollWidth <= el.clientWidth) return
      event.preventDefault()
      el.scrollLeft += event.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [expanded])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    if (typeof el.scrollTo === 'function') el.scrollTo({ left: 0, top: 0 })
    else {
      el.scrollLeft = 0
      el.scrollTop = 0
    }
  }, [query])

  useEffect(() => {
    if (!selected || !shown.includes(selected)) return
    const button = listRef.current?.querySelector<HTMLElement>(
      `[data-testid="nav-activity-${cssEscape(selected)}"]`,
    )
    if (button && typeof button.scrollIntoView === 'function') {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [selected, signature])

  return (
    <section
      role="tabpanel"
      id={`${tab}-panel`}
      aria-label={panelLabel}
      aria-labelledby={`tab-${tab === 'process' ? 'processes' : tab === 'block' ? 'blocks' : 'activities'}`}
    >
      <div className="tricc-nav__row">
        {filter}
        <ul ref={listRef} data-testid={listTestId}>
          {shown.map((id) => (
            <li key={id}>{renderItem(id)}</li>
          ))}
        </ul>
        {action}
      </div>
      {shown.length === 0 && needle !== '' && (
        <p className="tricc-nav__empty" data-testid={`${tab}-no-match`}>
          No {tab === 'process' ? 'segments' : tab === 'block' ? 'blocks' : 'activities'} match.
        </p>
      )}
      {shown.length === 0 && needle === '' ? empty : null}
    </section>
  )
}

/**
 * The name, or the process this activity starts, is chosen before anything is created.
 * Cancel, Escape, and the backdrop leave the library unchanged.
 */
function LibraryDraftDialog({
  project,
  draft,
  taken,
  onChange,
  onCancel,
  onConfirm,
}: {
  project: Project
  draft: LibraryDraft
  taken: Set<string>
  onChange: (draft: LibraryDraft) => void
  onCancel: () => void
  onConfirm: () => void
}) {
  const cardRef = useRef<HTMLFormElement>(null)
  const activityBase = draft.kind !== 'process' ? slugId(draft.name) : ''
  const savedAs =
    draft.kind !== 'process'
      ? activityBase
        ? uniqueId(activityBase, taken)
        : ''
      : (plannedSegment(draft.segment, taken)?.id ?? '')

  useEffect(() => {
    const card = cardRef.current
    const field = card?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')
    field?.focus()
    if (field instanceof HTMLInputElement) field.select()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }
      if (event.key !== 'Tab' || !card) return
      const items = [...card.querySelectorAll<HTMLElement>('input, select, button')]
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      if (event.shiftKey && (active === first || !card.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !card.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  return createPortal(
    <div
      className="tricc-library-modal"
      data-testid="library-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <form
        ref={cardRef}
        className="tricc-library-modal__card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-modal-title"
        data-testid="library-modal"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault()
          if (savedAs) onConfirm()
        }}
      >
        <h2 id="library-modal-title">
          {draft.kind === 'activity'
            ? 'New activity'
            : draft.kind === 'block'
              ? TERMS.newBlock
              : 'New segment'}
        </h2>
        {draft.kind === 'block' && <p className="tricc-import-note">{TERMS.blockOrGoto}</p>}
        {draft.kind !== 'process' ? (
          <label>
            {draft.kind === 'block' ? 'Label' : 'Name'}
            <Input
              data-testid={draft.kind === 'block' ? 'new-block-name' : 'new-activity-name'}
              value={draft.name}
              autoComplete="off"
              onChange={(event) => onChange({ kind: draft.kind, name: event.target.value })}
            />
          </label>
        ) : (
          <NewSegmentFields
            project={project}
            draft={draft.segment}
            taken={taken}
            onChange={(segment) => onChange({ kind: 'process', segment })}
          />
        )}
        {draft.kind !== 'process' && (
          <p className="tricc-library-modal__id">
            {savedAs ? (
              <>
                Saved as <span data-testid={`new-${draft.kind}-id`}>{savedAs}</span>
              </>
            ) : (
              'Enter a name to continue.'
            )}
          </p>
        )}
        <div className="tricc-library-modal__actions">
          <Button
            size="sm"
            type="submit"
            data-testid={
              draft.kind === 'activity'
                ? 'create-activity'
                : draft.kind === 'block'
                  ? 'create-block'
                  : 'create-segment'
            }
            disabled={!savedAs}
          >
            Create
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="library-cancel"
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

/**
 * A file is shown before it joins the library.
 * Cancel, Escape, and the backdrop leave the project unchanged.
 */
function ImportDialog({
  preview,
  lang,
  onCancel,
  onConfirm,
}: {
  preview: ImportPreview
  lang: string
  onCancel: () => void
  onConfirm: () => void
}) {
  const cardRef = useRef<HTMLFormElement>(null)
  const title = preview.kind === 'activity' ? 'Import an activity' : `Import a ${preview.kind}`
  const canImport = preview.rows.length > 0

  useEffect(() => {
    const card = cardRef.current
    const preferred = card?.querySelector<HTMLElement>(canImport ? '[type="submit"]' : 'button')
    preferred?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }
      if (event.key !== 'Tab' || !card) return
      const items = [...card.querySelectorAll<HTMLElement>('button')]
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      if (event.shiftKey && (active === first || !card.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !card.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [canImport, onCancel])

  return createPortal(
    <div
      className="tricc-library-modal"
      data-testid="import-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <form
        ref={cardRef}
        className="tricc-library-modal__card tricc-library-modal__card--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        data-testid="import-modal"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault()
          if (canImport) onConfirm()
        }}
      >
        <h2 id="import-modal-title">{title}</h2>
        {canImport && <p className="tricc-import-note">Nothing is added until you import.</p>}
        {preview.rows.length > 0 && (
          <div data-testid="import-preview">
            {(['process', 'activity', 'block'] as const).map((group) => {
              const rows = preview.rows.filter((row) => row.kind === group)
              if (rows.length === 0) return null
              return (
                <section key={group} data-testid={`import-group-${group}`}>
                  <h3>
                    {group === 'process'
                      ? 'Segments'
                      : group === 'block'
                        ? TERMS.blocks
                        : 'Activities'}{' '}
                    ({rows.length})
                  </h3>
                  <ul className="tricc-import-list">
                    {rows.map((row) => {
                      const label = resolve(row.activity.title, lang, lang) ?? row.activity.id
                      return (
                        <li key={row.activity.id} data-testid={`import-item-${row.activity.id}`}>
                          {label}
                          <span data-testid={`import-id-${row.activity.id}`}>
                            {importDetail(row)}
                          </span>
                          <span>{row.filename}</span>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })}
          </div>
        )}
        {preview.errors.map((error) => (
          <p
            key={`${error.filename}-${error.message}`}
            className="tricc-import-note"
            data-testid="import-error"
          >
            {error.filename}: {error.message}
          </p>
        ))}
        <div className="tricc-library-modal__actions">
          {canImport && (
            <Button size="sm" type="submit" data-testid="import-confirm">
              Import
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="import-cancel"
            onClick={onCancel}
          >
            {canImport ? 'Cancel' : 'Close'}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(String(reader.result ?? '')))
    reader.addEventListener('error', () =>
      reject(reader.error ?? new Error(`Could not read ${file.name}.`)),
    )
    reader.readAsText(file)
  })
}

function importDetail(row: ImportRow): string {
  if (row.renamedFrom && row.alreadyInProject) {
    return `The library already has ${row.renamedFrom}, so this is saved as ${row.activity.id}.`
  }
  if (row.renamedFrom) return `Saved as ${row.activity.id}.`
  return row.activity.id
}

function slugId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** A collapsed row overflows sideways. An expanded panel overflows downward. */
function listOverflows(el: HTMLElement, expanded: boolean): boolean {
  if (expanded) return el.scrollHeight > el.clientHeight + 4
  const children = [...el.children] as HTMLElement[]
  const need = children.reduce(
    (sum, child, index) => sum + child.getBoundingClientRect().width + (index > 0 ? 4 : 0),
    0,
  )
  return need > el.clientWidth + 4
}

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/"/g, '\\"')
}
