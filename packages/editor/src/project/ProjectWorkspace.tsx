import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { isRetrievalCode, type Anchor, type ConceptKey, type OpenProject } from '@tricc/core'
import { ActivityEditor } from '../activity/ActivityEditor.js'
import { BlocksView } from '../blocks/BlocksView.js'
import { TERMS } from '../blocks/terms.js'
import { MediaView } from '../media/MediaView.js'
import { LOGIC_LIST_LABELS, LogicView, type LogicItem, type LogicList } from '../logic/LogicView.js'
import { OpenFunctionContext, OpenTableContext } from '../cql/project-functions.js'
import { OpenProjectProvider } from '../runtime/context.js'
import { loadLang } from '../cql/lang.js'
import { CommandsProvider, useRegisterCommands } from '../commands/registry.js'
import { DictionaryView } from '../terminology/DictionaryView.js'
import { ActivityNavigator } from './ActivityNavigator.js'
import { Breadcrumbs, nextTrail } from './Breadcrumbs.js'
import { LibraryView } from './LibraryView.js'
import {
  isSideScreen,
  libraryOf,
  routeOfView,
  viewOfRoute,
  workspaceReducer,
} from './workspace-view.js'
import { OVERVIEW_ROUTE, routeToPath, type WorkspaceRoute } from './route.js'
import { ProjectOverview, type OverviewView } from './Overview.js'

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
  /** The screen beside the navigator and what is open on it (fix/20261204-public-api-and-god-files.md R5). */
  const [view, dispatch] = useReducer(workspaceReducer, start, (r) => viewOfRoute(r))
  const { logicList, logicItem, tableId, concept, dictionarySystem } = view
  const dictionary = view.screen === 'dictionary'
  const logic = view.screen === 'logic'
  const media = view.screen === 'media'
  const blocks = view.screen === 'blocks'
  const library = libraryOf(view)

  /** Where the author is now. */
  const current = useMemo(() => routeOfView(view, trail), [view, trail])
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
    // The URL decides the dictionary too, so the state comes out as the same path and is not
    // reported back (a report here would push a history entry and lose Forward).
    dispatch({ type: 'route', route: next })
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
    dispatch({ type: 'activity' })
    setFocus({ activityId: nextActivity, nodeId })
    setTrail((t) => nextTrail(t, nextActivity, 'reset'))
  }, [])
  const openEdge = useCallback((nextActivity: string, edgeId: string) => {
    dispatch({ type: 'activity' })
    setFocus({ activityId: nextActivity, edgeId })
    setTrail((t) => nextTrail(t, nextActivity, 'reset'))
  }, [])
  /** An item over its list, or a list (the one last open without either). */
  const openLogic = useCallback((item?: LogicItem, list?: LogicList) => {
    dispatch({ type: 'logic', ...(item ? { item } : {}), ...(list ? { list } : {}) })
  }, [])
  /** From inside the Logic view: the list follows the item opened. */
  const openLogicItem = useCallback((item: LogicItem | undefined) => {
    dispatch({ type: 'logic-item', item })
  }, [])
  const openFunction = useCallback(
    (code: string) => openLogic({ kind: 'function', code }),
    [openLogic],
  )
  /** A decision-table call's Open table: Logic › Tables › the table, as a Tables list row. */
  const openTable = useCallback((id: string) => dispatch({ type: 'table', id }), [])
  const openConcept = useCallback(
    (key: ConceptKey) => {
      // A retrieval (`#code`) is on the Logic tab, no longer with the concepts.
      if (isRetrievalCode(key.code)) return openLogic({ kind: 'retrieval', code: key.code })
      dispatch({ type: 'dictionary', system: key.system, concept: key })
    },
    [openLogic],
  )
  const openActivity = useCallback((id: string | undefined) => {
    dispatch({ type: 'activity' })
    setFocus(null)
    setTrail(id ? [id] : [])
  }, [])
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
    dispatch({ type: 'activity' })
    setFocus(null)
    setTrail((t) => nextTrail(t, next, 'follow'))
  }, [])
  /** Back to a goto that leads here: on the breadcrumb if it came from there. */
  const openCaller = useCallback((caller: string, nodeId: string) => {
    setFocus({ activityId: caller, nodeId })
    setTrail((t) => nextTrail(t, caller, 'return'))
  }, [])
  const showView = useCallback(
    (next: OverviewView | null) => dispatch({ type: 'show', view: next }),
    [],
  )

  const sideView = isSideScreen(view)
  /** Logic, its open list, then the table, function or library open over it. */
  const logicCrumbs = () => {
    const toList = () => dispatch({ type: 'logic-list' })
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
                : library === 'process'
                  ? 'Segments'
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
          dictionaryOpen={dictionary}
          dictionarySystem={dictionary ? dictionarySystem : undefined}
          onOpenDictionary={(system) => dispatch({ type: 'dictionary', system })}
          onOpenConcept={openConcept}
          onOpenNode={openNode}
          onOpenEdge={openEdge}
          logicOpen={logic}
          logicList={logicList}
          onOpenLogic={(list) => openLogic(undefined, list)}
          mediaOpen={media}
          onOpenMedia={() => dispatch({ type: 'media' })}
          blocksOpen={blocks}
          onOpenBlocks={() => showView('blocks')}
          libraryOpen={library ?? undefined}
          onOpenLibrary={(kind) => showView(kind === 'process' ? 'segments' : 'activities')}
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
            onOpenTable={(id) => dispatch({ type: 'table-id', id })}
            onOpenNode={openNode}
            onOpenActivity={openActivity}
          />
        ) : dictionary ? (
          <DictionaryView
            system={dictionarySystem}
            open={concept}
            onOpen={(key) => dispatch({ type: 'concept', key })}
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
            onOpen={openNode}
            onOpenEdge={openEdge}
            onOpenConcept={openConcept}
            onSelect={openActivity}
            onRename={onRename}
            onShowView={showView}
            initialSettingsOpen={initialSettingsOpen}
            deleteNote={deleteNote}
            onDelete={onDelete}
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
      id: 'nav.segments',
      group: 'Go to',
      label: 'Go to segments',
      run: () => onShowView('segments'),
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
