import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import {
  isSelect,
  NODE_TYPE_SPECS,
  needsName,
  resolve,
  validateActivity,
  activityKind,
  processOf,
  rootNode,
  type Anchor,
  type NodeType,
  type TriccNode,
  effectiveParams,
  paramLabel,
} from '@tricc/core'

import {
  useCanWrite,
  useCapability,
  useEditorPreferences,
  useMutate,
  useProjectSnapshot,
} from '../runtime/context.js'
import { ValidationSummary } from '../project/Overview.js'
import { uniqueId } from '../lib/unique-id.js'

import { PANEL_MIN, SidePanel, usePanelLayout } from '../components/SidePanel.js'

import { expressionNames, renderCqlLabels } from '../cql/names.js'
import { ActivityCanvas, type CanvasPlacement } from './canvas/Canvas.js'
import { autoLayout, renderedNodeSize } from './canvas/layout.js'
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
import { branchKindOf, branchLabel } from './canvas/BranchEdge.js'
import { answerEdgeCaption } from './canvas/answer.js'

import { BinIcon, GearIcon } from '../components/Dialog.js'
import { CONCEPT_NODE_TYPES } from '../terminology/ConceptCard.js'

import { ActivitySettings, ConfirmActivityDelete } from './ActivitySettings.js'
import { useAddImages } from '../media/images.js'
import { showPictureOn } from '../media/attach.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'

import { DiscussionSection } from '../discussion/Discussion.js'
import { TERMS } from '../blocks/terms.js'
import { DiagramDiscussContext } from '../discussion/context.js'

import { discussionsAbout } from '../discussion/marks.js'
import { canOffer, NodePalette } from './NodePalette.js'
import { NodeProperties } from './NodeProperties.js'
import { EdgeProperties } from './EdgeProperties.js'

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
          <label className="tricc-editor__process">
            Starts
            <Input
              size="sm"
              data-testid="activity-process"
              list="cpg-processes"
              value={processOf(activity) ?? ''}
              disabled={!canWrite}
              onChange={(e) => {
                const process = e.target.value || undefined
                mutate((tx) => tx.setActivityProcess(activityId, process))
              }}
            />
          </label>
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

function shorten(text: string): string {
  return text.length > 42 ? `${text.slice(0, 41)}…` : text
}

/** A text field keeps the browser's own copy, cut and paste. */
function editingField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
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
