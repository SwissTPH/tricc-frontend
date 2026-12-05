import * as Y from 'yjs'
import type { TriccEdge, TriccNode } from '../../model/types.js'
import { updateNodeY } from '../codec.js'
import { setPlain, setScalar } from '../ytypes.js'

/** Shared Y.Doc access and helpers of the mutations. */

export function activitiesY(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>('activities')
}

export function activityY(doc: Y.Doc, activityId: string): Y.Map<unknown> {
  const a = activitiesY(doc).get(activityId)
  if (!a) throw new Error(`no such activity: ${activityId}`)
  return a
}

/** Replace the differing middle of `current` by that of `next`: common prefix and suffix stay. */
export function applyTextDiff(text: Y.Text, current: string, next: string): void {
  if (current === next) return
  let start = 0
  const max = Math.min(current.length, next.length)
  while (start < max && current[start] === next[start]) start++
  let end = 0
  while (end < max - start && current[current.length - 1 - end] === next[next.length - 1 - end])
    end++
  const removed = current.length - start - end
  if (removed > 0) text.delete(start, removed)
  const inserted = next.slice(start, next.length - end)
  if (inserted) text.insert(start, inserted)
}

export function isCallType(type: unknown): boolean {
  return type === 'goto' || type === 'block'
}

export function isCall(node: TriccNode): boolean {
  return isCallType(node.type)
}

export function removeFromOrder(arr: Y.Array<string>, id: string): void {
  const idx = arr.toArray().indexOf(id)
  if (idx >= 0) arr.delete(idx, 1)
}

export function updateNodeOnly(doc: Y.Doc, activityId: string, node: TriccNode): void {
  const nodes = activityY(doc, activityId).get('nodes') as Y.Map<Y.Map<unknown>>
  const existing = nodes.get(node.id)
  if (!existing) throw new Error(`no such node: ${node.id}`)
  updateNodeY(existing, node)
}

export function updateEdge(doc: Y.Doc, activityId: string, edge: TriccEdge): void {
  const edges = activityY(doc, activityId).get('edges') as Y.Map<Y.Map<unknown>>
  const existing = edges.get(edge.id)
  if (!existing) throw new Error(`no such edge: ${edge.id}`)
  setScalar(existing, 'source', edge.source)
  setScalar(existing, 'target', edge.target)
  setScalar(existing, 'value', edge.value)
  setPlain(existing, 'ui', edge.ui)
}
