/**
 * Intervention segments (feature/20261224-segments-and-dispatch.md, tricc#207 §2.1): an
 * intervention lists which activity runs in which CPG process, in order, and tricc_oo builds the
 * segment pages. Process labels on activities are authoring hints for those rows.
 */
import { CPG_PROCESSES } from '../format/schema/project.js'
import type { Activity, Intervention, Project, SegmentEntry, TriccNode } from '../model/types.js'
import { PROCESS_ORDER } from './pending-lang.js'

const CPG = new Set<string>(CPG_PROCESSES)

/** A label equal to a CPG process name (exact match): the activity is meant for that process. */
export function isProcessLabel(label: string): boolean {
  return CPG.has(label)
}

/** The activity's process labels, in label order. */
export function processLabels(activity: Pick<Activity, 'labels'> | undefined): string[] {
  return (activity?.labels ?? []).filter(isProcessLabel)
}

/** The labels with every process label taken out (the X of the Labels picker). */
export function withoutProcessLabels(labels: readonly string[] | undefined): string[] {
  return (labels ?? []).filter((l) => !isProcessLabel(l))
}

/** Labels, CPG process names first in CPG order, then the others as given. */
export function sortProcessLabelsFirst(labels: readonly string[]): string[] {
  const order = (l: string) => PROCESS_ORDER[l] ?? Number.MAX_SAFE_INTEGER
  return [...labels].sort((a, b) => order(a) - order(b))
}

/** The intervention lists its segments (`segments:` present, even empty). */
export function usesSegments(iv: Pick<Intervention, 'segments'>): boolean {
  return iv.segments !== undefined
}

export function projectUsesSegments(project: Pick<Project, 'interventions'>): boolean {
  return project.interventions.some(usesSegments)
}

/**
 * The process of a segment entry: its own, else the one process label of its activity. Undefined
 * when neither gives exactly one (`E_SEGMENT_PROCESS`).
 */
export function entryProcess(
  entry: SegmentEntry,
  activities: Record<string, Activity>,
): string | undefined {
  if (entry.process) return entry.process
  const labels = entry.activity ? processLabels(activities[entry.activity]) : []
  return labels.length === 1 ? labels[0] : undefined
}

/**
 * The number of a process, as tricc_oo `process_order`: a CPG process's tens; any other process
 * the next free ten after the highest, in the order first met (cached in `assigned`).
 */
export function processOrder(process: string, assigned: Map<string, number>): number {
  const known = PROCESS_ORDER[process]
  if (known !== undefined) return known
  const cached = assigned.get(process)
  if (cached !== undefined) return cached
  const taken = new Set([...Object.values(PROCESS_ORDER), ...assigned.values()])
  let next = Math.max(...Object.values(PROCESS_ORDER)) + 10
  while (taken.has(next)) next += 10
  assigned.set(process, next)
  return next
}

/** At most this many entries of one process in an intervention (`E_SEGMENT_PROCESS_FULL`). */
export const MAX_SEGMENTS_PER_PROCESS = 9

export interface NumberedSegment {
  entry: SegmentEntry
  /** Position in `segments`. */
  index: number
  process?: string
  /** The process's tens + `repeat`; absent without a process. */
  number?: number
  /** How many earlier entries have the same process (0 for the first). */
  repeat: number
}

/**
 * Number each entry: the process's tens, + 1 for each earlier entry of the same process in list
 * order (registration 30, 31, 32). The same numbers as tricc_oo gives the built segment pages.
 */
export function numberSegments(
  entries: readonly SegmentEntry[],
  activities: Record<string, Activity>,
): NumberedSegment[] {
  const assigned = new Map<string, number>()
  const seen = new Map<string, number>()
  return entries.map((entry, index) => {
    const process = entryProcess(entry, activities)
    if (!process) return { entry, index, repeat: 0 }
    const repeat = seen.get(process) ?? 0
    seen.set(process, repeat + 1)
    return { entry, index, process, number: processOrder(process, assigned) + repeat, repeat }
  })
}

/** The entries in run order: by process number, list order kept within a process. */
export function segmentsInRunOrder(
  entries: readonly SegmentEntry[],
  activities: Record<string, Activity>,
): NumberedSegment[] {
  return numberSegments(entries, activities).sort(
    (a, b) =>
      (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) ||
      a.index - b.index,
  )
}

/**
 * `entries` with `entry` added after the last entry whose process comes before it or is the same,
 * so the list stays in run order. An entry without a process goes last.
 */
export function insertSegment(
  entries: readonly SegmentEntry[],
  entry: SegmentEntry,
  activities: Record<string, Activity>,
): SegmentEntry[] {
  const numbered = numberSegments([...entries, entry], activities)
  const own = numbered[numbered.length - 1]!
  if (own.number === undefined) return [...entries, entry]
  const base = own.number - own.repeat
  let at = 0
  numbered.slice(0, -1).forEach((s, i) => {
    if (s.number !== undefined && s.number - s.repeat <= base) at = i + 1
  })
  return [...entries.slice(0, at), entry, ...entries.slice(at)]
}

/** Where an activity runs as a segment: one line per intervention entry that names it. */
export interface SegmentUse {
  interventionId: string
  process?: string
  number?: number
  /** `activity`: the entry names it; `dispatch`: a row of the entry's table targets it. */
  via: 'activity' | 'dispatch'
  table?: string
}

/**
 * The segment entries that run `activityId`: named by the entry, or a target of the entry's
 * dispatch table (`targetsOf` gives a table's targets).
 */
export function segmentUses(
  project: Pick<Project, 'interventions' | 'activities'>,
  activityId: string,
  targetsOf: (tableId: string) => readonly (string | null)[] = () => [],
): SegmentUse[] {
  const out: SegmentUse[] = []
  for (const iv of project.interventions) {
    for (const s of numberSegments(iv.segments ?? [], project.activities)) {
      const base = {
        interventionId: iv.id,
        ...(s.process ? { process: s.process } : {}),
        ...(s.number !== undefined ? { number: s.number } : {}),
      }
      if (s.entry.activity === activityId) out.push({ ...base, via: 'activity' })
      else if (s.entry.dispatch && targetsOf(s.entry.dispatch).includes(activityId))
        out.push({ ...base, via: 'dispatch', table: s.entry.dispatch })
    }
  }
  return out
}

/**
 * In a project whose interventions use `segments:`, a page rooted by `start` is read as an
 * ordinary activity (`activity_start`), unless an intervention lists it in its activity list: there
 * it is still a drawn segment (and `E_SEGMENT_MIXED` when that intervention also has `segments:`).
 * Returns the activities whose root changed.
 */
export function readStartRootsAsActivityStart(project: Project): string[] {
  if (!projectUsesSegments(project)) return []
  const listed = new Set(project.interventions.flatMap((iv) => iv.activities.map((r) => r.ref)))
  const changed: string[] = []
  for (const [id, activity] of Object.entries(project.activities)) {
    if (listed.has(id)) continue
    const starts = Object.values(activity.nodes).filter((n) => n.type === 'start')
    if (starts.length === 0) continue
    for (const node of starts) {
      node.type = 'activity_start'
      delete node.process
      delete node.form_id
    }
    changed.push(id)
  }
  return changed
}

/**
 * What setting `labels` on an activity changes besides its labels (feature/20261224-segments-and-
 * dispatch.md §3, Activity properties): a drawn segment page (rooted by `start`) left with no
 * process becomes an ordinary activity. Its root becomes `activity_start`, and each intervention
 * that listed it gets a segment row instead, with the page's former process. Undefined when the
 * change is only a label change. The caller applies the result in one command.
 */
export function ordinaryActivityPlan(
  project: Pick<Project, 'interventions' | 'activities'>,
  activityId: string,
  labels: readonly string[],
): { root: TriccNode; interventions: Intervention[] } | undefined {
  const activity = project.activities[activityId]
  if (!activity) return undefined
  const starts = activity.nodeOrder
    .map((id) => activity.nodes[id])
    .filter((n): n is TriccNode => n?.type === 'start')
  const start = starts[0]
  if (!start) return undefined
  const before = drawnProcess(activity, start)
  if (!before) return undefined
  // The former process is gone and no process label is left (a sole other label is not one).
  if (labels.includes(before) || processLabels({ labels: [...labels] }).length > 0) return undefined
  const root: TriccNode = { ...start, type: 'activity_start' }
  delete root.process
  delete root.form_id
  const interventions = project.interventions
    .filter((iv) => iv.activities.some((r) => r.ref === activityId))
    .map((iv) => ({
      ...iv,
      activities: iv.activities.filter((r) => r.ref !== activityId),
      segments: insertSegment(
        iv.segments ?? [],
        { process: before, activity: activityId },
        project.activities,
      ),
    }))
  return { root, interventions }
}

/** As `processOf` for a page rooted by `start`, without importing the page helpers. */
function drawnProcess(activity: Activity, start: TriccNode): string | undefined {
  const labels = processLabels(activity)
  if (labels.length === 1) return labels[0]
  if (labels.length > 1) return undefined
  if (activity.labels?.length === 1) return activity.labels[0]
  return start.process
}
