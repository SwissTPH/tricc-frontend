/**
 * Intervention segments (feature/20261224-segments-and-dispatch.md, tricc#207 §2.1): an
 * intervention lists which activity runs in which process, in order, and tricc_oo builds the
 * segment pages. Process labels on activities are authoring hints for those rows.
 *
 * The numbering, the process of an entry and the custom processes follow the shared contract
 * decided with tricc (C2, C3, C5, C6), and the vectors of `fixtures/dispatch_vectors.json`.
 */
import { CPG_PROCESSES } from '../format/schema/project.js'
import type {
  Activity,
  CustomProcess,
  Intervention,
  Project,
  SegmentEntry,
  SegmentInput,
  TriccNode,
} from '../model/types.js'
import {
  CUSTOM_PROCESS_STEP,
  MAIN_PROCESS,
  MAX_CUSTOM_PROCESSES,
  PROCESS_ORDER,
} from './processes.js'
import { dispatchTargets, isDispatchTable } from './targets.js'

const CPG = new Set<string>(CPG_PROCESSES)

/** What the segment helpers read of a project. */
export type SegmentContext = Pick<Project, 'activities'> &
  Partial<Pick<Project, 'decisionTables' | 'processes'>>

// ---------------------------------------------------------------- custom processes (C2)

export interface CustomProcessProblem {
  /** The id as written (may be empty). */
  id: string
  /** Position in `processes`. */
  index: number
  reason: string
}

/**
 * The number of each custom process of `tricc.yaml` `processes` (contract C2, tricc_oo
 * `custom_process_numbers`): after CPG process X, X's number + 10 × k (k = 1, 2 … in declaration
 * order among the customs after X); without `after`, 0, 10, 20 … in declaration order. An entry
 * that cannot be numbered (no id, a CPG name or `main`, declared twice, `after` no CPG process,
 * more than nine after one process) is left out and reported (`E_SEGMENT_PROCESS`).
 */
export function customProcessNumbers(processes: readonly CustomProcess[] | undefined): {
  numbers: Record<string, number>
  problems: CustomProcessProblem[]
} {
  const numbers: Record<string, number> = {}
  const problems: CustomProcessProblem[] = []
  const counts = new Map<string | undefined, number>()
  const cpg = Object.keys(PROCESS_ORDER).join(', ')
  ;(processes ?? []).forEach((p, index) => {
    const id = (p.id ?? '').trim()
    const after = p.after
    const fail = (reason: string) => problems.push({ id, index, reason })
    if (!id) return fail('a custom process needs an id')
    if (id in PROCESS_ORDER || id === MAIN_PROCESS)
      return fail(
        `'${id}' is ` +
          (id === MAIN_PROCESS
            ? 'reserved (the root of the process chain)'
            : 'a CPG process already') +
          '; give the custom process another id',
      )
    if (id in numbers) return fail(`'${id}' is declared twice`)
    if (after !== undefined && !(after in PROCESS_ORDER))
      return fail(`after '${after}' is not a CPG process (${cpg})`)
    const before = counts.get(after) ?? 0
    const k = before + (after !== undefined ? 1 : 0)
    if (k > MAX_CUSTOM_PROCESSES)
      return fail(
        `more than ${MAX_CUSTOM_PROCESSES} custom processes ` +
          (after ? `after '${after}'` : 'without after'),
      )
    numbers[id] =
      after !== undefined
        ? PROCESS_ORDER[after]! + CUSTOM_PROCESS_STEP * k
        : CUSTOM_PROCESS_STEP * before
    counts.set(after, before + 1)
  })
  return { numbers, problems }
}

/** The CPG processes and the project's custom ones, by number (tricc_oo `all_process_numbers`). */
export function processNumbers(
  processes: readonly CustomProcess[] | undefined,
): Record<string, number> {
  const all = { ...PROCESS_ORDER, ...customProcessNumbers(processes).numbers }
  return Object.fromEntries(Object.entries(all).sort((a, b) => a[1] - b[1]))
}

/** The process names a segment row may take, in run order: CPG and custom, by number. */
export function processChoices(processes: readonly CustomProcess[] | undefined): string[] {
  return Object.keys(processNumbers(processes))
}

/**
 * A label equal to a CPG process or a custom process of the project (exact match): the activity
 * is meant for that process. `main` never is one.
 */
export function isProcessLabel(label: string, processes?: readonly CustomProcess[]): boolean {
  if (CPG.has(label)) return true
  if (label === MAIN_PROCESS || !processes?.length) return false
  return label in customProcessNumbers(processes).numbers
}

/**
 * The activity's process labels, in label order, then the `process:` a page not rooted by `start`
 * has from before labels (a legacy `activity_start` page), read as a label as tricc_oo
 * `activity_labels` does. The `process` of a page rooted by `start` is its page process
 * (`pageProcess`), not a label.
 */
export function processLabels(
  activity: (Pick<Activity, 'labels'> & Partial<Pick<Activity, 'process' | 'nodes'>>) | undefined,
  processes?: readonly CustomProcess[],
): string[] {
  const out = (activity?.labels ?? []).filter((l) => isProcessLabel(l, processes))
  const legacy = legacyProcess(activity, processes)
  if (legacy && !out.includes(legacy)) out.push(legacy)
  return out
}

/**
 * The `process:` of a page not rooted by `start`, when it names a process: a legacy label (see
 * `processLabels`). `main` and unknown names do not count.
 */
export function legacyProcess(
  activity: Partial<Pick<Activity, 'process' | 'nodes'>> | undefined,
  processes?: readonly CustomProcess[],
): string | undefined {
  const written = activity?.process?.trim()
  if (!written || Object.values(activity?.nodes ?? {}).some((n) => n.type === 'start'))
    return undefined
  return isProcessLabel(written, processes) ? written : undefined
}

/** The labels with every process label taken out (the X of the Labels picker). */
export function withoutProcessLabels(
  labels: readonly string[] | undefined,
  processes?: readonly CustomProcess[],
): string[] {
  return (labels ?? []).filter((l) => !isProcessLabel(l, processes))
}

/** Labels, process names first in run order, then the others as given. */
export function sortProcessLabelsFirst(
  labels: readonly string[],
  processes?: readonly CustomProcess[],
): string[] {
  const numbers = processNumbers(processes)
  const order = (l: string) => numbers[l] ?? Number.MAX_SAFE_INTEGER
  return [...labels].sort((a, b) => order(a) - order(b))
}

// ---------------------------------------------------------------- segments

/**
 * The intervention lists its segments. An empty list counts as none: it is never written
 * (contract C5), so the intervention works as before.
 */
export function usesSegments(iv: Pick<Intervention, 'segments'>): boolean {
  return (iv.segments?.length ?? 0) > 0
}

export function projectUsesSegments(project: Pick<Project, 'interventions'>): boolean {
  return project.interventions.some(usesSegments)
}

/** The page's main `start` node, if it is rooted by one. */
function startNode(activity: Activity): TriccNode | undefined {
  return Object.values(activity.nodes).find((n) => n.type === 'start')
}

/**
 * The process of a page rooted by `start` (its `process`, contract C3), when it names a process
 * (tricc_oo `page_process`): `main` and unknown names do not count.
 */
export function pageProcess(
  activity: Activity | undefined,
  processes?: readonly CustomProcess[],
): string | undefined {
  if (!activity) return undefined
  const start = startNode(activity)
  if (!start) return undefined
  const written = (activity.process ?? start.process)?.trim()
  return written && isProcessLabel(written, processes) ? written : undefined
}

/**
 * The processes an activity is meant for (tricc_oo `activity_process`): the `process` of a page
 * rooted by `start`, else its process labels.
 */
export function activityProcesses(
  activity: Activity | undefined,
  processes?: readonly CustomProcess[],
): string[] {
  const page = pageProcess(activity, processes)
  return page ? [page] : processLabels(activity, processes)
}

/** The activities a segment entry may run: its activity, or the real targets of its table. */
export function entryTargets(entry: SegmentEntry, project: SegmentContext): string[] {
  if (entry.activity) return [entry.activity]
  const table = entry.dispatch ? project.decisionTables?.[entry.dispatch] : undefined
  if (!table || !isDispatchTable(table)) return []
  return [...new Set(dispatchTargets(table).filter((t): t is string => t !== null))]
}

/**
 * The process of a segment entry (tricc_oo `entry_process`): its own, which must be a CPG or
 * custom process and not `main`; else the one process its activity is meant for, or for a
 * dispatch the one process all its real targets share (contract C6). `reason` says why there is
 * none (`E_SEGMENT_PROCESS`).
 */
export function entryProcess(
  entry: SegmentEntry,
  project: SegmentContext,
): { process: string; reason?: undefined } | { process?: undefined; reason: string } {
  const processes = project.processes
  if (entry.process) {
    if (entry.process === MAIN_PROCESS)
      return { reason: "main is the root of the process chain, never a segment's process" }
    if (!isProcessLabel(entry.process, processes))
      return {
        reason: `'${entry.process}' is neither a CPG process nor a process of tricc.yaml processes: (${processChoices(processes).join(', ')})`,
      }
    return { process: entry.process }
  }
  const found: string[] = []
  for (const target of entryTargets(entry, project))
    for (const p of activityProcesses(project.activities[target], processes))
      if (!found.includes(p)) found.push(p)
  if (found.length === 1) return { process: found[0]! }
  const what = entry.dispatch ? 'its targets share' : 'its activity has'
  return {
    reason:
      'the entry gives no process, and ' +
      (found.length > 0
        ? `${what} the process labels ${found.join(', ')}`
        : `${what} no process label`),
  }
}

/** At most this many entries of one process in an intervention (`E_SEGMENT_PROCESS_FULL`). */
export const MAX_SEGMENTS_PER_PROCESS = 9

export interface NumberedSegment {
  entry: SegmentEntry
  /** Position in `segments`. */
  index: number
  process?: string
  /** The process's number + `repeat`; absent without a process, or past the ninth repeat. */
  number?: number
  /** How many earlier entries have the same process (0 for the first). */
  repeat: number
  /** Why the entry has no process (`E_SEGMENT_PROCESS`). */
  problem?: string
}

/**
 * Number each entry (tricc_oo `number_entries`, contract C2): the process's number (CPG in
 * hundreds, custom from `processes`), + 1 for each earlier entry of the same process in list order
 * (registration 300, 301, 302). The same numbers as tricc_oo gives the built segment pages. An
 * entry past the ninth of its process gets no number (`E_SEGMENT_PROCESS_FULL`).
 */
export function numberSegments(
  entries: readonly SegmentEntry[],
  project: SegmentContext,
): NumberedSegment[] {
  const numbers = processNumbers(project.processes)
  const seen = new Map<string, number>()
  return entries.map((entry, index) => {
    const found = entryProcess(entry, project)
    if (found.process === undefined) return { entry, index, repeat: 0, problem: found.reason }
    const process = found.process
    const repeat = seen.get(process) ?? 0
    seen.set(process, repeat + 1)
    const number =
      repeat < MAX_SEGMENTS_PER_PROCESS && numbers[process] !== undefined
        ? numbers[process] + repeat
        : undefined
    return { entry, index, process, ...(number !== undefined ? { number } : {}), repeat }
  })
}

/** The entries in run order: by process number, list order kept within a process. */
export function segmentsInRunOrder(
  entries: readonly SegmentEntry[],
  project: SegmentContext,
): NumberedSegment[] {
  return numberSegments(entries, project).sort(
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
  project: SegmentContext,
): SegmentEntry[] {
  const numbers = processNumbers(project.processes)
  const numbered = numberSegments([...entries, entry], project)
  const own = numbered[numbered.length - 1]!
  const base = own.process !== undefined ? numbers[own.process] : undefined
  if (base === undefined) return [...entries, entry]
  let at = 0
  numbered.slice(0, -1).forEach((s, i) => {
    const b = s.process !== undefined ? numbers[s.process] : undefined
    if (b !== undefined && b <= base) at = i + 1
  })
  return [...entries.slice(0, at), entry, ...entries.slice(at)]
}

/**
 * The segments after the inputs of table `tableId` went from `before` to `after` names
 * (fix/20261229-dispatch-input-rename.md). In each dispatch entry that calls the table, whose
 * `inputs` are keyed by input name (C11):
 * - the binding of an input renamed `from → to` (`renamed[from] = to`, `to` in `after`) moves to
 *   `to`, in its place, unless `to` is bound already (then it stays, flagged `E_CALL_ARG_UNKNOWN`);
 * - the binding of an input `before` had and `after` has not goes;
 * - any other key is kept, an already stale one too, so validation still shows it.
 *
 * `inputs` is left out once empty. Undefined when no entry changes.
 */
export function followTableInputs(
  entries: readonly SegmentEntry[],
  tableId: string,
  before: readonly string[],
  after: readonly string[],
  renamed: Readonly<Record<string, string>> = {},
): SegmentEntry[] | undefined {
  const kept = new Set(after)
  let changed = false
  const next = entries.map((entry) => {
    if (entry.dispatch !== tableId || !entry.inputs) return entry
    const inputs = entry.inputs
    const out: Record<string, SegmentInput> = {}
    let touched = false
    for (const [key, value] of Object.entries(inputs)) {
      const to = Object.prototype.hasOwnProperty.call(renamed, key) ? renamed[key] : undefined
      if (
        to !== undefined &&
        to !== key &&
        before.includes(key) &&
        kept.has(to) &&
        !Object.prototype.hasOwnProperty.call(inputs, to)
      ) {
        out[to] = value
        touched = true
      } else if (before.includes(key) && !kept.has(key) && to === undefined) {
        touched = true
      } else out[key] = value
    }
    if (!touched) return entry
    changed = true
    const copy: SegmentEntry = { ...entry }
    if (Object.keys(out).length > 0) copy.inputs = out
    else delete copy.inputs
    return copy
  })
  return changed ? next : undefined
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

/** The segment entries that run `activityId`: named by the entry, or a target of its table. */
export function segmentUses(
  project: SegmentContext & Pick<Project, 'interventions'>,
  activityId: string,
): SegmentUse[] {
  const out: SegmentUse[] = []
  for (const iv of project.interventions) {
    for (const s of numberSegments(iv.segments ?? [], project)) {
      const base = {
        interventionId: iv.id,
        ...(s.process ? { process: s.process } : {}),
        ...(s.number !== undefined ? { number: s.number } : {}),
      }
      if (s.entry.activity === activityId) out.push({ ...base, via: 'activity' })
      else if (s.entry.dispatch && entryTargets(s.entry, project).includes(activityId))
        out.push({ ...base, via: 'dispatch', table: s.entry.dispatch })
    }
  }
  return out
}

/** The drawn segment pages (rooted by `start`) an intervention lists, in list order. */
export function listedDrawnPages(iv: Intervention, project: SegmentContext): string[] {
  return iv.activities
    .map((r) => r.ref)
    .filter((ref, i, all) => all.indexOf(ref) === i)
    .filter((ref) => {
      const a = project.activities[ref]
      return a !== undefined && startNode(a) !== undefined
    })
}

/**
 * Give a legacy intervention `segments:` (contract C5): every drawn page it lists becomes a row
 * (its process from its `process`, in run order) and leaves the activity list, then `extra` rows
 * are added in run order. The pages themselves do not change (C3). An intervention that already
 * has segments only gets `extra`. The caller applies the result in one command (one undo step).
 */
export function withSegmentsOn(
  iv: Intervention,
  project: SegmentContext,
  extra: readonly SegmentEntry[] = [],
): Intervention {
  let segments: SegmentEntry[] = [...(iv.segments ?? [])]
  let activities = iv.activities
  if (!usesSegments(iv)) {
    const drawn = listedDrawnPages(iv, project)
    const rows = drawn.map((ref): SegmentEntry => {
      const a = project.activities[ref]!
      const process = (a.process ?? startNode(a)?.process)?.trim()
      return process ? { process, activity: ref } : { activity: ref }
    })
    segments = segmentsInRunOrder(rows, project).map((s) => s.entry)
    activities = iv.activities.filter((r) => !drawn.includes(r.ref))
  }
  for (const entry of extra) segments = insertSegment(segments, entry, project)
  return { ...iv, activities, segments }
}

/**
 * What clearing the process of a drawn segment page (rooted by `start`) changes (feature/20261224-
 * segments-and-dispatch.md §3, contract C5): the page becomes an ordinary activity (root
 * `activity_start`, no `process`), and each intervention that lists it gets `segments:`, every
 * drawn page it lists turned into a row at once, this one with its former process. Undefined for
 * a page not rooted by `start`. The caller applies the result in one command.
 */
export function ordinaryActivityPlan(
  project: SegmentContext & Pick<Project, 'interventions'>,
  activityId: string,
): { root: TriccNode; interventions: Intervention[] } | undefined {
  const activity = project.activities[activityId]
  if (!activity) return undefined
  const start = activity.nodeOrder
    .map((id) => activity.nodes[id])
    .find((n): n is TriccNode => n?.type === 'start')
  if (!start) return undefined
  const root: TriccNode = { ...start, type: 'activity_start' }
  delete root.process
  delete root.form_id
  const interventions = project.interventions
    .filter((iv) => iv.activities.some((r) => r.ref === activityId))
    .map((iv) => {
      if (!usesSegments(iv)) return withSegmentsOn(iv, project)
      // Already on: only this page moves from the list to a row.
      const process = (activity.process ?? start.process)?.trim()
      return withSegmentsOn(
        { ...iv, activities: iv.activities.filter((r) => r.ref !== activityId) },
        project,
        [process ? { process, activity: activityId } : { activity: activityId }],
      )
    })
  return { root, interventions }
}

/**
 * `E_SEGMENT_MIXED` (contract C4, tricc_oo `check_mixed`): the pages rooted by `start` that an
 * intervention with `segments:` lists and that no entry runs. A listed `start` page an entry runs
 * is fine: tricc_oo reads it as `activity_start`.
 */
export function mixedDrawnPages(iv: Intervention, project: SegmentContext): string[] {
  if (!usesSegments(iv)) return []
  const run = new Set((iv.segments ?? []).flatMap((e) => entryTargets(e, project)))
  return listedDrawnPages(iv, project).filter((ref) => !run.has(ref))
}
