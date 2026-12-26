import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Anchor, ConceptKey, OpenProject } from '@tricc/core'
import { ActivityEditor } from '../activity/ActivityEditor.js'
import { BlocksView } from '../blocks/BlocksView.js'
import { TERMS } from '../blocks/terms.js'
import { MediaView } from '../media/MediaView.js'
import {
  LOGIC_LIST_LABELS,
  LogicView,
  logicListOf,
  type LogicItem,
  type LogicList,
} from '../logic/LogicView.js'
import { OpenFunctionContext, OpenTableContext } from '../cql/project-functions.js'
import { OpenProjectProvider } from '../runtime/context.js'
import { loadLang } from '../cql/lang.js'
import { CommandsProvider, useRegisterCommands } from '../commands/registry.js'
import { DictionaryView } from '../terminology/DictionaryView.js'
import { ActivityNavigator } from './ActivityNavigator.js'
import { Breadcrumbs, nextTrail } from './Breadcrumbs.js'
import { LibraryView, type LibraryKind } from './LibraryView.js'
import { ProjectOverview, type OverviewView } from './Overview.js'
import { isRetrievalCode } from '@tricc/core'
import { OVERVIEW_ROUTE, routeToPath, type WorkspaceRoute } from './route.js'
import { useProposals } from '../proposal/context.js'
import { targetOf, type ElementTarget } from '../proposal/targets.js'

/** What the host places in its own top bar and main area. */
export interface ProjectWorkspaceFrame {
  /** Breadcrumbs. Null while no project is open, so the host can show its own home link. */
  crumbs: ReactNode
  /**
   * The navigator and the open view, as a fragment. The host puts this straight into `main`,
   * so the activity editor stays a direct child and the local layout still applies.
   */
  body: ReactNode
  /**
   * Open the place a discussion is about and show the discussion there. The host passes it to
   * its notification bell and discussions button.
   */
  showDiscussion: (anchor: Anchor, discussionId: string) => void
}

type DiscussionJump = {
  seq: number
  kind: 'node' | 'edge' | 'group' | 'comment' | 'activity'
  id: string
  discussionId: string
}

/**
 * The project screen shared by every shell: which activity is open, the dictionary, media and
 * building blocks.
 *
 * The host opens the project and draws its own top bar (accounts, save, export). This component
 * stays mounted when `project` is absent, so the trail survives the host's opening state.
 */
export function ProjectWorkspace({
  project,
  initialSettingsOpen = false,
  onHome,
  onRename,
  onDelete,
  deleteNote,
  route,
  onRouteChange,
  settingsActions,
  shareAction,
  frame,
}: {
  project?: OpenProject
  /** Open the project settings as soon as the overview shows. The host reads this once. */
  initialSettingsOpen?: boolean
  /** A home link at the start of the breadcrumbs. Without it the host shows its own. */
  onHome?: () => void
  /** The project was renamed. The host updates its project list. */
  onRename?: (name: string) => void
  /** The author confirmed deleting the project. The host removes it and leaves. */
  onDelete?: () => void
  /** What deleting does to the files, said in the confirmation. The host knows where they live. */
  deleteNote?: string
  /**
   * Where to be, from the host's URL. Read on mount, and again whenever it changes (back /
   * forward, a pasted link). Without it the workspace starts on the overview.
   */
  route?: WorkspaceRoute
  /** The author moved somewhere else in the project. The host puts it in its URL. */
  onRouteChange?: (route: WorkspaceRoute) => void
  /** Host commands shown in Project settings (export, versions, assistants), not in its top bar. */
  settingsActions?: ReactNode
  /** The host's invite command, shown in Project settings beside the people with access. */
  shareAction?: ReactNode
  frame: (parts: ProjectWorkspaceFrame) => ReactNode
}) {
  useEffect(prefetchLang, [])
  const start = route ?? OVERVIEW_ROUTE
  /** Activities reached, outermost first; the last one is open. Empty: the overview. */
  const [trail, setTrail] = useState<string[]>(start.view === 'activity' ? start.trail : [])
  const activityId = trail[trail.length - 1]
  const [focus, setFocus] = useState<{
    activityId: string
    nodeId?: string
    edgeId?: string
  } | null>(null)
  const [discussJump, setDiscussJump] = useState<DiscussionJump | null>(null)
  /** An intervention picked in the project search: selected and revealed on the overview. */
  const [interventionFocus, setInterventionFocus] = useState<{ id: string; seq: number } | null>(
    null,
  )
  const [dictionary, setDictionary] = useState(start.view === 'dictionary')
  const [media, setMedia] = useState(start.view === 'media')
  /**
   * The Logic tab's view (feature/20261201-calculate-functions.md §3): which of its lists is
   * open (Tables, Functions, Retrievals), and what is open over it.
   */
  const [logic, setLogic] = useState(start.view === 'logic')
  const [logicList, setLogicList] = useState<LogicList>(
    start.view === 'logic' ? start.list : 'tables',
  )
  const [logicItem, setLogicItem] = useState<LogicItem | undefined>(logicItemOf(start))
  /** The decision table open in the Tables list. */
  const [tableId, setTableId] = useState<string | undefined>(tableIdOf(start))
  const [blocks, setBlocks] = useState(start.view === 'blocks')
  /** The Activities grid, from its navigator tab (the `segments` route opens it too). */
  const [library, setLibrary] = useState<LibraryKind | null>(libraryOf(start))
  const [concept, setConcept] = useState<ConceptKey | undefined>(
    start.view === 'dictionary' ? start.concept : undefined,
  )
  /** The dictionary on screen (canonical url); undefined until one is chosen. */
  const [dictionarySystem, setDictionarySystem] = useState<string | undefined>(
    start.view === 'dictionary' ? (start.concept?.system ?? start.system) : undefined,
  )

  /** Where the author is now, in the order the body below picks what to show. */
  const current = useMemo<WorkspaceRoute>(() => {
    if (library) return { view: 'activities' }
    if (blocks) return { view: 'blocks' }
    if (media) return { view: 'media' }
    if (logic) {
      const open =
        logicList === 'tables'
          ? tableId
          : logicItem?.kind === 'function' || logicItem?.kind === 'retrieval'
            ? logicItem.code
            : undefined
      return open !== undefined
        ? { view: 'logic', list: logicList, open }
        : { view: 'logic', list: logicList }
    }
    if (dictionary) {
      if (concept) return { view: 'dictionary', system: concept.system, concept }
      return dictionarySystem
        ? { view: 'dictionary', system: dictionarySystem }
        : { view: 'dictionary' }
    }
    if (trail.length) return { view: 'activity', trail }
    return OVERVIEW_ROUTE
  }, [
    library,
    blocks,
    media,
    logic,
    logicList,
    logicItem,
    tableId,
    dictionary,
    concept,
    dictionarySystem,
    trail,
  ])
  const currentPath = routeToPath(current)
  const incomingPath = route ? routeToPath(route) : undefined

  /** The last route the host and the workspace agreed on, so neither echoes the other. */
  const agreedPath = useRef(incomingPath ?? currentPath)
  const latest = useRef({ route, current, onRouteChange })
  // Updated after render, before the effects below read it (react-hooks/refs).
  useLayoutEffect(() => {
    latest.current = { route, current, onRouteChange }
  })

  // The host's route changed (back / forward, a link): show it.
  useEffect(() => {
    const next = latest.current.route
    if (!next || incomingPath === undefined || incomingPath === agreedPath.current) return
    agreedPath.current = incomingPath
    if (incomingPath === routeToPath(latest.current.current)) return
    setDictionary(next.view === 'dictionary')
    setMedia(next.view === 'media')
    setLogic(next.view === 'logic')
    if (next.view === 'logic') setLogicList(next.list)
    setLogicItem(logicItemOf(next))
    setTableId(tableIdOf(next))
    setBlocks(next.view === 'blocks')
    setLibrary(libraryOf(next))
    setConcept(next.view === 'dictionary' ? next.concept : undefined)
    // The URL decides the dictionary too, so the state comes out as the same path and is not
    // reported back (a report here would push a history entry and lose Forward).
    if (next.view === 'dictionary') setDictionarySystem(next.concept?.system ?? next.system)
    if (next.view === 'activity') setTrail(next.trail)
    else if (next.view === 'overview') setTrail([])
    setFocus(null)
  }, [incomingPath])

  // The author moved: tell the host.
  useEffect(() => {
    if (currentPath === agreedPath.current) return
    agreedPath.current = currentPath
    latest.current.onRouteChange?.(latest.current.current)
  }, [currentPath])

  const openNode = useCallback((nextActivity: string, nodeId: string) => {
    setDictionary(false)
    setLogic(false)
    setMedia(false)
    setBlocks(false)
    setLibrary(null)
    setConcept(undefined)
    setFocus({ activityId: nextActivity, nodeId })
    setTrail((t) => nextTrail(t, nextActivity, 'reset'))
  }, [])
  const openEdge = useCallback((nextActivity: string, edgeId: string) => {
    setDictionary(false)
    setLogic(false)
    setMedia(false)
    setBlocks(false)
    setLibrary(null)
    setConcept(undefined)
    setFocus({ activityId: nextActivity, edgeId })
    setTrail((t) => nextTrail(t, nextActivity, 'reset'))
  }, [])
  /** An item over its list, or a list (the one last open without either). */
  const openLogic = useCallback((item?: LogicItem, list?: LogicList) => {
    setDictionary(false)
    setMedia(false)
    setBlocks(false)
    setLibrary(null)
    setConcept(undefined)
    setLogicList((current) => list ?? logicListOf(item, current))
    // Each list opens on itself, as the other tabs do: a table left open is closed.
    if (!item) setTableId(undefined)
    setLogicItem(item)
    setLogic(true)
  }, [])
  /** From inside the Logic view: the list follows the item opened. */
  const openLogicItem = useCallback((item: LogicItem | undefined) => {
    if (item) setLogicList((current) => logicListOf(item, current))
    setLogicItem(item)
  }, [])
  const openFunction = useCallback(
    (code: string) => openLogic({ kind: 'function', code }),
    [openLogic],
  )
  /** A decision-table call's Open table: Logic › Tables › the table, as a Tables list row. */
  const openTable = useCallback(
    (id: string) => {
      openLogic(undefined, 'tables')
      setTableId(id)
    },
    [openLogic],
  )
  const openConcept = useCallback(
    (key: ConceptKey) => {
      // A retrieval (`#code`) is on the Logic tab, no longer with the concepts.
      if (isRetrievalCode(key.code)) return openLogic({ kind: 'retrieval', code: key.code })
      setConcept(key)
      setDictionarySystem(key.system)
      setLogic(false)
      setMedia(false)
      setBlocks(false)
      setLibrary(null)
      setDictionary(true)
    },
    [openLogic],
  )
  const openActivity = useCallback((id: string | undefined) => {
    setDictionary(false)
    setLogic(false)
    setMedia(false)
    setBlocks(false)
    setLibrary(null)
    setConcept(undefined)
    setFocus(null)
    setTrail(id ? [id] : [])
  }, [])
  /** The overview, with the intervention selected; `seq` reveals it again on a second pick. */
  const openIntervention = useCallback(
    (id: string) => {
      openActivity(undefined)
      setInterventionFocus({ id, seq: Date.now() })
    },
    [openActivity],
  )
  /** A pick is revealed once: coming back to the overview later starts afresh. */
  const interventionRevealed = useCallback(
    (seq: number) => setInterventionFocus((f) => (f?.seq === seq ? null : f)),
    [],
  )
  const showDiscussion = useCallback(
    (anchor: Anchor, discussionId: string) => {
      const seq = Date.now()
      if (anchor.kind === 'node') {
        openNode(anchor.activityId, anchor.nodeId)
        setDiscussJump({ seq, kind: 'node', id: anchor.nodeId, discussionId })
      } else if (anchor.kind === 'edge') {
        openEdge(anchor.activityId, anchor.edgeId)
        setDiscussJump({ seq, kind: 'edge', id: anchor.edgeId, discussionId })
      } else if (anchor.kind === 'group') {
        openActivity(anchor.activityId)
        setDiscussJump({ seq, kind: 'group', id: anchor.groupId, discussionId })
      } else if (anchor.kind === 'comment') {
        openActivity(anchor.activityId)
        setDiscussJump({ seq, kind: 'comment', id: anchor.commentId, discussionId })
      } else if (anchor.kind === 'activity') {
        openActivity(anchor.activityId)
        setDiscussJump({ seq, kind: 'activity', id: anchor.activityId, discussionId })
      }
    },
    [openActivity, openEdge, openNode],
  )
  /** Through a goto: the activity is added to the breadcrumb. */
  const followActivity = useCallback((next: string) => {
    setDictionary(false)
    setLogic(false)
    setMedia(false)
    setBlocks(false)
    setLibrary(null)
    setFocus(null)
    setTrail((t) => nextTrail(t, next, 'follow'))
  }, [])
  /** Back to a goto that leads here: on the breadcrumb if it came from there. */
  const openCaller = useCallback((caller: string, nodeId: string) => {
    setFocus({ activityId: caller, nodeId })
    setTrail((t) => nextTrail(t, caller, 'return'))
  }, [])
  const showView = useCallback((view: OverviewView | null) => {
    // The decision tables were a tab of their own; they are now a list of the Logic tab.
    const list = view === 'tables' || view === 'functions' || view === 'retrievals' ? view : null
    setDictionary(view === 'dictionary')
    setLogic(view === 'logic' || list !== null)
    if (list) setLogicList(list)
    setLogicItem(undefined)
    setMedia(view === 'media')
    // Each view opens on its list, as the Activities tab does: a table left open is closed.
    setTableId(undefined)
    setBlocks(view === 'blocks')
    // `segments` is an older link: drawn segment pages are in the one Activities list now.
    setLibrary(view === 'segments' || view === 'activities' ? 'activity' : null)
    setConcept(undefined)
  }, [])

  /** Where an element is shown: the canvas with it selected, the concept, the table… */
  const showTarget = (target: ElementTarget) => {
    if (target.kind === 'node') openNode(target.activity, target.id)
    else if (target.kind === 'edge') openEdge(target.activity, target.id)
    else if (target.kind === 'activity') openActivity(target.activity)
    else if (target.kind === 'concept') openConcept({ system: target.system, code: target.code })
    else if (target.kind === 'table') openTable(target.id)
    else if (target.kind === 'intervention') openIntervention(target.id)
    else {
      showView('dictionary')
      setDictionarySystem(target.system)
    }
  }
  // "Open in the proposal" from a review (feature/20261226-merge-conflicts.md): the element, in
  // the proposal now on screen. Followed while rendering, once per request (`seq`), as React
  // advises for state that follows a prop.
  const { jump } = useProposals()
  const [jumped, setJumped] = useState(jump?.seq)
  if (jump && jump.seq !== jumped) {
    setJumped(jump.seq)
    const target = targetOf(jump.key)
    if (target) showTarget(target)
  }

  const sideView = dictionary || logic || media || blocks || library !== null
  /** Logic, its open list, then the table, function or library open over it. */
  const logicCrumbs = () => {
    const toList = () => {
      setLogicItem(undefined)
      setTableId(undefined)
    }
    const item =
      logicList === 'tables'
        ? tableId
        : logicItem?.kind === 'function'
          ? logicItem.code
          : logicItem?.kind === 'new-function'
            ? 'New function'
            : logicItem?.kind === 'library'
              ? logicItem.key
              : undefined
    return [
      { label: 'Logic', testId: 'crumb-logic', onClick: toList },
      item === undefined
        ? { label: LOGIC_LIST_LABELS[logicList] }
        : {
            label: LOGIC_LIST_LABELS[logicList],
            testId: `crumb-logic-${logicList}`,
            onClick: toList,
          },
      ...(item === undefined ? [] : [{ label: item }]),
    ]
  }
  const crumbs = project ? (
    <Breadcrumbs
      trail={sideView ? [] : trail}
      extra={
        dictionary
          ? 'Data dictionary'
          : logic
            ? logicCrumbs()
            : media
              ? 'Media'
              : blocks
                ? TERMS.blocks
                : library === 'activity'
                  ? 'Activities'
                  : undefined
      }
      {...(onHome ? { onHome } : {})}
      onProject={() => {
        showView(null)
        setFocus(null)
        setTrail([])
      }}
      onCrumb={(index) => {
        showView(null)
        setFocus(null)
        setTrail((t) => t.slice(0, index + 1))
      }}
    />
  ) : null

  const body = project ? (
    <OpenFunctionContext.Provider value={openFunction}>
      <OpenTableContext.Provider value={openTable}>
        <GoToCommands onOverview={() => openActivity(undefined)} onShowView={showView} />
        <ActivityNavigator
          onSelect={openActivity}
          selected={sideView ? undefined : activityId}
          overviewOpen={!sideView && !activityId}
          dictionaryOpen={dictionary}
          dictionarySystem={dictionary ? dictionarySystem : undefined}
          onOpenDictionary={(system) => {
            setLogic(false)
            setMedia(false)
            setBlocks(false)
            setLibrary(null)
            setConcept(undefined)
            setDictionarySystem(system)
            setDictionary(true)
          }}
          onOpenConcept={openConcept}
          onOpenNode={openNode}
          onOpenEdge={openEdge}
          onOpenIntervention={openIntervention}
          logicOpen={logic}
          logicList={logicList}
          onOpenLogic={(list) => openLogic(undefined, list)}
          mediaOpen={media}
          onOpenMedia={() => {
            setDictionary(false)
            setLogic(false)
            setBlocks(false)
            setLibrary(null)
            setMedia(true)
          }}
          blocksOpen={blocks}
          onOpenBlocks={() => showView('blocks')}
          libraryOpen={library ?? undefined}
          onOpenLibrary={() => showView('activities')}
        />
        {library ? (
          <LibraryView key={library} kind={library} onOpen={openActivity} />
        ) : blocks ? (
          <BlocksView onOpenBlock={openActivity} onOpenNode={openNode} />
        ) : media ? (
          <MediaView onOpenConcept={openConcept} />
        ) : logic ? (
          <LogicView
            list={logicList}
            open={logicItem}
            tableId={tableId}
            onOpen={openLogicItem}
            onOpenTable={setTableId}
            onOpenNode={openNode}
            onOpenActivity={openActivity}
          />
        ) : dictionary ? (
          <DictionaryView
            system={dictionarySystem}
            open={concept}
            onOpen={setConcept}
            onOpenNode={openNode}
            onOpenActivity={openActivity}
          />
        ) : activityId ? (
          <ActivityEditor
            activityId={activityId}
            focusNodeId={focus?.activityId === activityId ? focus.nodeId : undefined}
            focusEdgeId={focus?.activityId === activityId ? focus.edgeId : undefined}
            onOpen={openNode}
            onOpenEdge={openEdge}
            onOpenActivity={followActivity}
            onOpenCaller={openCaller}
            focusDiscussion={discussJump ?? undefined}
            onDeleted={() => {
              const gone = activityId
              setFocus(null)
              setTrail((t) => t.filter((a) => a !== gone))
            }}
          />
        ) : (
          <ProjectOverview
            focusIntervention={interventionFocus ?? undefined}
            onFocusHandled={interventionRevealed}
            onOpen={openNode}
            onOpenEdge={openEdge}
            onOpenConcept={openConcept}
            onSelect={openActivity}
            onRename={onRename}
            onShowView={showView}
            initialSettingsOpen={initialSettingsOpen}
            deleteNote={deleteNote}
            onDelete={onDelete}
            settingsActions={settingsActions}
            shareAction={shareAction}
          />
        )}
      </OpenTableContext.Provider>
    </OpenFunctionContext.Provider>
  ) : null

  const framed = frame({ crumbs, body, showDiscussion })
  if (!project) return framed
  // Around the whole frame, so the host's top bar can offer commands in the palette too.
  return (
    <CommandsProvider>
      <OpenProjectProvider project={project}>{framed}</OpenProjectProvider>
    </CommandsProvider>
  )
}

/** The function or retrieval a Logic route opens over its list. */
function logicItemOf(route: WorkspaceRoute): LogicItem | undefined {
  if (route.view !== 'logic' || route.open === undefined) return undefined
  if (route.list === 'functions') return { kind: 'function', code: route.open }
  if (route.list === 'retrievals') return { kind: 'retrieval', code: route.open }
  return undefined
}

/** The decision table a Logic › Tables route opens. */
function tableIdOf(route: WorkspaceRoute): string | undefined {
  return route.view === 'logic' && route.list === 'tables' ? route.open : undefined
}

function libraryOf(route: WorkspaceRoute): LibraryKind | null {
  return route.view === 'segments' || route.view === 'activities' ? 'activity' : null
}

/** The palette's "Go to" commands: the overview and the side views of the workspace. */
function GoToCommands({
  onOverview,
  onShowView,
}: {
  onOverview: () => void
  onShowView: (view: OverviewView) => void
}) {
  useRegisterCommands([
    {
      id: 'nav.overview',
      group: 'Go to',
      label: 'Go to overview',
      keywords: ['home', 'project'],
      run: onOverview,
    },
    {
      id: 'nav.activities',
      group: 'Go to',
      label: 'Go to activities',
      run: () => onShowView('activities'),
    },
    {
      id: 'nav.blocks',
      group: 'Go to',
      label: `Go to ${TERMS.blocks.toLowerCase()}`,
      run: () => onShowView('blocks'),
    },
    {
      id: 'nav.dictionary',
      group: 'Go to',
      label: 'Go to data dictionary',
      keywords: ['concepts', 'terminology'],
      run: () => onShowView('dictionary'),
    },
    {
      id: 'nav.logic',
      group: 'Go to',
      label: 'Go to logic',
      keywords: ['tables', 'functions', 'retrievals', 'library', 'cql'],
      run: () => onShowView('logic'),
    },
    {
      id: 'nav.tables',
      group: 'Go to',
      label: 'Go to decision tables',
      keywords: ['logic', 'dmn', 'dose'],
      run: () => onShowView('tables'),
    },
    {
      id: 'nav.functions',
      group: 'Go to',
      label: 'Go to functions',
      keywords: ['logic', 'cql'],
      run: () => onShowView('functions'),
    },
    {
      id: 'nav.retrievals',
      group: 'Go to',
      label: 'Go to retrievals',
      keywords: ['logic', 'prefill', 'record'],
      run: () => onShowView('retrievals'),
    },
    {
      id: 'nav.media',
      group: 'Go to',
      label: 'Go to media',
      keywords: ['images'],
      run: () => onShowView('media'),
    },
  ])
  return null
}

/**
 * Load `@tricc/core/lang` once the browser is idle after first paint, so the views that need its
 * parsers (CQL, decision-table cells) rarely wait for it (fix/20261204-lazy-antlr.md).
 */
function prefetchLang(): () => void {
  const load = () => void loadLang().catch(() => undefined)
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(load, { timeout: 5000 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(load, 1000)
  return () => clearTimeout(id)
}
