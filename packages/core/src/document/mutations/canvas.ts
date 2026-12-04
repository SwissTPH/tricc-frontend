import * as Y from 'yjs'
import type { ActivityUi, CanvasComment, CanvasGroup, NodeUi } from '../../model/types.js'
import { setPlain, setScalar } from '../ytypes.js'
import { activityY } from './context.js'

/** Canvas comments and groups. */

export function setComment(doc: Y.Doc, activityId: string, comment: CanvasComment): void {
  const a = activityY(doc, activityId)
  const ui = (a.get('ui') as ActivityUi | undefined) ?? {}
  const comments = [...(ui.comments ?? [])]
  const at = comments.findIndex((c) => c.id === comment.id)
  if (at >= 0) comments[at] = { ...comment }
  else comments.push({ ...comment })
  setPlain(a, 'ui', { ...ui, comments })
}

export function setGroup(doc: Y.Doc, activityId: string, group: CanvasGroup): void {
  const a = activityY(doc, activityId)
  const groups = [...((a.get('groups') as CanvasGroup[] | undefined) ?? [])]
  const at = groups.findIndex((g) => g.id === group.id)
  if (at >= 0) groups[at] = { ...group }
  else groups.push({ ...group })
  setPlain(a, 'groups', groups)
}

export function removeGroup(doc: Y.Doc, activityId: string, groupId: string): void {
  const a = activityY(doc, activityId)
  const all = (a.get('groups') as CanvasGroup[] | undefined) ?? []
  const group = all.find((g) => g.id === groupId)
  if (!group) return
  const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
  for (const n of nodes.values()) {
    if (n.get('group') !== groupId) continue
    const ui = (n.get('ui') as NodeUi | undefined) ?? { x: 0, y: 0 }
    n.set('ui', { ...ui, x: ui.x + group.x, y: ui.y + group.y })
    setScalar(n, 'group', group.parent)
  }
  const groups = all
    .filter((g) => g.id !== groupId)
    .map((g) => {
      if (g.parent !== groupId) return g
      const next: CanvasGroup = { ...g, x: g.x + group.x, y: g.y + group.y }
      if (group.parent) next.parent = group.parent
      else delete next.parent
      return next
    })
  setPlain(a, 'groups', groups.length ? groups : undefined)
}

export function setNodeGroup(
  doc: Y.Doc,
  activityId: string,
  nodeId: string,
  group: string | undefined,
  x: number,
  y: number,
): void {
  const nodes = activityY(doc, activityId).get('nodes') as Y.Map<Y.Map<unknown>>
  const n = nodes.get(nodeId)
  if (!n) throw new Error(`no such node: ${nodeId}`)
  n.set('ui', { ...((n.get('ui') as NodeUi | undefined) ?? { x: 0, y: 0 }), x, y })
  setScalar(n, 'group', group)
}

export function removeComment(doc: Y.Doc, activityId: string, commentId: string): void {
  const a = activityY(doc, activityId)
  const ui = (a.get('ui') as ActivityUi | undefined) ?? {}
  const comments = (ui.comments ?? []).filter((c) => c.id !== commentId)
  const next: ActivityUi = { ...ui, comments }
  if (comments.length === 0) delete next.comments
  setPlain(a, 'ui', Object.keys(next).length ? next : undefined)
}
