import type { Activity, TriccNode } from './types.js'

/**
 * Link-out and link-in (feature/20261204-flow-nodes-contract.md §1): a link-out jumps to the
 * link-in **of its own activity** named by its `reference`, as tricc_oo reads it
 * (`walkthrough_link_out_node`). Its own name is free. Between activities, a goto is the way.
 */

/** The link-in a link-out jumps to: its `reference`. Undefined for any other node. */
export function linkOutTarget(node: TriccNode): string | undefined {
  if (node.type !== 'link_out') return undefined
  return typeof node.reference === 'string' ? node.reference.trim() || undefined : undefined
}

/** The names of an activity's link-ins, sorted: what its link-outs can jump to. */
export function linkInNames(activity: Activity): string[] {
  const names = new Set<string>()
  for (const n of Object.values(activity.nodes))
    if (n.type === 'link_in' && n.name) names.add(n.name)
  return [...names].sort()
}

/**
 * Files written before the reference was the target paired a link-out with the link-in of the
 * same name. A link-out with no `reference` whose name is a link-in of its activity gets that
 * name as its reference. Returns the ids of the link-outs changed.
 */
export function migrateLinkReferences(activity: Activity): string[] {
  const names = new Set(linkInNames(activity))
  const changed: string[] = []
  for (const n of Object.values(activity.nodes)) {
    if (n.type !== 'link_out' || n.reference !== undefined || !n.name) continue
    if (!names.has(n.name)) continue
    n.reference = n.name
    changed.push(n.id)
  }
  return changed
}
