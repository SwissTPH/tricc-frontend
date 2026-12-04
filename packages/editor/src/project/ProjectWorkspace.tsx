import { useCallback, useState, type ReactNode } from 'react'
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
import { CommandsProvider, useRegisterCommands } from '../commands/registry.js'
import { DictionaryView } from '../terminology/DictionaryView.js'
import { ActivityNavigator } from './ActivityNavigator.js'
import { Breadcrumbs, nextTrail } from './Breadcrumbs.js'
import { LibraryView, type LibraryKind } from './LibraryView.js'
import { ProjectOverview, type OverviewView } from './Overview.js'
import { isRetrievalCode } from '@tricc/core'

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
  frame: (parts: ProjectWorkspaceFrame) => ReactNode
}) {
  /** Activities reached, outermost first; the last one is open. Empty: the overview. */
  const [trail, setTrail] = useState<string[]>([])
  const activityId = trail[trail.length - 1]
  const [focus, setFocus] = useState<{
    activityId: string
    nodeId?: string
    edgeId?: string
  } | null>(null)
  const [discussJump, setDiscussJump] = useState<DiscussionJump | null>(null)
  const [dictionary, setDictionary] = useState(false)
  const [media, setMedia] = useState(false)
  /**
   * The Logic tab's view (feature/20261201-calculate-functions.md §3): which of its lists is
   * open (Tables, Functions, Retrievals), and what is open over it.
   */
  const [logic, setLogic] = useState(false)
  const [logicList, setLogicList] = useState<LogicList>('tables')
  const [logicItem, setLogicItem] = useState<LogicItem | undefined>(undefined)
  /** The decision table open in the Tables list. */
  const [tableId, setTableId] = useState<string | undefined>(undefined)
  const [blocks, setBlocks] = useState(false)
  /** The Segments or Activities grid, from its navigator tab. */
  const [library, setLibrary] = useState<LibraryKind | null>(null)
  const [concept, setConcept] = useState<ConceptKey | undefined>(undefined)
  /** The dictionary on screen (canonical url); undefined until one is chosen. */
  const [dictionarySystem, setDictionarySystem] = useState<string | undefined>(undefined)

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
    setLibrary(view === 'segments' ? 'process' : view === 'activities' ? 'activity' : null)
    setConcept(undefined)
  }, [])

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
