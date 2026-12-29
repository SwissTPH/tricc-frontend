import type { DecisionTable, Intervention, Project, SegmentEntry } from '../model/types.js'
import {
  MAX_SEGMENTS_PER_PROCESS,
  customProcessNumbers,
  mixedDrawnPages,
  numberSegments,
  processNumbers,
  usesSegments,
} from '../segments/segments.js'
import { langMessage } from '../lang/messages.js'
import { issue, type Issue, type IssueLocation } from './types.js'
import { bindDispatchInputs, isDispatchTable } from '../segments/dispatch.js'

/**
 * The rules of an intervention's `segments` and of `tricc.yaml` `processes` (tricc#207 §2.1, §5,
 * contract C2–C7), with the library's codes: `E_SEGMENT_ENTRY`, `E_SEGMENT_PROCESS`,
 * `E_SEGMENT_PROCESS_FULL`, `E_SEGMENT_MIXED`, `E_DISPATCH_TABLE_UNKNOWN`, `E_CALL_ARG_UNKNOWN`,
 * `E_DISPATCH_INPUT_UNBOUND`. A segment naming no activity of the project is
 * `intervention.dangling-activity`, as in the activity list.
 */
export function validateSegments(project: Project): Issue[] {
  const out: Issue[] = []
  for (const p of customProcessNumbers(project.processes).problems)
    out.push(
      issue(
        'E_SEGMENT_PROCESS',
        'error',
        langMessage('E_SEGMENT_PROCESS', {
          where: p.id ? `tricc.yaml processes '${p.id}'` : 'tricc.yaml processes',
          reason: p.reason,
        }),
        { field: 'processes', row: p.index },
      ),
    )
  for (const iv of project.interventions)
    if (usesSegments(iv)) out.push(...ofIntervention(project, iv))
  return out
}

/**
 * The `E_SEGMENT_ENTRY` issue of a segment entry that runs nothing, neither an activity nor a
 * dispatch table (tricc_oo stops the export at it); undefined for an entry that names either. The
 * validation list and the entry's row in the Segments table show the same message.
 */
export function incompleteSegmentIssue(
  interventionId: string,
  entry: SegmentEntry,
  index: number,
): Issue | undefined {
  if (entry.activity || entry.dispatch) return undefined
  return issue(
    'E_SEGMENT_ENTRY',
    'error',
    langMessage('E_SEGMENT_ENTRY', {
      where: segmentWhere(interventionId, index),
      reason: 'it names no activity and no dispatch',
    }),
    { interventionId, field: 'segments', row: index },
  )
}

function ofIntervention(project: Project, iv: Intervention): Issue[] {
  const out: Issue[] = []
  const numbered = numberSegments(iv.segments ?? [], project)
  const counts = new Map<string, number>()
  for (const s of numbered) {
    const { entry, index } = s
    const loc = { interventionId: iv.id, field: 'segments', row: index }
    const where = segmentWhere(iv.id, index)
    const entryIssue = (reason: string) =>
      out.push(
        issue('E_SEGMENT_ENTRY', 'error', langMessage('E_SEGMENT_ENTRY', { where, reason }), loc),
      )
    if (entry.activity && entry.dispatch) entryIssue('it names both an activity and a dispatch')
    const incomplete = incompleteSegmentIssue(iv.id, entry, index)
    if (incomplete) out.push(incomplete)
    if (entry.activity && entry.inputs) entryIssue('inputs are for a dispatch, not an activity')
    const extra = Object.keys(entry.unknown ?? {})
    if (extra.length > 0) entryIssue(`segment entry field(s) ${extra.join(', ')} are not read`)
    if (entry.dispatch) out.push(...dispatchEntryIssues(project, entry, where, loc))
    if (entry.activity && !project.activities[entry.activity]) {
      out.push(
        issue(
          'intervention.dangling-activity',
          'error',
          `"${entry.activity}" is a segment of this intervention but is not an activity in this project.`,
          { ...loc, activityId: entry.activity },
        ),
      )
    }
    if (s.problem !== undefined) {
      out.push(
        issue(
          'E_SEGMENT_PROCESS',
          'error',
          langMessage('E_SEGMENT_PROCESS', { where, reason: s.problem }),
          loc,
        ),
      )
    } else if (s.process) counts.set(s.process, (counts.get(s.process) ?? 0) + 1)
  }
  const numbers = processNumbers(project.processes)
  for (const [process, count] of counts) {
    if (count <= MAX_SEGMENTS_PER_PROCESS) continue
    const first = numbers[process]!
    out.push(
      issue(
        'E_SEGMENT_PROCESS_FULL',
        'error',
        langMessage('E_SEGMENT_PROCESS_FULL', {
          intervention: iv.id,
          process,
          first,
          last: first + MAX_SEGMENTS_PER_PROCESS - 1,
        }),
        { interventionId: iv.id, field: 'segments' },
      ),
    )
  }
  // A listed `start` page that an entry runs is read as activity_start (contract C4).
  for (const ref of mixedDrawnPages(iv, project)) {
    out.push(
      issue(
        'E_SEGMENT_MIXED',
        'error',
        langMessage('E_SEGMENT_MIXED', { intervention: iv.id, activity: ref }),
        { interventionId: iv.id, activityId: ref, field: 'segments' },
      ),
    )
  }
  return out
}

/**
 * A dispatch entry: its table is a dispatch table of the project (`E_DISPATCH_TABLE_UNKNOWN`),
 * each binding names an input of it exactly (`E_CALL_ARG_UNKNOWN`, C11), and an unbound input has
 * a concept to read (`E_DISPATCH_INPUT_UNBOUND`, C7).
 */
function dispatchEntryIssues(
  project: Project,
  entry: SegmentEntry,
  where: string,
  loc: IssueLocation,
): Issue[] {
  const tableId = entry.dispatch!
  const table = project.decisionTables?.[tableId]
  if (!table || !isDispatchTable(table)) {
    const known =
      Object.values(project.decisionTables ?? {})
        .filter(isDispatchTable)
        .map((t) => t.id)
        .sort()
        .join(', ') || 'none'
    return [
      issue(
        'E_DISPATCH_TABLE_UNKNOWN',
        'error',
        langMessage('E_DISPATCH_TABLE_UNKNOWN', { where, table: tableId, known }),
        { ...loc, tableId },
      ),
    ]
  }
  // Each wrong name, then the first unbound input (as tricc_oo stops at it).
  const out = staleBindingIssues(table, entry, where, loc)
  const names = new Set(table.inputs.map((c) => c.name))
  const known = Object.fromEntries(
    Object.entries(entry.inputs ?? {}).filter(([name]) => names.has(name)),
  )
  const r = bindDispatchInputs(table, known, where)
  if (!('bound' in r))
    out.push(issue(r.code, 'error', r.message, { ...loc, tableId, field: `inputs.${r.input}` }))
  return out
}

/**
 * The `E_CALL_ARG_UNKNOWN` issues of a dispatch segment entry: one per binding to a name its table
 * does not declare as an input (C11), e.g. left by an older editor after the column was renamed
 * (fix/20261229-dispatch-input-rename.md). None when the entry is no dispatch or its table is not a
 * dispatch table of the project (that is `E_DISPATCH_TABLE_UNKNOWN`). The validation list and the
 * entry's row in the Segments table show the same messages.
 */
export function unknownBindingIssues(
  project: Pick<Project, 'decisionTables'>,
  interventionId: string,
  entry: SegmentEntry,
  index: number,
): Issue[] {
  const table = entry.dispatch ? project.decisionTables?.[entry.dispatch] : undefined
  if (!table || !isDispatchTable(table)) return []
  return staleBindingIssues(table, entry, segmentWhere(interventionId, index), {
    interventionId,
    field: 'segments',
    row: index,
  })
}

function staleBindingIssues(
  table: DecisionTable,
  entry: SegmentEntry,
  where: string,
  loc: IssueLocation,
): Issue[] {
  const names = new Set(table.inputs.map((c) => c.name))
  const out: Issue[] = []
  for (const name of Object.keys(entry.inputs ?? {}).filter((n) => !names.has(n))) {
    const r = bindDispatchInputs(table, { [name]: null }, where)
    if (!('bound' in r))
      out.push(
        issue(r.code, 'error', r.message, { ...loc, tableId: table.id, field: `inputs.${name}` }),
      )
  }
  return out
}

/** How the messages name a segment entry. */
function segmentWhere(interventionId: string, index: number): string {
  return `intervention '${interventionId}' segment ${index + 1}`
}
