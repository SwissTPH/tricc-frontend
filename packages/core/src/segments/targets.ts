/**
 * The `activity` column of a dispatch table (tricc#207 §1.1, contract C9): each row's target is an
 * activity or block id, or `null` (nothing is called). Kept apart from `dispatch.ts` so the
 * segment numbering can read a dispatch's targets (C6) without an import cycle.
 */
import type { DecisionTable } from '../model/types.js'

/** The index (in `outputs`) of the table's `activity` column, or -1. */
export function dispatchColumn(table: DecisionTable): number {
  return table.outputs.findIndex((c) => c.type === 'activity')
}

/** A table with an `activity` output: only a dispatch can use it. */
export function isDispatchTable(table: DecisionTable | undefined): boolean {
  return table !== undefined && dispatchColumn(table) >= 0
}

/**
 * A cell of an `activity` column: the id written, or `null` for an empty cell, `null` or `-`
 * (contract C9, as tricc_oo `_target_text`).
 */
export function targetOfCell(cell: string | null | undefined): string | null {
  const text = (cell ?? '').trim()
  return text === '' || text === 'null' || text === '-' ? null : text
}

/** Each row's target: an id, or `null` (the row calls nothing). */
export function dispatchTargets(table: DecisionTable): (string | null)[] {
  const at = dispatchColumn(table)
  if (at < 0) return []
  const column = table.inputs.length + at
  return table.rules.map((rule) => targetOfCell(rule[column]))
}
