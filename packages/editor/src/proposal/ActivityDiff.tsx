import { useMemo } from 'react'
import { canonicalJson, type Activity, type TriccNode } from '@tricc/core'

type Status = 'added' | 'removed' | 'changed' | 'same'

const NODE_W = 160
const NODE_H = 48
const PAD = 24

/** A node without its layout: what decides whether it changed. */
function content(node: TriccNode | undefined): string {
  if (!node) return ''
  const { ui: _ui, labelDoc: _doc, ...rest } = node
  return canonicalJson(rest)
}

function statusOf<T>(before: T | undefined, after: T | undefined, same: boolean): Status {
  if (before === undefined) return 'added'
  if (after === undefined) return 'removed'
  return same ? 'same' : 'changed'
}

/** Absolute position of a node: inside a group, its `ui` is relative to the group. */
function place(
  activity: Activity,
  node: TriccNode,
): { x: number; y: number; w: number; h: number } {
  const group = node.group ? activity.groups?.find((g) => g.id === node.group) : undefined
  return {
    x: (node.ui?.x ?? 0) + (group?.x ?? 0),
    y: (node.ui?.y ?? 0) + (group?.y ?? 0),
    w: node.ui?.width ?? NODE_W,
    h: node.ui?.height ?? NODE_H,
  }
}

/**
 * The activity's diagram with nodes and links coloured added / changed / removed against the
 * guideline (feature/20261213-proposed-changes.md phase 3), the selected element outlined. Drawn
 * from the nodes' own positions, read only: a picture of the difference, not an editor.
 */
export function ActivityDiff({
  before,
  after,
  focus,
  lang,
}: {
  /** The activity in the guideline now; undefined when the proposal adds it. */
  before: Activity | undefined
  /** The activity with the proposal; undefined when the proposal removes it. */
  after: Activity | undefined
  /** The node or link id the review has selected. */
  focus?: string
  lang: string
}) {
  const drawing = useMemo(() => {
    const ids = new Set([...Object.keys(after?.nodes ?? {}), ...Object.keys(before?.nodes ?? {})])
    const nodes = [...ids].map((id) => {
      const b = before?.nodes[id]
      const a = after?.nodes[id]
      const node = (a ?? b)!
      const where = place((a ? after : before)!, node)
      const moved = a && b && canonicalJson(a.ui) !== canonicalJson(b.ui)
      const status = statusOf(b, a, content(a) === content(b))
      const label = node.label?.[lang] ?? Object.values(node.label ?? {})[0] ?? node.name ?? id
      return { id, ...where, status, moved: !!moved && status === 'same', label }
    })
    const at = new Map(nodes.map((n) => [n.id, n]))
    const edgeIds = new Set([
      ...Object.keys(after?.edges ?? {}),
      ...Object.keys(before?.edges ?? {}),
    ])
    const edges = [...edgeIds].flatMap((id) => {
      const b = before?.edges[id]
      const a = after?.edges[id]
      const edge = (a ?? b)!
      const s = at.get(edge.source)
      const t = at.get(edge.target)
      if (!s || !t) return []
      const status = statusOf(b, a, canonicalJson(a) === canonicalJson(b))
      return [
        {
          id,
          status,
          x1: s.x + s.w / 2,
          y1: s.y + s.h / 2,
          x2: t.x + t.w / 2,
          y2: t.y + t.h / 2,
        },
      ]
    })
    const minX = Math.min(0, ...nodes.map((n) => n.x)) - PAD
    const minY = Math.min(0, ...nodes.map((n) => n.y)) - PAD
    const maxX = Math.max(NODE_W, ...nodes.map((n) => n.x + n.w)) + PAD
    const maxY = Math.max(NODE_H, ...nodes.map((n) => n.y + n.h)) + PAD
    return { nodes, edges, box: `${minX} ${minY} ${maxX - minX} ${maxY - minY}` }
  }, [after, before, lang])

  const count = (s: Status) => drawing.nodes.filter((n) => n.status === s).length
  return (
    <figure className="tricc-activity-diff" data-testid="activity-diff">
      <svg viewBox={drawing.box} role="img" aria-label="Diagram of the differences">
        <defs>
          <marker
            id="tricc-diff-arrow"
            viewBox="0 0 10 10"
            refX="10"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" className="tricc-activity-diff__arrow" />
          </marker>
        </defs>
        {drawing.edges.map((e) => (
          <line
            key={e.id}
            data-edge={e.id}
            data-status={e.status}
            className={`tricc-activity-diff__edge tricc-activity-diff--${e.status}${
              focus === e.id ? ' tricc-activity-diff--focus' : ''
            }`}
            x1={e.x1}
            y1={e.y1}
            x2={e.x2}
            y2={e.y2}
            markerEnd="url(#tricc-diff-arrow)"
          />
        ))}
        {drawing.nodes.map((n) => (
          <g
            key={n.id}
            data-node={n.id}
            data-status={n.status}
            className={`tricc-activity-diff__node tricc-activity-diff--${n.status}${
              n.moved ? ' tricc-activity-diff--moved' : ''
            }${focus === n.id ? ' tricc-activity-diff--focus' : ''}`}
          >
            <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={6} />
            <text x={n.x + 8} y={n.y + n.h / 2 + 4}>
              {n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label}
            </text>
          </g>
        ))}
      </svg>
      <figcaption>
        <span className="tricc-activity-diff--added">{count('added')} added</span> ·{' '}
        <span className="tricc-activity-diff--changed">{count('changed')} changed</span> ·{' '}
        <span className="tricc-activity-diff--removed">{count('removed')} removed</span>
      </figcaption>
    </figure>
  )
}
