import type { FollowUpStart, Intervention, Project, TriccNode, UcumDuration } from './types.js'
import { paramEnvironments } from '../params/resolve.js'

/**
 * Follow-up starts (fix/20261123-follow-up-start-lost.md). The child's `start: on: follow_up`
 * in `tricc.yaml` is the one source of truth that tricc_oo exports. A `continue_with` node is
 * an authoring view of it: the editor shows whether the start exists and writes it.
 */

/** tricc_oo `converters/duration.py` `SECONDS_PER_UNIT` (`mo` is 30 days there too). */
export const UCUM_TIME_UNITS = { s: 1, min: 60, h: 3600, d: 86400, wk: 604800, mo: 2592000 }

const UCUM = /^\s*\+?(\d+(?:\.\d+)?)\s*([A-Za-z]+)\s*$/

/**
 * Seconds of a UCUM time quantity, as tricc_oo `parse_duration` reads it, or undefined when
 * tricc_oo would reject it (no unit, an unknown unit, a negative amount).
 */
export function ucumSeconds(value: UcumDuration): number | undefined {
  const match = UCUM.exec(value)
  if (!match) return undefined
  const size = UCUM_TIME_UNITS[match[2] as keyof typeof UCUM_TIME_UNITS]
  if (size === undefined) return undefined
  return Math.trunc(Number(match[1]) * size)
}

const ISO_PART =
  /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/

/**
 * A `continue_with` delay (ISO-8601 period) as a UCUM duration, in its largest whole unit.
 * Years count as 12 `mo`, like tricc_oo's 30-day month. Undefined when it is not a period.
 */
export function isoPeriodToUcum(period: string): UcumDuration | undefined {
  const m = ISO_PART.exec(period.trim())
  if (!m || period.trim() === 'P' || period.trim().endsWith('T')) return undefined
  const [y, mo, w, d, h, mi, s] = m.slice(1).map((v) => (v ? Number(v) : 0)) as number[]
  const months = y! * 12 + mo!
  const seconds = w! * 604800 + d! * 86400 + h! * 3600 + mi! * 60 + s!
  if (months > 0 && seconds > 0) return undefined
  if (months > 0) return `${months} mo`
  if (seconds === 0) return '0 d'
  for (const unit of ['wk', 'd', 'h', 'min'] as const) {
    const size = UCUM_TIME_UNITS[unit]
    if (seconds % size === 0) return `${seconds / size} ${unit}`
  }
  return `${seconds} s`
}

/** The interventions that reach an activity: listed on it, or called through gotos and blocks. */
export function interventionsReaching(project: Project, activityId: string): string[] {
  const ids = (paramEnvironments(project).get(activityId) ?? []).map((env) => env.interventionId)
  return [...new Set(ids)]
}

export type ContinueWithState =
  /** The target has a follow-up start on this parent with the same condition and due. */
  | 'matches'
  /** The target has a follow-up start on this parent, with another condition or due. */
  | 'differs'
  /** The target has no follow-up start on this parent: tricc_oo builds no follow-up. */
  | 'missing'

export interface ContinueWithStatus {
  /** The intervention that reaches the node's activity: the follow-up's parent. */
  parent: string
  /** The intervention the node continues with on that path (parameters resolved). */
  target: string
  state: ContinueWithState
  /** The start the node describes, ready to write on the target. */
  proposed: FollowUpStart
  /** The target's current start on this parent, when there is one. */
  current?: FollowUpStart
}

/**
 * For a `continue_with` node: per parent intervention reaching its activity, whether the
 * target intervention has the matching follow-up start. In a building block, `{{param}}` in
 * the target and in the node's relevance take the values of each call path, and a path whose
 * relevance is a comparison of two different literals (`'{{after_test}}' = 'yi_after_test'`
 * where `after_test` is `child_after_test`) does not reach the node. Empty when nothing
 * reaches the activity or the target is not an intervention.
 */
export function continueWithStatus(
  project: Project,
  activityId: string,
  node: TriccNode,
): ContinueWithStatus[] {
  if (node.type !== 'continue_with' || !node.intervention) return []
  const due = node.delay ? isoPeriodToUcum(node.delay) : '0 d'
  const out: ContinueWithStatus[] = []
  const seen = new Set<string>()
  for (const env of paramEnvironments(project).get(activityId) ?? []) {
    const fill = (text: string) =>
      text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (whole, name: string) => {
        const value = env.values[name]
        return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : whole
      })
    if (node.relevance?.expression && literallyFalse(fill(node.relevance.expression))) continue
    const parent = env.interventionId
    const targetId = fill(node.intervention)
    const key = `${parent}\u0000${targetId}`
    if (seen.has(key)) continue
    seen.add(key)
    const target = project.interventions.find((iv) => iv.id === targetId)
    if (!target) continue
    const proposed: FollowUpStart = { intervention: parent }
    if (node.condition?.trim()) proposed.condition = node.condition.trim()
    if (due) proposed.due = due
    const current = target.followUps?.find((f) => f.intervention === parent)
    const state: ContinueWithState = !current
      ? 'missing'
      : sameStart(current, proposed)
        ? 'matches'
        : 'differs'
    const row: ContinueWithStatus = { parent, target: targetId, state, proposed }
    if (current) row.current = current
    out.push(row)
  }
  return out
}

/** `'a' = 'b'` (or `!=` / `<>`) between two literals that settles to false. */
function literallyFalse(expression: string): boolean {
  const m = /^\s*'([^']*)'\s*(=|!=|<>)\s*'([^']*)'\s*$/.exec(expression)
  if (!m) return false
  return m[2] === '=' ? m[1] !== m[3] : m[1] === m[3]
}

function sameStart(a: FollowUpStart, b: FollowUpStart): boolean {
  const da = a.due === undefined ? undefined : ucumSeconds(a.due)
  const db = b.due === undefined ? undefined : ucumSeconds(b.due)
  return (a.condition ?? '').trim() === (b.condition ?? '').trim() && da === db
}

/**
 * `target` with the follow-up start on `start.intervention` created or updated (condition and
 * due from `start`; an existing window is kept). Other starts are left as they are.
 */
export function withFollowUp(target: Intervention, start: FollowUpStart): Intervention {
  const list = [...(target.followUps ?? [])]
  const at = list.findIndex((f) => f.intervention === start.intervention)
  if (at < 0) list.push({ ...start })
  else {
    const next: FollowUpStart = { ...list[at]!, intervention: start.intervention }
    if (start.condition) next.condition = start.condition
    else delete next.condition
    if (start.due) next.due = start.due
    list[at] = next
  }
  return { ...target, followUps: list }
}
