import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { ElementHistoryButton } from '../audit/History.js'
import {
  NODE_TYPE_GROUPS,
  isCapture,
  isRepeatable,
  defaultShowAs,
  isSelect,
  NODE_TYPE_SPECS,
  PALETTE_GROUP_LABELS,
  hasInternalName,
  type PaletteGroup,
  conceptText,
  designationUse,
  lookupConcept,
  nodeConceptKey,
  optionConceptKey,
  withConceptText,
  needsName,
  resolve,
  validateActivity,
  activityKind,
  processOf,
  rootNode,
  type Anchor,
  type NodeType,
  type TriccEdge,
  type SelectOption,
  type TriccNode,
  effectiveParams,
  blockOutputs,
  isAbstractConcept,
  paramLabel,
  UCUM_SYSTEM,
  elementKey,
} from '@tricc/core'
import { UnitInput } from '../components/UnitInput.js'
import {
  useCanWrite,
  useCapability,
  useEditorPreferences,
  useMutate,
  useProjectSnapshot,
} from '../runtime/context.js'
import { ValidationSummary } from '../project/Overview.js'
import { uniqueId } from '../lib/unique-id.js'
import { NameInput } from '../components/NameInput.js'
import { PANEL_MIN, SidePanel, usePanelLayout } from '../components/SidePanel.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { expressionNames, renderCqlLabels } from '../cql/names.js'
import { ActivityCanvas, type CanvasPlacement } from './canvas/Canvas.js'
import { autoLayout, renderedNodeSize } from './canvas/layout.js'
import { withWaypoints } from './canvas/waypoints.js'
import { useRegisterCommands } from '../commands/registry.js'
import {
  applyCut,
  applyPaste,
  heldClipboard,
  nextPasteOffset,
  planPaste,
  rememberClipboard,
  selectionSnapshot,
  type CanvasClipboard,
} from './canvas/clipboard.js'
import { commentFlowId, commentIdOf } from './canvas/CommentNode.js'
import { CANVAS_KINDS } from './canvas/elements.js'
import { groupFlowId, groupIdOf } from './canvas/GroupNode.js'
import { GroupProperties } from './GroupProperties.js'
import { CommentProperties } from './CommentProperties.js'
import { branchKindOf, branchLabel, type BranchKind } from './canvas/BranchEdge.js'
import { answerCode, answerEdgeCaption } from './canvas/answer.js'
import { ActivityRefField } from '../components/ActivityRefField.js'
import { BinIcon, GearIcon } from '../components/Dialog.js'
import { CONCEPT_NODE_TYPES, ConceptCard } from '../terminology/ConceptCard.js'
import { AnswerPicker } from '../terminology/AnswerPicker.js'
import { RepeatFields } from './RepeatFields.js'
import { ShowAsField } from './ShowAsField.js'
import { ActivitySettings, CalledBy, ConfirmActivityDelete, titleSlug } from './ActivitySettings.js'
import { useAddImages } from '../media/images.js'
import { showPictureOn } from '../media/attach.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { WrappingInput } from '../components/WrappingInput.js'
import { Textarea } from '../components/ui/textarea.js'
import { DiscussionSection } from '../discussion/Discussion.js'
import { ArgumentForm, inheritedAtCall, rowsFor } from '../blocks/ArgumentForm.js'
import { TERMS } from '../blocks/terms.js'
import { DiagramDiscussContext } from '../discussion/context.js'
import { PopulateFields } from './PopulateFields.js'
import { CreateTaskFields, LinkOutField, WaitFields } from './FlowNodeFields.js'
import { SequencePaths } from './SequencePaths.js'
import { discussionsAbout } from '../discussion/marks.js'

export function ActivityEditor({
  activityId,
  focusNodeId,
  focusEdgeId,
  onOpen,
  onOpenEdge,
  onDeleted,
  onOpenActivity,
  onOpenCaller,
  focusDiscussion,
}: {
  activityId: string
  focusNodeId?: string
  /** A connection to select and show when the activity opens. */
  focusEdgeId?: string
  /** Open a question that lives in another activity. */
  onOpen?: (activityId: string, nodeId: string) => void
  /** Open a connection that lives in another activity. */
  onOpenEdge?: (activityId: string, edgeId: string) => void
  /** Open another activity: a goto's target. */
  onOpenActivity?: (activityId: string) => void
  /** Open a goto, in another activity, that leads to this one. */
  onOpenCaller?: (activityId: string, nodeId: string) => void
  /** The activity was deleted; the host returns to the project overview. */
  onDeleted?: () => void
  /** Jump here from the discussions list. */
  focusDiscussion?: {
    seq: number
    kind: 'node' | 'edge' | 'group' | 'comment' | 'activity'
    id: string
    discussionId?: string
  }
}) {
  const project = useProjectSnapshot()
  const activity = project.activities[activityId]
  const canWrite = useCanWrite()
  const canDiscuss = useCapability('comment.read')
  const mutate = useMutate()
  const { labelLines, labelChars, nodeGap } = useEditorPreferences()
  const tidyLayout = () => {
    if (!activity) return
    const positions = autoLayout(activity, renderedNodeSize, nodeGap)
    mutate((tx) => {
      // Nodes in a group keep their place inside it.
      for (const [id, pos] of positions) {
        if (!activity.nodes[id]?.group) tx.moveNode(activityId, id, pos.x, pos.y)
      }
      // Bends placed by hand fit the old layout, not the new one: tidy removes them all.
      for (const id of activity.edgeOrder) {
        const edge = activity.edges[id]
        if (edge?.ui?.waypoints) tx.updateEdge(activityId, withWaypoints(edge))
      }
    })
  }
  useRegisterCommands(
    activity
      ? [
          {
            id: 'activity.tidy',
            group: 'Activity',
            label: 'Tidy layout',
            keywords: ['arrange', 'auto layout'],
            writes: true,
            run: tidyLayout,
          },
        ]
      : [],
  )
  const [selectedId, setSelectedId] = useState<string | undefined>(focusNodeId)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | undefined>(focusEdgeId)
  /** Flow ids from a right-drag that covered more than one element. */
  const [boxSelection, setBoxSelection] = useState<string[]>([])
  const [reveal, setReveal] = useState<{ ids: string[]; seq: number } | undefined>(undefined)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const cancelDelete = useCallback(() => setConfirmingDelete(false), [])
  const deleted = useCallback(() => {
    setSettingsOpen(false)
    setConfirmingDelete(false)
    onDeleted?.()
  }, [onDeleted])
  const [panel, setPanel] = useState<
    'details' | 'nodes' | 'connection' | 'validation' | 'discussion'
  >(focusNodeId || focusEdgeId ? 'details' : 'nodes')
  const layout = usePanelLayout({ id: 'flow-side-panel', min: PANEL_MIN })
  // A selection made while the panel is collapsed leaves a dot on the rail.
  const [unseen, setUnseen] = useState(false)
  const selectionKey = `${selectedId ?? ''}|${selectedEdgeId ?? ''}|${boxSelection.join(',')}`
  const seenSelection = useRef(selectionKey)
  useEffect(() => {
    if (seenSelection.current === selectionKey) return
    seenSelection.current = selectionKey
    if (layout.collapsed && selectionKey !== '||') setUnseen(true)
  }, [selectionKey, layout.collapsed])
  useEffect(() => {
    if (!layout.collapsed) setUnseen(false)
  }, [layout.collapsed])
  const [focusThread, setFocusThread] = useState<string | undefined>(focusDiscussion?.discussionId)
  const lang = project.languages.default
  const kind = activity ? activityKind(activity) : 'activity'
  const names = useMemo(
    () => expressionNames(project, lang, activityId),
    [project, lang, activityId],
  )

  useEffect(() => {
    if (!focusNodeId) return
    setBoxSelection([])
    setSelectedId(focusNodeId)
    setSelectedEdgeId(undefined)
    setPanel('details')
    setReveal({ ids: [focusNodeId], seq: Date.now() })
  }, [activityId, focusNodeId])

  useEffect(() => {
    if (!focusEdgeId) return
    const edge = project.activities[activityId]?.edges[focusEdgeId]
    setBoxSelection([])
    setSelectedEdgeId(focusEdgeId)
    setSelectedId(undefined)
    setPanel('details')
    if (edge) setReveal({ ids: [edge.source, edge.target], seq: Date.now() })
    // Only when asked to focus: later edits to the project must not pan the canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityId, focusEdgeId])

  const revealNode = (nextActivity: string, nodeId: string) => {
    if (nextActivity === activityId) {
      setSelectedId(nodeId)
      setSelectedEdgeId(undefined)
      setPanel('details')
      setReveal({ ids: [nodeId], seq: Date.now() })
      return
    }
    onOpen?.(nextActivity, nodeId)
  }

  const revealEdge = (nextActivity: string, edgeId: string) => {
    const edge = project.activities[nextActivity]?.edges[edgeId]
    if (nextActivity === activityId && edge) {
      setSelectedEdgeId(edgeId)
      setSelectedId(undefined)
      setPanel('details')
      setReveal({ ids: [edge.source, edge.target], seq: Date.now() })
      return
    }
    onOpenEdge?.(nextActivity, edgeId)
  }

  const issues = useMemo(
    () => (activity ? validateActivity(activity, project) : []),
    [activity, project],
  )

  // Hooks stay above this return: the activity can disappear while open (delete, undo).
  const placementRef = useRef<CanvasPlacement | null>(null)
  const [dropping, setDropping] = useState(false)
  const addImages = useAddImages()
  const [notice, setNotice] = useState<string | undefined>(undefined)

  const chooseBox = useCallback((ids: string[]) => {
    if (ids.length <= 1) {
      setBoxSelection([])
      setSelectedId(ids[0])
      setSelectedEdgeId(undefined)
      if (ids[0]) setPanel('details')
      return
    }
    setSelectedId(undefined)
    setSelectedEdgeId(undefined)
    setBoxSelection(ids)
    setPanel('details')
  }, [])

  const openDiscuss = useCallback(
    (kind: 'node' | 'edge' | 'group' | 'comment' | 'activity', id: string) => {
      setBoxSelection([])
      if (kind === 'edge') {
        setSelectedEdgeId(id)
        setSelectedId(undefined)
      } else if (kind === 'node') {
        setSelectedId(id)
        setSelectedEdgeId(undefined)
      } else if (kind === 'group') {
        setSelectedId(groupFlowId(id))
        setSelectedEdgeId(undefined)
      } else if (kind === 'comment') {
        setSelectedId(commentFlowId(id))
        setSelectedEdgeId(undefined)
      } else {
        setSelectedId(undefined)
        setSelectedEdgeId(undefined)
      }
      setPanel('discussion')
    },
    [],
  )

  useEffect(() => {
    if (!focusDiscussion) return
    openDiscuss(focusDiscussion.kind, focusDiscussion.id)
    setFocusThread(focusDiscussion.discussionId)
  }, [focusDiscussion, openDiscuss])

  // Ctrl+M opens the concept of the one selected node: its dialog lives in the node's concept
  // card, so the panel opens on Details and the card is asked to open it (once).
  const [conceptRequested, setConceptRequested] = useState(false)
  const conceptNode =
    selectedId && boxSelection.length <= 1 ? activity?.nodes[selectedId] : undefined
  const hasConceptCard = Boolean(conceptNode && CONCEPT_NODE_TYPES.includes(conceptNode.type))
  const openSelectedConcept = useCallback(() => {
    layout.setCollapsed(false)
    setPanel('details')
    setConceptRequested(true)
  }, [layout])
  useRegisterCommands(
    hasConceptCard
      ? [
          {
            id: 'node.concept',
            group: 'Edit',
            label: 'Edit the concept of the selected node',
            keywords: ['concept', 'texts', 'flavour', 'dictionary'],
            shortcut: 'Ctrl+M',
            run: openSelectedConcept,
          },
        ]
      : [],
  )
  useEffect(() => {
    if (!hasConceptCard) return
    const onKey = (event: KeyboardEvent) => {
      // Ctrl only: Cmd+M minimises the window on a Mac.
      if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      if (event.code !== 'KeyM' || event.repeat) return
      if (document.querySelector('[role="dialog"]')) return
      event.preventDefault()
      openSelectedConcept()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [hasConceptCard, openSelectedConcept])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.shiftKey) return
      if (!(event.ctrlKey || event.metaKey)) return
      if (event.code !== 'KeyC' && event.code !== 'KeyX' && event.code !== 'KeyV') return
      if (editingField(event.target) || document.querySelector('[role="dialog"]')) return
      const activityNow = project.activities[activityId]
      if (!activityNow) return
      if (event.code === 'KeyV') {
        const clip = heldClipboard()
        if (!clip || !canWrite) return
        const selectedText = window.getSelection()
        if (selectedText && !selectedText.isCollapsed && selectedText.toString()) return
        event.preventDefault()
        const plan = planPaste(clip, activityNow, project, nextPasteOffset(activityId))
        mutate((tx) => applyPaste(tx, activityId, plan))
        chooseBox(plan.select)
        return
      }
      const selectedText = window.getSelection()
      if (selectedText && !selectedText.isCollapsed && selectedText.toString()) return
      const ids = boxSelection.length > 0 ? boxSelection : selectedId ? [selectedId] : []
      const snap = selectionSnapshot(activityNow, ids)
      if (snap.nodes.length + snap.groups.length + snap.comments.length === 0) return
      if (event.code === 'KeyX' && !canWrite) return
      event.preventDefault()
      const clip: CanvasClipboard = {
        ...snap,
        fromActivityId: activityId,
        cut: event.code === 'KeyX',
      }
      rememberClipboard(clip)
      if (event.code === 'KeyX') {
        mutate((tx) => applyCut(tx, activityId, clip))
        chooseBox([])
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [activityId, boxSelection, canWrite, chooseBox, mutate, project, selectedId])

  /** Picture files dropped on a node or an answer: into the library, then first in its text. */
  const dropPictures = (files: File[], at: { nodeId: string; optionId?: string }) => {
    setNotice(undefined)
    void addImages(files.slice(0, 1), { onError: setNotice }).then(([id]) => {
      if (!id) return
      let shown: unknown
      mutate((tx) => {
        const node = project.activities[activityId]?.nodes[at.nodeId]
        if (!node) return
        const option = at.optionId ? node.options?.find((o) => o.id === at.optionId) : undefined
        shown = showPictureOn(tx, project, option ? { node, option } : { node }, id)
      })
      if (!shown) {
        setNotice(
          `The picture “${id}” is in the library, but this ${at.optionId ? 'answer' : 'node'} has no name yet. Name it, then insert the picture with Format….`,
        )
      }
    })
  }

  if (!activity) {
    return (
      <p data-testid="activity-missing">No activity called “{activityId}” is in this project.</p>
    )
  }

  const selected = selectedId ? activity.nodes[selectedId] : undefined
  const selectedComment = activity.ui?.comments?.find((c) => c.id === commentIdOf(selectedId))
  const selectedGroup = activity.groups?.find((g) => g.id === groupIdOf(selectedId))
  const selectedEdge = selectedEdgeId ? activity.edges[selectedEdgeId] : undefined
  const several = boxSelection.length > 1
  const hasSelection = Boolean(
    several || selected || selectedEdge || selectedComment || selectedGroup,
  )
  // Details is only a tab while something is selected. A stale "details" choice falls back to Nodes.
  const active: 'details' | 'nodes' | 'connection' | 'validation' | 'discussion' =
    panel === 'discussion'
      ? 'discussion'
      : panel === 'details' && hasSelection
        ? 'details'
        : panel === 'connection'
          ? 'connection'
          : panel === 'validation'
            ? 'validation'
            : 'nodes'
  const discussionAnchor: Anchor = several
    ? { kind: 'activity', activityId }
    : selected
      ? { kind: 'node', activityId, nodeId: selected.id }
      : selectedEdge
        ? { kind: 'edge', activityId, edgeId: selectedEdge.id }
        : selectedGroup
          ? { kind: 'group', activityId, groupId: selectedGroup.id }
          : selectedComment
            ? { kind: 'comment', activityId, commentId: selectedComment.id }
            : { kind: 'activity', activityId }
  const discussionCount = discussionsAbout(project, discussionAnchor).filter(
    (thread) => thread.status === 'open' || thread.status === 'pending',
  ).length
  // A selected element shows its own issues. With nothing selected, the tab shows the activity.
  const validationIssues = selectedEdge
    ? issues.filter((issue) => issue.location.edgeId === selectedEdge.id)
    : selected
      ? issues.filter((issue) => issue.location.nodeId === selected.id)
      : issues
  const validationScope = selectedEdge
    ? 'This connection'
    : selected
      ? 'This node'
      : 'Whole activity'
  const activityIssueCount = issues.filter((issue) => issue.severity !== 'info').length

  const chooseNode = (id: string | undefined) => {
    setBoxSelection([])
    setSelectedId(id)
    if (id) {
      setSelectedEdgeId(undefined)
      setPanel('details')
    }
  }
  const chooseEdge = (id: string | undefined) => {
    setBoxSelection([])
    setSelectedEdgeId(id)
    if (id) {
      setSelectedId(undefined)
      setPanel('details')
    }
  }
  /** Add a comment or a group: at the drop point when dragged, in a free spot when clicked. */
  const addKind = (kind: 'comment' | 'group', at?: { x: number; y: number }) => {
    let flowId: string | undefined
    mutate((tx) => {
      flowId = CANVAS_KINDS[kind].create?.(tx, activityId, activity, at)
    })
    if (flowId) chooseNode(flowId)
  }

  const addNode = (type: NodeType, at?: { x: number; y: number }) => {
    if (!canOffer(type, activity.nodes, kind)) return
    const taken = new Set(Object.keys(activity.nodes))
    const id = uniqueId(`n-${type}`, taken)
    const names = new Set(
      Object.values(activity.nodes)
        .map((n) => n.name)
        .filter(Boolean) as string[],
    )
    // A drag lands at the pointer. A click stacks below the lowest node, clear of the diagram.
    const lowest = Object.values(activity.nodes).reduce((max, n) => Math.max(max, n.ui?.y ?? 0), 0)
    const position = at ?? { x: 80, y: lowest + 96 }
    const node: TriccNode = { id, type, ui: { x: position.x, y: position.y } }
    // A goto gets a generated name too: not shown, but stable in exports that want one.
    if (needsName(type) || type === 'goto' || type === 'block')
      node.name = uniqueId(type, names, '_')
    if (isSelect(type) && type !== 'select_yesno') node.options = []
    if (type === 'acknowledge') node.required = true
    mutate((tx) => tx.addNode(activityId, node))
    chooseNode(id)
    // A clicked node lands below the diagram, possibly off-screen: pan to it (issue #92).
    if (!at) placementRef.current?.ensureVisible(id)
  }

  return (
    <div
      className="tricc-editor"
      data-testid="activity-editor"
      style={{ '--tricc-label-lines': labelLines } as CSSProperties}
    >
      <header className="tricc-editor__header">
        <h1>{resolve(activity.title, lang, lang) ?? activity.id}</h1>
        <Button
          variant="outline"
          size="icon-sm"
          type="button"
          data-testid="configure-activity"
          aria-label="Activity settings"
          title="Activity settings"
          onClick={() => setSettingsOpen(true)}
        >
          <GearIcon />
        </Button>
        {canWrite && (
          <Button
            variant="outline"
            size="icon-sm"
            className="text-destructive hover:text-destructive"
            type="button"
            data-testid="delete-activity"
            aria-label="Delete activity"
            title="Delete activity"
            onClick={() => setConfirmingDelete(true)}
          >
            <BinIcon />
          </Button>
        )}
        <span className="tricc-editor__kind" data-testid="activity-kind" data-kind={kind}>
          {kind === 'process' ? 'Segment' : kind === 'block' ? TERMS.block : 'Activity'}
        </span>
        <ParamsChip activityId={activityId} onOpen={() => setSettingsOpen(true)} />
        {kind === 'process' && (
          <span
            className="tricc-editor__process"
            data-testid="activity-process"
            title="A drawn segment page: its process label says which process it starts. Edit the labels in the activity settings."
          >
            Starts {processOf(activity) ?? 'no process'}
          </span>
        )}
        {canWrite && (
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="tidy-layout"
            onClick={tidyLayout}
          >
            Tidy layout
          </Button>
        )}
        {notice && (
          <p role="status" className="tricc-editor__notice" data-testid="editor-notice">
            {notice}
          </p>
        )}
      </header>

      {settingsOpen && (
        <ActivitySettings
          activity={activity}
          project={project}
          readOnly={!canWrite}
          onClose={closeSettings}
          onDeleted={deleted}
          onReveal={revealNode}
          onOpenCaller={onOpenCaller}
          onOpenActivity={onOpenActivity}
        />
      )}
      {confirmingDelete && canWrite && (
        <ConfirmActivityDelete
          activity={activity}
          project={project}
          onCancel={cancelDelete}
          onDeleted={deleted}
        />
      )}

      <div className="tricc-editor__body" {...layout.containerProps}>
        <DiagramDiscussContext.Provider value={{ activityId, open: openDiscuss }}>
          <ActivityCanvas
            activityId={activityId}
            activity={activity}
            project={project}
            issues={issues}
            selectedId={selectedId}
            selectedEdgeId={selectedEdgeId}
            boxSelection={boxSelection}
            onSelect={chooseNode}
            onSelectEdge={chooseEdge}
            onBoxSelect={chooseBox}
            placementRef={placementRef}
            dropping={dropping}
            onOpenActivity={onOpenActivity}
            reveal={reveal}
            onDropPictures={dropPictures}
          />
        </DiagramDiscussContext.Provider>

        <SidePanel
          layout={layout}
          label="Inspector"
          active={active}
          dot={unseen}
          tabs={
            <>
              {hasSelection && (
                <button
                  type="button"
                  role="tab"
                  id="tab-details"
                  data-testid="tab-details"
                  aria-selected={active === 'details'}
                  aria-controls="inspector-details"
                  onClick={() => setPanel('details')}
                >
                  Details
                </button>
              )}
              {canDiscuss && (
                <button
                  type="button"
                  role="tab"
                  id="tab-discussion"
                  data-testid="tab-discussion"
                  aria-selected={active === 'discussion'}
                  aria-controls="inspector-discussion"
                  onClick={() => setPanel('discussion')}
                >
                  Discussion
                  {discussionCount > 0 && (
                    <span className="tricc-inspector__count">{discussionCount}</span>
                  )}
                </button>
              )}
              <button
                type="button"
                role="tab"
                id="tab-nodes"
                data-testid="tab-nodes"
                aria-selected={active === 'nodes'}
                aria-controls="inspector-nodes"
                onClick={() => setPanel('nodes')}
              >
                Nodes
              </button>
              <button
                type="button"
                role="tab"
                id="tab-connection"
                data-testid="tab-connection"
                aria-selected={active === 'connection'}
                aria-controls="inspector-connection"
                onClick={() => setPanel('connection')}
              >
                Connection
              </button>
              <button
                type="button"
                role="tab"
                id="tab-validation"
                data-testid="tab-validation"
                aria-selected={active === 'validation'}
                aria-controls="inspector-validation"
                onClick={() => setPanel('validation')}
              >
                Validation
                {activityIssueCount > 0 && (
                  <span className="tricc-inspector__count" title="Issues in this activity">
                    {activityIssueCount}
                  </span>
                )}
              </button>
            </>
          }
        >
          {active === 'details' && (
            <div role="tabpanel" id="inspector-details" aria-labelledby="tab-details">
              {several && (
                <p data-testid="multi-selection">
                  {boxSelection.length} elements selected. Drag one of them to move them together.
                  Ctrl+click adds an element. Ctrl+C copies, Ctrl+X cuts, and Ctrl+V pastes.
                </p>
              )}
              {selectedGroup && (
                <GroupProperties
                  key={selectedGroup.id}
                  activityId={activityId}
                  activity={activity}
                  project={project}
                  group={selectedGroup}
                  lang={lang}
                  readOnly={!canWrite}
                  onUngrouped={() => setSelectedId(undefined)}
                />
              )}
              {selectedComment && (
                <CommentProperties
                  key={selectedComment.id}
                  activityId={activityId}
                  activity={activity}
                  comment={selectedComment}
                  lang={lang}
                  readOnly={!canWrite}
                  onDeleted={() => setSelectedId(undefined)}
                />
              )}
              {selected && (
                <NodeProperties
                  key={selected.id}
                  activityId={activityId}
                  node={selected}
                  lang={lang}
                  readOnly={!canWrite}
                  onReveal={revealNode}
                  onOpenSettings={
                    rootNode(activity)?.id === selected.id ? () => setSettingsOpen(true) : undefined
                  }
                  onOpenActivity={onOpenActivity}
                  onOpenCaller={onOpenCaller}
                  onDelete={() => {
                    mutate((tx) => tx.removeNode(activityId, selected.id))
                    setSelectedId(undefined)
                  }}
                  onMoved={() => setSelectedId(undefined)}
                  conceptRequested={conceptRequested}
                  onConceptOpened={() => setConceptRequested(false)}
                />
              )}
              {selectedEdge && (
                <EdgeProperties
                  key={selectedEdge.id}
                  activityId={activityId}
                  edge={selectedEdge}
                  readOnly={!canWrite}
                  onReveal={revealNode}
                />
              )}
            </div>
          )}

          {active === 'discussion' && (
            <div role="tabpanel" id="inspector-discussion" aria-labelledby="tab-discussion">
              {several ? (
                <p>Select one element to discuss it.</p>
              ) : (
                <DiscussionSection anchor={discussionAnchor} focusId={focusThread} />
              )}
            </div>
          )}

          {active === 'nodes' && (
            <div role="tabpanel" id="inspector-nodes" aria-labelledby="tab-nodes">
              {canWrite && (
                <NodePalette
                  nodes={activity.nodes}
                  kind={kind}
                  onAdd={addNode}
                  onAddKind={addKind}
                  clientToFlow={(clientX, clientY) =>
                    placementRef.current?.atClient(clientX, clientY)
                  }
                  onDraggingChange={setDropping}
                />
              )}
              <section className="tricc-node-list">
                {activity.nodeOrder.length === 0 && <p>This activity has no nodes.</p>}
                <ul data-testid="node-list">
                  {activity.nodeOrder.map((id) => {
                    const n = activity.nodes[id]
                    if (!n) return null
                    const text =
                      resolve(n.label, lang, lang) ??
                      n.name ??
                      NODE_TYPE_SPECS[n.type]?.label ??
                      n.type
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          data-testid={`select-node-${id}`}
                          aria-current={selectedId === id ? 'true' : undefined}
                          onClick={() => chooseNode(id)}
                        >
                          {text}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            </div>
          )}

          {active === 'connection' && (
            <section
              role="tabpanel"
              id="inspector-connection"
              aria-labelledby="tab-connection"
              className="tricc-edge-list"
            >
              {activity.edgeOrder.length === 0 && <p>This activity has no connections.</p>}
              <ul data-testid="edge-list">
                {activity.edgeOrder.map((id) => {
                  const e = activity.edges[id]
                  if (!e) return null
                  const answer = answerEdgeCaption(
                    activity.nodes[e.source],
                    e.value,
                    lang,
                    project,
                    labelChars,
                  )
                  const label = answer
                    ? answer.short
                    : branchKindOf(e.value) === 'condition'
                      ? shorten(renderCqlLabels(e.value ?? '', names))
                      : branchLabel(e.value)
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        data-testid={`select-edge-${id}`}
                        aria-current={selectedEdgeId === id ? 'true' : undefined}
                        onClick={() => chooseEdge(id)}
                      >
                        {e.source} → {e.target}
                        {label ? ` (${label})` : ''}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {active === 'validation' && (
            <section
              role="tabpanel"
              id="inspector-validation"
              aria-labelledby="tab-validation"
              className="tricc-validation"
            >
              <p data-testid="validation-scope">{validationScope}</p>
              <ValidationSummary
                issues={validationIssues}
                heading={false}
                links={{
                  node: revealNode,
                  edge: revealEdge,
                  settings: () => setSettingsOpen(true),
                }}
              />
            </section>
          )}
        </SidePanel>
      </div>
    </div>
  )
}

/**
 * Node properties.
 *
 * There is deliberately no `save` field — where an answer is persisted follows from its
 * concept (feature/20260825-project-format.md §3.1a), so it is shown as derived,
 * read-only information rather than authored per node.
 */
export function NodeProperties({
  activityId,
  node,
  lang,
  readOnly,
  onReveal,
  onDelete,
  onOpenSettings,
  onOpenActivity,
  onOpenCaller,
  onMoved,
  conceptRequested,
  onConceptOpened,
}: {
  activityId: string
  node: TriccNode
  lang: string
  readOnly: boolean
  onReveal?: (activityId: string, nodeId: string) => void
  onDelete?: () => void
  /** Open another activity (a goto's target). */
  onOpenActivity?: (activityId: string) => void
  /** Present on the root node: the start node is the activity, so it opens the activity settings. */
  onOpenSettings?: () => void
  /** On the root node: open a goto that leads to this activity. */
  onOpenCaller?: (activityId: string, nodeId: string) => void
  /** A prefilled value moved to the retrieval dictionary: the node is gone. */
  onMoved?: (code: string) => void
  /** Ctrl+M asked for the node's concept dialog; `onConceptOpened` says it was opened. */
  conceptRequested?: boolean
  onConceptOpened?: () => void
}) {
  const mutate = useMutate()
  const project = useProjectSnapshot()
  const activityData = project.activities[activityId]

  const update = (patch: Partial<TriccNode>) => {
    mutate((tx) => tx.updateNode(activityId, { ...node, ...patch }))
  }

  const concept = node.concept
    ? project.codeSystems[node.concept.system]?.concepts[node.concept.code]
    : undefined
  const textConcept = CONCEPT_NODE_TYPES.includes(node.type)
    ? lookupConcept(project, nodeConceptKey(project, node))
    : undefined

  // The start node is the activity: it has no fields of its own, only the activity's.
  if (onOpenSettings) {
    return (
      <section aria-labelledby="properties-heading" data-testid="node-properties">
        <h2 id="properties-heading">{node.type}</h2>
        <ActivitySummary activityId={activityId} lang={lang} onOpenSettings={onOpenSettings} />
        <CalledBy project={project} activityId={activityId} onOpenCaller={onOpenCaller} />
      </section>
    )
  }

  return (
    <section aria-labelledby="properties-heading" data-testid="node-properties">
      <h2 id="properties-heading">{node.type}</h2>

      {/* Sequence nodes, decisions and gotos have no business name. A name they carry (from a
          drawing, or generated for a goto) is kept in the file and never shown. */}
      {hasInternalName(node.type) ? null : (
        <>
          <label htmlFor="node-name">Name</label>
          <NameInput
            key={node.id}
            id="node-name"
            testId="field-name"
            value={node.name}
            readOnly={readOnly}
            onChange={(name) => update({ name })}
          />
        </>
      )}

      {CONCEPT_NODE_TYPES.includes(node.type) && (
        <ConceptCard
          activityId={activityId}
          node={node}
          lang={lang}
          readOnly={readOnly}
          onOpenNode={onReveal}
          openRequested={conceptRequested}
          onOpened={onConceptOpened}
        />
      )}

      {/* With a concept, the texts are the concept's and the card above edits them. */}
      {!textConcept && (
        <>
          <label htmlFor="node-label">Label</label>
          <WrappingInput
            size="sm"
            id="node-label"
            data-testid="field-label"
            value={resolve(node.label, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ label: e.target.value ? { [lang]: e.target.value } : undefined })
            }
          />
        </>
      )}

      {(node.type === 'calculate' || node.type === 'count' || node.type === 'add') && (
        <CqlExpressionField
          id="node-calculate"
          presenceField={`${activityId}/${node.id}/calculate`}
          testId="field-calculate"
          label="Calculation — CQL"
          value={node.calculate?.expression ?? ''}
          readOnly={readOnly}
          activityId={activityId}
          onReveal={onReveal}
          onChange={(expression) => update({ calculate: expression ? { expression } : undefined })}
        />
      )}

      {NODE_TYPE_SPECS[node.type]?.cqlReference && typeof node.reference !== 'object' && (
        <CqlExpressionField
          id="node-reference"
          presenceField={`${activityId}/${node.id}/reference`}
          testId="field-reference"
          label={node.type === 'rhombus' ? 'Decision — CQL' : 'Applies when — CQL'}
          value={typeof node.reference === 'string' ? node.reference : ''}
          readOnly={readOnly}
          activityId={activityId}
          onReveal={onReveal}
          onChange={(expression) => update({ reference: expression || undefined })}
        />
      )}

      {(node.type === 'integer' || node.type === 'decimal' || node.type === 'quantity') && (
        <>
          <label htmlFor="node-min">Minimum</label>
          <Input
            size="sm"
            id="node-min"
            type="number"
            data-testid="field-min"
            value={node.min ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ min: e.target.value === '' ? undefined : Number(e.target.value) })
            }
          />
          <label htmlFor="node-max">Maximum</label>
          <Input
            size="sm"
            id="node-max"
            type="number"
            data-testid="field-max"
            value={node.max ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ max: e.target.value === '' ? undefined : Number(e.target.value) })
            }
          />
        </>
      )}

      {node.type === 'quantity' && (
        <>
          <label htmlFor="node-unit">Unit</label>
          <Input
            size="sm"
            id="node-unit"
            data-testid="field-unit"
            value={node.unit ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            placeholder="kg"
            onChange={(e) => update({ unit: e.target.value || undefined })}
          />
          <label htmlFor="node-unit-system">Unit system</label>
          <Input
            size="sm"
            id="node-unit-system"
            data-testid="field-unit-system"
            value={node.unit_system ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            placeholder="http://unitsofmeasure.org"
            onChange={(e) => update({ unit_system: e.target.value || undefined })}
          />
          <label htmlFor="node-unit-code">Unit code</label>
          <UnitInput
            size="sm"
            id="node-unit-code"
            testId="field-unit-code"
            value={node.unit_code ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            placeholder="kg"
            check={!node.unit_system || node.unit_system === UCUM_SYSTEM}
            onChange={(unit_code) => update({ unit_code: unit_code || undefined })}
          />
        </>
      )}

      {isCapture(node.type) && (
        <label>
          <input
            type="checkbox"
            data-testid="field-required"
            checked={node.required === true}
            disabled={readOnly}
            onChange={(e) => update({ required: e.target.checked ? true : undefined })}
          />{' '}
          Required
        </label>
      )}

      {(isCapture(node.type) || node.constraint || node.constraintMessage) && (
        <>
          <CqlExpressionField
            id="node-constraint"
            presenceField={`${activityId}/${node.id}/constraint`}
            testId="field-constraint"
            label="Constraint — CQL"
            value={node.constraint?.expression ?? ''}
            readOnly={readOnly}
            activityId={activityId}
            onReveal={onReveal}
            onChange={(expression) =>
              update({
                constraint: expression ? { expression } : undefined,
              })
            }
          />
          <label htmlFor="node-constraint-message">Message when the constraint fails</label>
          <Input
            size="sm"
            id="node-constraint-message"
            data-testid="field-constraint-message"
            value={resolve(node.constraintMessage, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({
                constraintMessage: e.target.value ? { [lang]: e.target.value } : undefined,
              })
            }
          />
        </>
      )}

      {!textConcept && (isCapture(node.type) || node.type === 'note' || node.hint || node.help) && (
        <>
          <label htmlFor="node-hint">Hint</label>
          <Input
            size="sm"
            id="node-hint"
            data-testid="field-hint"
            value={resolve(node.hint, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ hint: e.target.value ? { [lang]: e.target.value } : undefined })
            }
          />
          <label htmlFor="node-help">Help</label>
          <Textarea
            size="sm"
            id="node-help"
            data-testid="field-help"
            value={resolve(node.help, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ help: e.target.value ? { [lang]: e.target.value } : undefined })
            }
          />
        </>
      )}

      {isSelect(node.type) && node.type !== 'select_yesno' && (
        <fieldset>
          <legend>Answers</legend>
          <p>Each answer is a line on the node. A link from that line follows the answer.</p>
          {(node.options ?? []).length === 0 && (
            <p>This question offers nothing to choose. Add the possible answers.</p>
          )}
          {(node.options ?? []).length > 0 && (
            <>
              <label htmlFor="node-none-option">None of these</label>
              <select
                id="node-none-option"
                data-testid="field-none-option"
                value={(node.options ?? []).find((o) => o.is_none)?.id ?? ''}
                disabled={readOnly}
                onChange={(e) =>
                  update({ options: withNone(node.options ?? [], e.target.value || undefined) })
                }
              >
                <option value="">No such answer</option>
                {(node.options ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {conceptText(
                      lookupConcept(project, optionConceptKey(project, o)),
                      'display',
                      lang,
                      project.languages.default,
                    ) ??
                      resolve(o.label, lang, lang) ??
                      o.name ??
                      o.id}
                  </option>
                ))}
              </select>
              <p>The answer that means none of the others applies, if the question has one.</p>
            </>
          )}
          {(node.options ?? []).map((op) => {
            // An answer with a concept edits the concept's text, shared by every question using it.
            const opKey = optionConceptKey(project, op)
            const opConcept = lookupConcept(project, opKey)
            return (
              <div key={op.id}>
                <label htmlFor={`opt-label-${op.id}`}>Answer</label>
                <Input
                  size="sm"
                  id={`opt-label-${op.id}`}
                  data-testid={`option-label-${op.id}`}
                  value={
                    opConcept
                      ? (opConcept.designations.find(
                          (d) =>
                            d.language === lang &&
                            !d.extension &&
                            designationUse(d) === 'q-display',
                        )?.value ?? '')
                      : (resolve(op.label, lang, lang) ?? '')
                  }
                  placeholder={
                    opConcept
                      ? (conceptText(opConcept, 'display', lang, project.languages.default) ?? '')
                      : ''
                  }
                  readOnly={readOnly}
                  disabled={readOnly}
                  onChange={(e) => {
                    if (opKey && opConcept) {
                      const next = withConceptText(
                        opConcept,
                        'q-display',
                        lang,
                        e.target.value || undefined,
                        project.languages.default,
                      )
                      mutate((tx) => tx.upsertConcept(opKey.system, next))
                      return
                    }
                    const options = (node.options ?? []).map((o) =>
                      o.id === op.id
                        ? { ...o, label: e.target.value ? { [lang]: e.target.value } : undefined }
                        : o,
                    )
                    update({ options })
                  }}
                />
                <label htmlFor={`opt-name-${op.id}`}>Answer name</label>
                <NameInput
                  id={`opt-name-${op.id}`}
                  testId={`option-name-${op.id}`}
                  value={op.name}
                  readOnly={readOnly}
                  onChange={(name) => {
                    const options = (node.options ?? []).map((o) =>
                      o.id === op.id ? { ...o, name } : o,
                    )
                    update({ options })
                  }}
                />
                <label className="tricc-check">
                  <input
                    type="checkbox"
                    data-testid={`option-none-${op.id}`}
                    checked={op.is_none === true}
                    disabled={readOnly}
                    onChange={(e) =>
                      update({
                        options: withNone(node.options ?? [], e.target.checked ? op.id : undefined),
                      })
                    }
                  />
                  None of these
                </label>
                {!readOnly && (
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    data-testid={`remove-option-${op.id}`}
                    onClick={() =>
                      update({ options: (node.options ?? []).filter((o) => o.id !== op.id) })
                    }
                  >
                    Remove answer
                  </Button>
                )}
              </div>
            )
          })}
          {!readOnly && (
            <AnswerPicker
              node={node}
              onAdd={(option) => update({ options: [...(node.options ?? []), option] })}
            />
          )}
        </fieldset>
      )}

      {node.type === 'select_yesno' && (
        <p>Yes and no are the answers. You do not list them separately.</p>
      )}

      {node.type === 'acknowledge' && (
        <p>
          The health worker sees this message and must select “OK. Please continue.” before
          continuing.
        </p>
      )}

      {(node.type === 'diagnosis' || node.type === 'proposed_diagnosis') && (
        <>
          <label htmlFor="node-severity">Severity</label>
          <select
            id="node-severity"
            data-testid="field-severity"
            value={node.severity ?? ''}
            disabled={readOnly}
            onChange={(e) =>
              update({
                severity: (e.target.value || undefined) as TriccNode['severity'],
              })
            }
          >
            <option value="">Not set</option>
            <option value="light">Light</option>
            <option value="mild">Mild</option>
            <option value="moderate">Moderate</option>
            <option value="severe">Severe</option>
          </select>
          <label htmlFor="node-priority">Priority</label>
          <Input
            size="sm"
            id="node-priority"
            type="number"
            data-testid="field-priority"
            value={node.priority ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({
                priority: e.target.value === '' ? undefined : Number(e.target.value),
              })
            }
          />
        </>
      )}

      {node.type === 'populate' && (
        <PopulateFields
          activityId={activityId}
          node={node}
          readOnly={readOnly}
          update={update}
          {...(onMoved ? { onMoved } : {})}
        />
      )}

      {node.type === 'create_task' && (
        <CreateTaskFields activityId={activityId} node={node} readOnly={readOnly} update={update} />
      )}

      {node.type === 'link_out' && (
        <LinkOutField activityId={activityId} node={node} readOnly={readOnly} update={update} />
      )}

      {node.type === 'wait' && (
        <WaitFields
          key={node.id}
          activityId={activityId}
          node={node}
          readOnly={readOnly}
          update={update}
          {...(onReveal ? { onReveal } : {})}
        />
      )}

      {node.type === 'goto' && (
        <>
          <ActivityRefField
            testId="field-link"
            label="Goes to"
            value={node.link}
            project={project}
            readOnly={readOnly}
            // Only normal activities: a process activity is an entry point chained by the
            // process mechanism, not something to jump into. tricc_oo documents the same
            // rule (feature/goto-snippet-injection.md), but nothing there enforces it.
            kind="activity"
            exclude={[activityId]}
            onChange={(link) => update({ link })}
          />
          {onOpenActivity && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="goto-open"
              disabled={!node.link || !project.activities[node.link]}
              title="The button on the node does the same"
              onClick={() => node.link && onOpenActivity(node.link)}
            >
              Open activity
            </Button>
          )}
          {node.link && project.activities[node.link] && rowsFor(project, node.link).length > 0 && (
            <CallArguments
              activityId={activityId}
              node={node}
              readOnly={readOnly}
              onChange={(args) => update({ args })}
            />
          )}
        </>
      )}

      {node.type === 'block' && (
        <>
          <p className="tricc-palette__hint">{TERMS.blockOrGoto}</p>
          <details className="tricc-blocks__naming" data-testid="block-naming">
            <summary>Using this block several times</summary>
            <ul>
              {TERMS.naming.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
          <ActivityRefField
            testId="field-block"
            label="Uses the block"
            value={node.link}
            project={project}
            readOnly={readOnly}
            kind="block"
            exclude={[activityId]}
            onChange={(link) => update({ link })}
          />
          {onOpenActivity && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="block-open"
              disabled={!node.link || !project.activities[node.link]}
              onClick={() => node.link && onOpenActivity(node.link)}
            >
              Open block
            </Button>
          )}
          {node.link && project.activities[node.link] && (
            <CallArguments
              activityId={activityId}
              node={node}
              readOnly={readOnly}
              onChange={(args) => update({ args })}
            />
          )}
          {node.link && project.activities[node.link] && (
            <UseOutputs activityId={activityId} node={node} />
          )}
        </>
      )}

      {isRepeatable(node.type) && (
        <RepeatFields node={node} readOnly={readOnly} idPrefix="node" onChange={update} />
      )}

      {(node.type === 'goto' || node.type === 'block') && (
        <ShowAsField
          value={node}
          resolved={defaultShowAs(node, project)}
          defaultFrom={node.type === 'goto' ? 'the activity' : 'the block'}
          readOnly={readOnly}
          idPrefix="node"
          onChange={update}
        />
      )}

      <label htmlFor="node-intent">Relevance — what it should do</label>
      <Input
        size="sm"
        id="node-intent"
        data-testid="field-relevance-intent"
        value={resolve(node.relevance?.intent, lang, lang) ?? ''}
        readOnly={readOnly}
        disabled={readOnly}
        onChange={(e) =>
          update({
            relevance: mergeExpression(node.relevance, {
              intent: e.target.value ? { [lang]: e.target.value } : undefined,
            }),
          })
        }
      />

      <CqlExpressionField
        id="node-expression"
        presenceField={`${activityId}/${node.id}/relevance`}
        testId="field-relevance-expression"
        label="Relevance — CQL"
        rows={2}
        value={node.relevance?.expression ?? ''}
        readOnly={readOnly}
        activityId={activityId}
        onReveal={onReveal}
        onChange={(expression) =>
          update({
            relevance: mergeExpression(node.relevance, {
              expression: expression || undefined,
            }),
          })
        }
      />

      {/* Derived, never authored here. */}
      <p data-testid="persistence-derived">
        Stored as:{' '}
        {concept?.targetResource
          ? `${concept.targetResource}${concept.targetPath ? `.${concept.targetPath}` : ''}`
          : (concept?.conceptType ?? 'not determined until a concept is bound')}
      </p>

      {activityData && Object.values(activityData.edges).some((e) => e.target === node.id) && (
        <SequencePaths
          activityId={activityId}
          activity={activityData}
          lang={lang}
          nodeId={node.id}
          sequenceDriven={node.type === 'calculate' && !node.calculate?.expression?.trim()}
          onReveal={onReveal}
        />
      )}

      <ElementHistoryButton element={elementKey.node(activityId, node.id)} />
      {!readOnly && onDelete && (
        <Button
          variant="destructive"
          size="sm"
          type="button"
          data-testid={`delete-${node.id}`}
          onClick={onDelete}
        >
          Delete node
        </Button>
      )}
    </section>
  )
}

const BRANCH_CHOICES: { kind: BranchKind; label: string; value: string | undefined }[] = [
  { kind: 'unconditional', label: 'Unconditional', value: undefined },
  { kind: 'yes', label: 'Yes', value: 'yes' },
  { kind: 'no', label: 'No', value: 'no' },
  { kind: 'continue', label: 'Continue', value: 'continue' },
]

/**
 * Branch semantics as a typed choice rather than free text. Free-typing `yes` into a
 * condition field is the most common draw.io authoring error this removes.
 */
export function EdgeProperties({
  activityId,
  edge,
  readOnly,
  onReveal,
}: {
  activityId: string
  edge: TriccEdge
  readOnly: boolean
  onReveal?: (activityId: string, nodeId: string) => void
}) {
  const mutate = useMutate()
  const project = useProjectSnapshot()
  const { labelChars } = useEditorPreferences()
  const lang = project.languages.default
  const source = project.activities[activityId]?.nodes[edge.source]
  const followed = answerEdgeCaption(source, edge.value, lang, project, labelChars)
  const kind = branchKindOf(edge.value)

  const set = (value: string | undefined) => {
    mutate((tx) => tx.updateEdge(activityId, { ...edge, value }))
  }

  return (
    <section aria-labelledby="edge-heading" data-testid="edge-properties">
      <h2 id="edge-heading">Connection</h2>
      <p>
        {edge.source} → {edge.target}
      </p>

      <label htmlFor="edge-kind">Branch</label>
      <select
        id="edge-kind"
        data-testid="field-branch-kind"
        value={kind}
        disabled={readOnly}
        onChange={(e) => {
          const next = e.target.value as BranchKind
          if (next === 'score') set('1')
          else if (next === 'condition')
            set(edge.value && branchKindOf(edge.value) === 'condition' ? edge.value : 'true')
          else set(BRANCH_CHOICES.find((c) => c.kind === next)?.value)
        }}
      >
        {BRANCH_CHOICES.map((c) => (
          <option key={c.kind} value={c.kind}>
            {c.label}
          </option>
        ))}
        <option value="score">Score</option>
        <option value="condition">Condition</option>
      </select>

      {kind === 'score' && (
        <>
          <label htmlFor="edge-score">Score</label>
          <Input
            size="sm"
            id="edge-score"
            type="number"
            data-testid="field-branch-score"
            value={edge.value ?? '1'}
            disabled={readOnly}
            onChange={(e) => set(e.target.value)}
          />
        </>
      )}

      {followed && answerCode(edge.value) && (
        <p data-testid="edge-answer">Follows {followed.title}.</p>
      )}

      {kind === 'condition' && (
        <CqlExpressionField
          id="edge-condition"
          presenceField={`${activityId}/${edge.id}/condition`}
          testId="field-branch-condition"
          label="Condition — CQL"
          rows={2}
          value={edge.value ?? ''}
          readOnly={readOnly}
          activityId={activityId}
          onReveal={onReveal}
          onChange={(expression) => set(expression)}
        />
      )}
    </section>
  )
}

function shorten(text: string): string {
  return text.length > 42 ? `${text.slice(0, 41)}…` : text
}

function mergeExpression(
  current: TriccNode['relevance'],
  patch: { intent?: Record<string, string> | undefined; expression?: string | undefined },
): TriccNode['relevance'] {
  const next = { ...current, ...patch }
  if (patch.intent === undefined && 'intent' in patch) delete next.intent
  if (patch.expression === undefined && 'expression' in patch) delete next.expression
  const hasIntent = next.intent && Object.keys(next.intent).length > 0
  const hasExpr = next.expression && next.expression !== ''
  return hasIntent || hasExpr ? next : undefined
}

/**
 * Context-aware palette: offering a node that will immediately fail validation is a worse
 * experience than not offering it (feature/20260825-activity-editor.md §2).
 */
function canOffer(type: NodeType, nodes: Record<string, TriccNode>, kind?: string): boolean {
  const spec = NODE_TYPE_SPECS[type]
  if (!spec.drawable || spec.offered === false) return false
  // A block is entered and left like an activity: no process start or end.
  if (kind === 'block' && (type === 'start' || type === 'end' || type === 'activity_start'))
    return false
  // An activity has exactly one root, and which root it has decides its kind. Neither is
  // offered once one exists, and both are offered only to repair an activity that has none.
  // An activity may finish in several places, so Activity end stays on the palette.
  if (spec.root) return !Object.values(nodes).some((n) => NODE_TYPE_SPECS[n.type]?.root)
  return true
}

/** A text field keeps the browser's own copy, cut and paste. */
function editingField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
  )
}

const DRAG_THRESHOLD_PX = 4

/**
 * Palette entries are dragged onto the diagram. A click, or a keyboard press, still
 * adds the node below the lowest one.
 */
function NodePalette({
  nodes,
  kind,
  onAdd,
  onAddKind,
  clientToFlow,
  onDraggingChange,
}: {
  nodes: Record<string, TriccNode>
  /** The page's kind: a block offers no process start or end. */
  kind?: string
  onAdd: (type: NodeType, at?: { x: number; y: number }) => void
  /** Add a group (a section of the form) or a comment (drawing only), dragged or clicked. */
  onAddKind?: (kind: 'comment' | 'group', at?: { x: number; y: number }) => void
  clientToFlow: (clientX: number, clientY: number) => { x: number; y: number } | undefined
  onDraggingChange: (dragging: boolean) => void
}) {
  // A palette item is a node type, or a kind of element that is not a node.
  type Item = NodeType | 'comment' | 'group'
  const isKind = (item: Item): item is 'comment' | 'group' => item === 'comment' || item === 'group'
  const add = (item: Item, at?: { x: number; y: number }) =>
    isKind(item) ? onAddKind?.(item, at) : onAdd(item, at)
  const onAddRef = useRef(add)
  const clientToFlowRef = useRef(clientToFlow)
  onAddRef.current = add
  clientToFlowRef.current = clientToFlow
  const gesture = useRef<{ type: Item; x: number; y: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const stopDrag = useRef<(() => void) | null>(null)
  const [ghost, setGhost] = useState<{ type: Item; x: number; y: number } | null>(null)
  const itemLabel = (item: Item) =>
    item === 'comment'
      ? 'Sticky note'
      : item === 'group'
        ? 'Group'
        : (NODE_TYPE_SPECS[item]?.label ?? item)

  useEffect(() => {
    onDraggingChange(ghost !== null)
  }, [ghost, onDraggingChange])

  useEffect(() => () => stopDrag.current?.(), [])

  useEffect(() => {
    if (!ghost) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (gesture.current?.moved) suppressClick.current = true
      gesture.current = null
      stopDrag.current?.()
      stopDrag.current = null
      setGhost(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ghost])

  const pointerDown = (type: Item) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    stopDrag.current?.()
    suppressClick.current = false
    gesture.current = { type, x: event.clientX, y: event.clientY, moved: false }
    const move = (ev: PointerEvent) => {
      const current = gesture.current
      if (!current) return
      const dx = ev.clientX - current.x
      const dy = ev.clientY - current.y
      if (!current.moved && dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return
      current.moved = true
      setGhost({ type: current.type, x: ev.clientX, y: ev.clientY })
    }
    const clear = () => {
      stopDrag.current?.()
      stopDrag.current = null
      gesture.current = null
      setGhost(null)
    }
    const finish = (ev: PointerEvent) => {
      const current = gesture.current
      const moved = current?.moved ?? false
      clear()
      if (!moved || !current) return
      suppressClick.current = true
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)
      if (!hit?.closest('[data-testid="activity-canvas"]')) return
      const at = clientToFlowRef.current(ev.clientX, ev.clientY)
      if (at) onAddRef.current(current.type, at)
    }
    const cancel = () => {
      if (gesture.current?.moved) suppressClick.current = true
      clear()
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
    }
    stopDrag.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
  }

  return (
    <div className="tricc-palette" aria-labelledby="palette-heading">
      <h2 id="palette-heading">Add a node</h2>
      <p className="tricc-palette__hint">Drag onto the diagram to choose where it lands.</p>
      {Object.entries(NODE_TYPE_GROUPS).map(([group, types]) => (
        <fieldset key={group} data-testid={`palette-${group}`} className="tricc-palette__group">
          <legend>{PALETTE_GROUP_LABELS[group as PaletteGroup] ?? group}</legend>
          {types
            .filter((t) => canOffer(t, nodes, kind))
            .map((type) => (
              <button
                key={type}
                type="button"
                data-testid={`add-${type}`}
                title="Drag onto the diagram to place it"
                onPointerDown={pointerDown(type)}
                onClick={() => {
                  if (suppressClick.current) {
                    suppressClick.current = false
                    return
                  }
                  onAdd(type)
                }}
              >
                {NODE_TYPE_SPECS[type]?.label ?? type}
              </button>
            ))}
        </fieldset>
      ))}
      {onAddKind && (
        <fieldset data-testid="palette-annotations" className="tricc-palette__group">
          <legend>Organise</legend>
          {(
            [
              [
                'group',
                'A frame for a section of the form. Drag it onto the diagram, then drag nodes into it.',
              ],
              [
                'comment',
                'A note for authors, only on the drawing. It is not part of the guideline.',
              ],
            ] as const
          ).map(([kind, title]) => (
            <button
              key={kind}
              type="button"
              data-testid={`add-${kind}`}
              title={title}
              onPointerDown={pointerDown(kind)}
              onClick={() => {
                if (suppressClick.current) {
                  suppressClick.current = false
                  return
                }
                onAddKind(kind)
              }}
            >
              {itemLabel(kind)}
            </button>
          ))}
        </fieldset>
      )}
      {ghost &&
        createPortal(
          <div
            className="tricc-palette-ghost"
            data-testid="palette-drag-ghost"
            style={{ left: ghost.x, top: ghost.y }}
          >
            {itemLabel(ghost.type)}
          </div>,
          document.body,
        )}
    </div>
  )
}

/**
 * What a Use block gives back, by the names later fields read (feature/20261106-block-outputs-
 * and-abstract-concepts.md §1.2). An output whose name uses a setting with no single value here
 * is listed under its template name.
 */
function UseOutputs({ activityId, node }: { activityId: string; node: TriccNode }) {
  const project = useProjectSnapshot()
  const outputs = blockOutputs(project, activityId, node)
  return (
    <fieldset className="tricc-call-args" data-testid="use-outputs">
      <legend>What it gives back</legend>
      {outputs.length === 0 ? (
        <p data-testid="use-outputs-none">Nothing: the block keeps all its fields internal.</p>
      ) : (
        <ul className="tricc-params__list">
          {outputs.map((o) => (
            <li
              key={o.template}
              className="tricc-params__row"
              data-testid={`use-output-${o.name ?? o.template}`}
            >
              <code>{o.name ?? o.template}</code> {o.label && <span>{o.label}</span>}{' '}
              {o.concept && isAbstractConcept(o.concept) && (
                <span
                  className="tricc-badge"
                  title={`Texts from the abstract concept ${o.template}`}
                >
                  Abstract
                </span>
              )}
              {o.name === undefined && (
                <span
                  className="tricc-badge tricc-badge--warning"
                  title="A setting this name uses has no single value here"
                >
                  Unresolved
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  )
}

/** The values of a call (Use block, Go to activity), as a form built from the target's parameters. */
function CallArguments({
  activityId,
  node,
  readOnly,
  onChange,
}: {
  activityId: string
  node: TriccNode
  readOnly: boolean
  onChange: (args: TriccNode['args']) => void
}) {
  const project = useProjectSnapshot()
  const bindable = effectiveParams(project, activityId).map((e) => e.name)
  return (
    <fieldset className="tricc-call-args" data-testid="call-args">
      <legend>Settings for this use</legend>
      <ArgumentForm
        project={project}
        rows={rowsFor(project, node.link!)}
        values={node.args}
        onChange={onChange}
        readOnly={readOnly}
        testId="call-arg"
        inherited={inheritedAtCall(project, activityId)}
        bindable={bindable}
      />
    </fieldset>
  )
}

/** The page's parameters, at a glance, in the header; a click opens the settings. */
function ParamsChip({ activityId, onOpen }: { activityId: string; onOpen: () => void }) {
  const project = useProjectSnapshot()
  const rows = effectiveParams(project, activityId)
  if (rows.length === 0) return null
  const names = rows.map((r) => paramLabel(project, r.declaredIn, r.param))
  return (
    <button
      type="button"
      className="tricc-badge tricc-editor__params"
      data-testid="activity-params"
      title={`${TERMS.settings}: ${names.join(', ')}. Click to edit.`}
      onClick={onOpen}
    >
      {TERMS.settings}: {names.join(', ')}
    </button>
  )
}

/** Read-only view of the activity on its root node, with the way into its settings. */
function ActivitySummary({
  activityId,
  lang,
  onOpenSettings,
}: {
  activityId: string
  lang: string
  onOpenSettings: () => void
}) {
  const project = useProjectSnapshot()
  const activity = project.activities[activityId]
  if (!activity) return null
  const process = processOf(activity)
  return (
    <div className="tricc-activity-summary" data-testid="activity-summary">
      <p>This node is the activity.</p>
      <dl>
        <dt>Title</dt>
        <dd>{resolve(activity.title, lang, lang) ?? activity.id}</dd>
        <dt>Name</dt>
        <dd>{activity.name ?? `${titleSlug(activity, lang)} (from the title)`}</dd>
        {process && (
          <>
            <dt>CPG process</dt>
            <dd>{process}</dd>
          </>
        )}
        {activity.applicability?.expression && (
          <>
            <dt>Applies when</dt>
            <dd>
              <CqlExpressionField
                id="activity-summary-applicability"
                testId="activity-summary-applicability"
                label="Applies when"
                hideLabel
                value={activity.applicability.expression}
                readOnly
                activityId={activityId}
                onChange={() => {}}
              />
            </dd>
          </>
        )}
      </dl>
      <Button
        variant="outline"
        size="sm"
        type="button"
        data-testid="root-activity-settings"
        onClick={onOpenSettings}
      >
        Activity settings
      </Button>
    </div>
  )
}

/** Mark one answer as "none of these" (or none of them): at most one per question. */
function withNone(options: SelectOption[], noneId: string | undefined): SelectOption[] {
  return options.map((o) => {
    const { is_none: _was, ...rest } = o
    return o.id === noneId ? { ...rest, is_none: true } : rest
  })
}
