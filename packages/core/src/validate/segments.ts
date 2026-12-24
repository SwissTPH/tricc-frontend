import type { Intervention, Project } from '../model/types.js'
import { activityKind } from '../model/activity-kind.js'
import {
  MAX_SEGMENTS_PER_PROCESS,
  numberSegments,
  processLabels,
  usesSegments,
} from '../segments/segments.js'
import { pendingMessage } from '../segments/pending-lang.js'
import { issue, type Issue, type IssueLocation } from './types.js'
import { isDispatchTable } from '../segments/dispatch.js'
import { E_CALL_ARG_UNKNOWN } from '../lang/call-binding.js'

/**
 * The rules of an intervention's `segments` (tricc#207 §2.1, §5), with the library's codes:
 * `E_SEGMENT_ENTRY`, `E_SEGMENT_PROCESS`, `E_SEGMENT_PROCESS_FULL`, `E_SEGMENT_MIXED`. A segment
 * naming no activity of the project is `intervention.dangling-activity`, as in the activity list.
 */
export function validateSegments(project: Project): Issue[] {
  const out: Issue[] = []
  for (const iv of project.interventions)
    if (usesSegments(iv)) out.push(...ofIntervention(project, iv))
  return out
}

function ofIntervention(project: Project, iv: Intervention): Issue[] {
  const out: Issue[] = []
  const numbered = numberSegments(iv.segments ?? [], project.activities)
  const counts = new Map<string, number[]>()
  for (const s of numbered) {
    const { entry, index } = s
    const loc = { interventionId: iv.id, field: 'segments', row: index }
    const label = String(s.number ?? index + 1)
    const entryIssue = (reason: string) =>
      out.push(
        issue(
          'E_SEGMENT_ENTRY',
          'error',
          pendingMessage('E_SEGMENT_ENTRY', { number: label, intervention: iv.id, reason }),
          loc,
        ),
      )
    if (entry.activity && entry.dispatch) entryIssue('it names both an activity and a dispatch')
    else if (!entry.activity && !entry.dispatch) entryIssue('it names no activity and no dispatch')
    if (entry.activity && entry.inputs) entryIssue('inputs are for a dispatch, not an activity')
    const extra = Object.keys(entry.unknown ?? {})
    if (extra.length > 0)
      entryIssue(
        `${extra.map((k) => `'${k}'`).join(', ')} ${extra.length === 1 ? 'is' : 'are'} not a field of a segment` +
          (extra.includes('applicability') ? ' (a conditional segment is a dispatch)' : ''),
      )
    if (entry.dispatch)
      out.push(...dispatchEntryIssues(project, iv, entry.dispatch, entry.inputs, loc))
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
    if (!s.process) {
      const labels = entry.activity ? processLabels(project.activities[entry.activity]) : []
      out.push(
        issue(
          'E_SEGMENT_PROCESS',
          'error',
          pendingMessage('E_SEGMENT_PROCESS', {
            where: `Segment ${index + 1} of intervention '${iv.id}'`,
            reason: entry.dispatch
              ? 'a dispatch entry names its process'
              : labels.length === 0
                ? `the entry names none and '${entry.activity ?? ''}' has no CPG process label`
                : `the entry names none and '${entry.activity}' has several (${labels.join(', ')})`,
          }),
          loc,
        ),
      )
    } else {
      counts.set(s.process, [...(counts.get(s.process) ?? []), s.number!])
    }
  }
  for (const [process, numbers] of counts) {
    if (numbers.length <= MAX_SEGMENTS_PER_PROCESS) continue
    const first = numbers[0]!
    out.push(
      issue(
        'E_SEGMENT_PROCESS_FULL',
        'error',
        pendingMessage('E_SEGMENT_PROCESS_FULL', {
          intervention: iv.id,
          count: numbers.length,
          process,
          first,
          last: first + MAX_SEGMENTS_PER_PROCESS - 1,
        }),
        { interventionId: iv.id, field: 'segments' },
      ),
    )
  }
  for (const ref of iv.activities) {
    const activity = project.activities[ref.ref]
    if (activity && activityKind(activity) === 'process') {
      out.push(
        issue(
          'E_SEGMENT_MIXED',
          'error',
          pendingMessage('E_SEGMENT_MIXED', { intervention: iv.id, activity: ref.ref }),
          { interventionId: iv.id, activityId: ref.ref, field: 'segments' },
        ),
      )
    }
  }
  return out
}

/**
 * A dispatch entry: its table is a dispatch table of the project (`E_DISPATCH_TABLE_UNKNOWN`), and
 * each binding names an input of it (`E_CALL_ARG_UNKNOWN`, tricc#207 §1.2).
 */
function dispatchEntryIssues(
  project: Project,
  iv: Intervention,
  tableId: string,
  inputs: Record<string, string> | undefined,
  loc: IssueLocation,
): Issue[] {
  const table = project.decisionTables?.[tableId]
  if (!table || !isDispatchTable(table)) {
    return [
      issue(
        'E_DISPATCH_TABLE_UNKNOWN',
        'error',
        pendingMessage('E_DISPATCH_TABLE_UNKNOWN', {
          where: `Intervention '${iv.id}'`,
          table: tableId,
        }) + (table ? ` ('${tableId}' has no activity output.)` : ''),
        { ...loc, tableId },
      ),
    ]
  }
  const names = new Set(table.inputs.map((c) => c.name))
  return Object.keys(inputs ?? {})
    .filter((name) => !names.has(name))
    .map((name) =>
      issue(
        E_CALL_ARG_UNKNOWN,
        'error',
        `Intervention '${iv.id}' dispatches with the table '${tableId}': it has no input '${name}' (its inputs: ${[...names].join(', ') || 'none'}). Remove the binding, or fix its name.`,
        { ...loc, tableId },
      ),
    )
}
