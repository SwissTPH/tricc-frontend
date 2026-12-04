import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  NODE_TYPE_GROUPS,
  NODE_TYPE_SPECS,
  PALETTE_GROUP_LABELS,
  type PaletteGroup,
  type NodeType,
  type TriccNode,
} from '@tricc/core'

/**
 * Context-aware palette: offering a node that will immediately fail validation is a worse
 * experience than not offering it (feature/20260825-activity-editor.md §2).
 */
export function canOffer(type: NodeType, nodes: Record<string, TriccNode>, kind?: string): boolean {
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

const DRAG_THRESHOLD_PX = 4

/**
 * Palette entries are dragged onto the diagram. A click, or a keyboard press, still
 * adds the node below the lowest one.
 */
export function NodePalette({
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
