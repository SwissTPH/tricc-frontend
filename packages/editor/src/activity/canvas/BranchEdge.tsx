import { useContext, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  useReactFlow,
  type EdgeProps,
  type Edge,
} from '@xyflow/react'
import { useProjectSnapshot } from '../../runtime/context.js'
import { useDiagramDiscuss } from '../../discussion/context.js'
import { ElementMark } from '../../discussion/ElementMark.js'
import { discussCounts } from '../../discussion/marks.js'
import { selectorsLabel, useRemoteSelectors } from './RemoteCursors.js'
import { EdgeWaypointsContext, removeWaypoint, waypointPath, type Point } from './waypoints.js'

export type BranchKind = 'unconditional' | 'yes' | 'no' | 'continue' | 'score' | 'condition'

export type TriccFlowEdge = Edge<
  {
    value?: string
    kind: BranchKind
    display?: string
    title?: string
    /** Bends the author placed, in flow coordinates (`ui.waypoints`). */
    waypoints?: Point[]
  },
  'branch'
>

/**
 * Edge branch semantics, shown as a chosen label rather than free text.
 *
 * `follow` / `suivre` are read but never written. The canvas says Continue; the stored
 * value is `continue`, and save rewrites the deprecated spellings.
 */
export function branchKindOf(value: string | undefined): BranchKind {
  const v = value?.trim().toLowerCase()
  if (!v) return 'unconditional'
  if (v === 'yes' || v === 'oui') return 'yes'
  if (v === 'no' || v === 'non') return 'no'
  if (v === 'continue' || v === 'follow' || v === 'suivre') return 'continue'
  if (/^[+-]?\d+$/.test(v)) return 'score'
  return 'condition'
}

export function branchLabel(value: string | undefined): string {
  const kind = branchKindOf(value)
  switch (kind) {
    case 'unconditional':
      return ''
    case 'yes':
      return 'Yes'
    case 'no':
      return 'No'
    case 'continue':
      return 'Continue'
    case 'score':
      return `Score ${value}`
    case 'condition':
      // Truncated: the full expression lives in the properties panel.
      return (value ?? '').length > 28 ? `${(value ?? '').slice(0, 27)}…` : (value ?? '')
  }
}

export function TriccEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  markerEnd,
}: EdgeProps<TriccFlowEdge>) {
  const setWaypoints = useContext(EdgeWaypointsContext)
  /** The bends while one is being dragged; stored when the pointer is released. */
  const [draft, setDraft] = useState<Point[] | null>(null)
  const points = draft ?? data?.waypoints ?? []
  const bent =
    points.length > 0
      ? waypointPath({ x: sourceX, y: sourceY }, points, { x: targetX, y: targetY })
      : undefined
  const [path, labelX, labelY] = bent
    ? [bent.path, bent.labelX, bent.labelY]
    : getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        borderRadius: 8,
      })
  const kind = data?.kind ?? 'unconditional'
  const full = data?.display ?? branchLabel(data?.value)
  const label = full.length > 42 ? `${full.slice(0, 41)}…` : full
  const tip =
    data?.title ??
    (data?.display && data.value && data.display !== data.value
      ? `${data.display}\n${data.value}`
      : undefined)
  const diagram = useDiagramDiscuss()
  const project = useProjectSnapshot()
  const discussed =
    diagram && discussCounts(project, { kind: 'edge', activityId: diagram.activityId, edgeId: id })
  // Someone else has this link selected: a wide line in their colour under it, and their name.
  const selectors = useRemoteSelectors(id, 'edge')
  const remote = selectors[0]

  return (
    <>
      {remote && (
        <path
          d={path}
          className="tricc-edge-remote"
          data-testid={`remote-selection-${id}`}
          data-peer={remote.id}
          style={{ stroke: remote.colour }}
        />
      )}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        className={`tricc-edge tricc-edge--${kind} ${selected ? 'is-selected' : ''}`}
      />
      {selected && setWaypoints && points.length > 0 && (
        <EdgeLabelRenderer>
          {points.map((point, index) => (
            <WaypointHandle
              key={index}
              edgeId={id}
              index={index}
              point={point}
              points={points}
              onDraft={setDraft}
              onCommit={(next) => {
                setDraft(null)
                setWaypoints(id, next.length > 0 ? next : undefined)
              }}
            />
          ))}
        </EdgeLabelRenderer>
      )}
      {(label || discussed) && (
        <EdgeLabelRenderer>
          <div
            className={`tricc-edge__label tricc-edge__label--${kind}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            data-testid={`edge-label-${id}`}
            title={tip}
          >
            {label}
            <ElementMark kind="edge" id={id} />
          </div>
        </EdgeLabelRenderer>
      )}
      {remote && (
        <EdgeLabelRenderer>
          <span
            className="tricc-remote-tag tricc-remote-tag--edge"
            style={{
              background: remote.colour,
              transform: `translate(-50%, -150%) translate(${labelX}px, ${labelY - 12}px)`,
            }}
            title={`Selected by ${selectors.map((p) => p.displayName).join(', ')}`}
          >
            {selectorsLabel(selectors)}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

/**
 * A bend of the selected link: drag it to move it, double-click it to remove it. While it
 * moves only this view changes; the document is written once, on release.
 */
function WaypointHandle({
  edgeId,
  index,
  point,
  points,
  onDraft,
  onCommit,
}: {
  edgeId: string
  index: number
  point: Point
  points: Point[]
  onDraft: (points: Point[] | null) => void
  onCommit: (points: Point[]) => void
}) {
  const flow = useReactFlow()
  const [dragging, setDragging] = useState<{ moved: boolean; points: Point[] } | null>(null)
  const at = (event: ReactPointerEvent) =>
    flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: true })

  return (
    <div
      className="tricc-edge__waypoint nodrag nopan"
      data-testid={`edge-${edgeId}-waypoint-${index}`}
      title="Drag to move this bend; double-click to remove it"
      style={{ transform: `translate(-50%, -50%) translate(${point.x}px, ${point.y}px)` }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging({ moved: false, points })
      }}
      onPointerMove={(event) => {
        if (!dragging) return
        const next = dragging.points.map((p, i) => (i === index ? at(event) : p))
        setDragging({ moved: true, points: next })
        onDraft(next)
      }}
      onPointerUp={(event) => {
        if (!dragging) return
        event.currentTarget.releasePointerCapture(event.pointerId)
        setDragging(null)
        if (dragging.moved) onCommit(dragging.points)
        else onDraft(null)
      }}
      onDoubleClick={(event) => {
        event.stopPropagation()
        onCommit(removeWaypoint(points, index))
      }}
    />
  )
}
