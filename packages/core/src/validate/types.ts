/**
 * Two levels, surfaced differently (feature/20260825-project-format.md §9):
 * schema validity blocks load; authoring validity blocks export but never editing —
 * a guideline is invalid for most of the time it is being written.
 */
export type Severity = 'error' | 'warning' | 'info'

export interface IssueLocation {
  activityId?: string
  nodeId?: string
  edgeId?: string
  /** A group of questions (a frame) in `activityId`. */
  groupId?: string
  interventionId?: string
  conceptCode?: string
  /** The code system of `conceptCode`. */
  codeSystem?: string
  imageId?: string
  /** A decision table, and a cell in it: row in `rules`, column with inputs first. */
  tableId?: string
  row?: number
  column?: number
  field?: string
  /** A CQL library (key of `project.libraries`), and a function in it. */
  library?: string
  functionCode?: string
  /** A language of the project, for a concept text (feature/20261207-concept-language-tabs.md). */
  language?: string
  /** An audit entry id (feature/20261213-audit-log.md §6). */
  auditEntry?: string
  /** In an expression: the offsets `[from, to)` of the text the issue is about (a call). */
  range?: [number, number]
}

export interface Issue {
  /** Stable rule id, e.g. `node.missing-name`. Used for suppression and for tests. */
  rule: string
  severity: Severity
  /** What is wrong, why it matters, and the next action (guided-authoring §8). */
  message: string
  location: IssueLocation
  /** Present when a mechanical fix exists. */
  fix?: { label: string; kind: string }
}

export function issue(
  rule: string,
  severity: Severity,
  message: string,
  location: IssueLocation,
  fix?: Issue['fix'],
): Issue {
  const i: Issue = { rule, severity, message, location }
  if (fix) i.fix = fix
  return i
}

/** Errors block export; warnings do not. */
export function blocksExport(issues: Issue[]): boolean {
  return issues.some((i) => i.severity === 'error')
}
