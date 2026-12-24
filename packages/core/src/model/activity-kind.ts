import type { Activity, Project, TriccNode } from './types.js'
import { processLabels } from '../segments/segments.js'

/**
 * Activities come in two kinds, and the difference is structural rather than a flag.
 *
 * A **process activity** is rooted by `start` carrying a `process`. It is the entry point
 * for a cpg-common-process segment, and in practice it wraps calls to normal activities.
 *
 * A **normal activity** is rooted by `activity_start`. It is reusable: it can be called
 * from a process activity, and `goto`-called from inside another activity, without those
 * uses interfering.
 *
 * The wrapper exists precisely so those two roles stay separate. The same activity object
 * cannot be both a process entry and a nested instance — which is why assigning a process
 * directly to a normal activity would break the moment anything else called it.
 */
export type ActivityKind = 'process' | 'activity' | 'block'

/**
 * The page's entry node. A main `start` anywhere on the page wins, so a process page that
 * also holds an activity start is still a process.
 */
export function rootNode(activity: Activity): TriccNode | undefined {
  const ordered = [
    ...activity.nodeOrder.map((id) => activity.nodes[id]),
    ...Object.values(activity.nodes),
  ].filter((n): n is TriccNode => n !== undefined)
  return (
    ordered.find((n) => n.type === 'start') ??
    ordered.find((n) => n.type === 'block_start') ??
    ordered.find((n) => n.type === 'activity_start')
  )
}

/**
 * A **building block** is rooted by `block_start`: a reusable piece used with
 * different settings, each use an independent copy (feature/20261028-snippets-tab-and-params.md).
 */
export function activityKind(activity: Activity): ActivityKind {
  const type = rootNode(activity)?.type
  return type === 'start' ? 'process' : type === 'block_start' ? 'block' : 'activity'
}

export function isBlock(activity: Activity): boolean {
  return activityKind(activity) === 'block'
}

/** Nodes that call another page: Go to activity (`goto`) and Use block (`block`), with a target. */
export function callsOf(activity: Activity): TriccNode[] {
  return activity.nodeOrder
    .map((id) => activity.nodes[id])
    .filter((n): n is TriccNode =>
      Boolean(n && n.link && (n.type === 'goto' || n.type === 'block')),
    )
}

export function isProcessActivity(activity: Activity): boolean {
  return activityKind(activity) === 'process'
}

/**
 * The process a drawn segment page (rooted by `start`) is the entry point for: its one process
 * label, "or its old `process`" (tricc#207 §2.1). An old process that is not a CPG name (`main`)
 * was read as the page's only label, so with no process label a sole label is the process.
 * Otherwise undefined (`E_SEGMENT_PROCESS`). A root-level value is only read from older documents.
 */
export function processOf(activity: Activity): string | undefined {
  const root = rootNode(activity)
  if (root?.type !== 'start') return undefined
  const labels = processLabels(activity)
  if (labels.length === 1) return labels[0]
  if (labels.length > 1) return undefined
  if (activity.labels?.length === 1) return activity.labels[0]
  return root.process
}

/**
 * The start node is the activity: its label, name, process, and relevance are the
 * activity's title, name, labels (the process is a label), and applicability. Move them there, keeping a value the
 * activity already has, so the root carries nothing of its own. Returns the keys dropped
 * because the activity already had a different value.
 */
export function liftRootAttributes(activity: Activity): string[] {
  const root = rootNode(activity)
  if (!root) return []
  const dropped: string[] = []
  if (root.label) {
    const label = Object.fromEntries(
      Object.entries(root.label).filter(([, text]) => text.trim() !== ''),
    )
    if (Object.keys(label).length > 0) {
      if (!activity.title) activity.title = label
      else if (JSON.stringify(activity.title) !== JSON.stringify(label)) dropped.push('label')
    }
    delete root.label
  }
  if (root.name !== undefined) {
    if (activity.name === undefined) activity.name = root.name
    else if (activity.name !== root.name) dropped.push('name')
    delete root.name
  }
  // An older root `process` is a label of the activity, first (tricc#207 §2.1).
  if (root.process !== undefined) {
    const process = root.process.trim()
    const labels = activity.labels ?? []
    if (process && !labels.includes(process)) activity.labels = [process, ...labels]
    delete root.process
  }
  if (root.relevance?.expression || root.relevance?.intent) {
    if (!activity.applicability) activity.applicability = { ...root.relevance }
    else if (JSON.stringify(activity.applicability) !== JSON.stringify(root.relevance))
      dropped.push('relevance')
  }
  delete root.relevance
  return dropped
}

/** The activities a process activity calls, in flow order where that can be determined. */
export function calledActivities(activity: Activity): string[] {
  const out: string[] = []
  for (const id of activity.nodeOrder) {
    const node = activity.nodes[id]
    if ((node?.type === 'goto' || node?.type === 'block') && node.link) out.push(node.link)
  }
  return out
}

/**
 * The activities no intervention reaches, sorted by id. An activity counts as used when an
 * intervention lists it or runs it as a segment, or another activity calls it (a segment's call, a `goto` or a block
 * node). Building blocks are never listed, so they are left out: an unused one is reported
 * as such by validation.
 */
export function unassignedActivities(project: Project): string[] {
  const used = new Set<string>()
  for (const iv of project.interventions) {
    for (const ref of iv.activities) used.add(ref.ref)
    for (const entry of iv.segments ?? []) {
      if (entry.activity) used.add(entry.activity)
      // A dispatch's targets: the cells of its table's `activity` column.
      const table = entry.dispatch ? project.decisionTables?.[entry.dispatch] : undefined
      const column = table ? table.outputs.findIndex((c) => c.type === 'activity') : -1
      if (table && column >= 0)
        for (const rule of table.rules) used.add((rule[table.inputs.length + column] ?? '').trim())
    }
  }
  for (const activity of Object.values(project.activities))
    for (const id of calledActivities(activity)) used.add(id)
  return Object.keys(project.activities)
    .filter((id) => !used.has(id) && activityKind(project.activities[id]!) !== 'block')
    .sort()
}
