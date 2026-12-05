import * as Y from 'yjs'
import type { ActivityUi, TriccEdge, TriccNode } from '../../model/types.js'
import { edgeToY, nodeToY, updateNodeY } from '../codec.js'
import { setPlain } from '../ytypes.js'
import { activityY, isCall, isCallType, removeFromOrder } from './context.js'
import { paramView, syncParams, type BeforeView } from './params.js'

/** Nodes and edges. */

export function addNode(doc: Y.Doc, activityId: string, node: TriccNode): void {
  const a = activityY(doc, activityId)
  const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
  if (nodes.has(node.id)) throw new Error(`node already exists: ${node.id}`)
  nodes.set(node.id, nodeToY(node))
  ;(a.get('nodeOrder') as Y.Array<string>).push([node.id])
  if (isCall(node)) syncParams(doc)
}

export function updateNode(
  doc: Y.Doc,
  activityId: string,
  node: TriccNode,
  beforeView: BeforeView = () => paramView(doc),
): void {
  const nodes = activityY(doc, activityId).get('nodes') as Y.Map<Y.Map<unknown>>
  const existing = nodes.get(node.id)
  if (!existing) throw new Error(`no such node: ${node.id}`)
  const wasCall = isCallType(existing.get('type'))
  const before = wasCall || isCall(node) ? beforeView() : undefined
  updateNodeY(existing, node)
  // What a call sets, or where it goes, changes the parameters of the page holding it.
  if (before) syncParams(doc, before)
}

export function moveNode(
  doc: Y.Doc,
  activityId: string,
  nodeId: string,
  x: number,
  y: number,
): void {
  const nodes = activityY(doc, activityId).get('nodes') as Y.Map<Y.Map<unknown>>
  const n = nodes.get(nodeId)
  if (!n) throw new Error(`no such node: ${nodeId}`)
  const ui = (n.get('ui') as { x: number; y: number } | undefined) ?? { x: 0, y: 0 }
  n.set('ui', { ...ui, x, y })
}

export function removeNode(
  doc: Y.Doc,
  activityId: string,
  nodeId: string,
  beforeView: BeforeView = () => paramView(doc),
): void {
  const a = activityY(doc, activityId)
  const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
  const before = isCallType(nodes.get(nodeId)?.get('type')) ? beforeView() : undefined
  nodes.delete(nodeId)
  removeFromOrder(a.get('nodeOrder') as Y.Array<string>, nodeId)
  if (before) syncParams(doc, before)

  // Edges referencing a deleted node cannot survive — a dangling endpoint is not a
  // state the format permits, so removal is atomic with the node.
  const edges = a.get('edges') as Y.Map<Y.Map<unknown>>
  const order = a.get('edgeOrder') as Y.Array<string>
  for (const [id, e] of [...edges.entries()]) {
    if (e.get('source') === nodeId || e.get('target') === nodeId) {
      edges.delete(id)
      removeFromOrder(order, id)
    }
  }

  // A comment about the node stays on the diagram; it is just no longer about anything.
  const ui = a.get('ui') as ActivityUi | undefined
  if (ui?.comments?.some((c) => c.node === nodeId)) {
    setPlain(a, 'ui', {
      ...ui,
      comments: ui.comments.map((c) => {
        if (c.node !== nodeId) return c
        const { node: _node, ...rest } = c
        return rest
      }),
    })
  }
}

export function addEdge(doc: Y.Doc, activityId: string, edge: TriccEdge): void {
  const a = activityY(doc, activityId)
  const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
  if (!nodes.has(edge.source)) throw new Error(`edge source does not exist: ${edge.source}`)
  if (!nodes.has(edge.target)) throw new Error(`edge target does not exist: ${edge.target}`)
  const edges = a.get('edges') as Y.Map<Y.Map<unknown>>
  if (edges.has(edge.id)) throw new Error(`edge already exists: ${edge.id}`)
  edges.set(edge.id, edgeToY(edge))
  ;(a.get('edgeOrder') as Y.Array<string>).push([edge.id])
}

export function removeEdge(doc: Y.Doc, activityId: string, edgeId: string): void {
  const a = activityY(doc, activityId)
  ;(a.get('edges') as Y.Map<Y.Map<unknown>>).delete(edgeId)
  removeFromOrder(a.get('edgeOrder') as Y.Array<string>, edgeId)
}

export { updateNodeOnly, updateEdge } from './context.js'
