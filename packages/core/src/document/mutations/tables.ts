import * as Y from 'yjs'
import type { DecisionTable, SegmentEntry, TableColumn } from '../../model/types.js'
import { ruleToY, tableFromY, tableToY } from '../codec.js'
import { setPlain, setScalar } from '../ytypes.js'
import { isDispatchTable } from '../../segments/targets.js'
import { followTableInputs } from '../../segments/segments.js'

/**
 * How a table edit changed its inputs, for the segments that bind them by name
 * (fix/20261229-dispatch-input-rename.md): `renamed[old] = new`; an input gone and not renamed
 * was removed.
 */
export interface TableInputChanges {
  renamed?: Record<string, string>
}

/** Decision tables. */

export function tablesY(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>('decisionTables')
}

export function tableRulesY(doc: Y.Doc, tableId: string): Y.Array<Y.Array<string>> {
  const t = tablesY(doc).get(tableId)
  if (!t) throw new Error(`no such decision table: ${tableId}`)
  return t.get('rules') as Y.Array<Y.Array<string>>
}

export function addDecisionTable(doc: Y.Doc, table: DecisionTable): void {
  if (tablesY(doc).has(table.id)) throw new Error(`decision table already exists: ${table.id}`)
  tablesY(doc).set(table.id, tableToY(table))
}

export function setDecisionTable(
  doc: Y.Doc,
  table: DecisionTable,
  inputChanges?: TableInputChanges,
): void {
  const m = tablesY(doc).get(table.id)
  if (!m) {
    addDecisionTable(doc, table)
    return
  }
  if (inputChanges) {
    const before = ((m.get('inputs') as TableColumn[] | undefined) ?? []).map((c) => c.name)
    followSegments(
      doc,
      table.id,
      before,
      table.inputs.map((c) => c.name),
      inputChanges.renamed,
    )
  }
  setScalar(m, 'title', table.title || undefined)
  setScalar(m, 'hitPolicy', table.hitPolicy)
  setScalar(m, 'path', table.path)
  // `runtime_abstract` and `on_no_match` belong to a dispatch table: with no `activity` output
  // left (its column now of another type), they go.
  const dispatch = isDispatchTable(table)
  const abstract = dispatch ? table.runtimeAbstract : undefined
  if (abstract === undefined) {
    if (m.has('runtimeAbstract')) m.delete('runtimeAbstract')
  } else if (m.get('runtimeAbstract') !== abstract) m.set('runtimeAbstract', abstract)
  setScalar(m, 'onNoMatch', dispatch ? table.onNoMatch : undefined)
  if (JSON.stringify(m.get('inputs')) !== JSON.stringify(table.inputs))
    setPlain(m, 'inputs', table.inputs)
  if (JSON.stringify(m.get('outputs')) !== JSON.stringify(table.outputs))
    setPlain(m, 'outputs', table.outputs)
  const rules = m.get('rules') as Y.Array<Y.Array<string>>
  const current = rules.toArray()
  if (current.length !== table.rules.length) {
    rules.delete(0, current.length)
    rules.insert(0, table.rules.map(ruleToY))
    return
  }
  table.rules.forEach((rule, i) => {
    const row = current[i]!
    const cells = row.toArray()
    if (cells.length !== rule.length) {
      rules.delete(i, 1)
      rules.insert(i, [ruleToY(rule)])
      return
    }
    rule.forEach((cell, j) => {
      if (cells[j] === cell) return
      row.delete(j, 1)
      row.insert(j, [cell])
    })
  })
}

/** The dispatch segments calling `tableId` follow its inputs (`followTableInputs`). */
function followSegments(
  doc: Y.Doc,
  tableId: string,
  before: string[],
  after: string[],
  renamed: Record<string, string> | undefined,
): void {
  for (const iv of doc.getMap<Y.Map<unknown>>('interventions').values()) {
    const segments = iv.get('segments') as SegmentEntry[] | undefined
    if (!segments) continue
    const next = followTableInputs(segments, tableId, before, after, renamed)
    if (next) setPlain(iv, 'segments', next)
  }
}

export function removeDecisionTable(doc: Y.Doc, id: string): void {
  tablesY(doc).delete(id)
}

export function renameDecisionTable(doc: Y.Doc, from: string, to: string): void {
  if (from === to) return
  const m = tablesY(doc).get(from)
  if (!m) throw new Error(`no such decision table: ${from}`)
  if (tablesY(doc).has(to)) throw new Error(`decision table already exists: ${to}`)
  const table = { ...tableFromY(m), id: to }
  delete table.path
  tablesY(doc).delete(from)
  tablesY(doc).set(to, tableToY(table))
}

export function setTableCell(
  doc: Y.Doc,
  tableId: string,
  row: number,
  column: number,
  value: string,
): void {
  const r = tableRulesY(doc, tableId).get(row)
  if (!r) throw new Error(`no row ${row} in ${tableId}`)
  if (r.get(column) === value) return
  r.delete(column, 1)
  r.insert(column, [value])
}

export function insertTableRow(doc: Y.Doc, tableId: string, index: number, rule: string[]): void {
  tableRulesY(doc, tableId).insert(index, [ruleToY(rule)])
}

export function removeTableRow(doc: Y.Doc, tableId: string, index: number): void {
  tableRulesY(doc, tableId).delete(index, 1)
}

export function moveTableRow(doc: Y.Doc, tableId: string, from: number, to: number): void {
  if (from === to) return
  const rules = tableRulesY(doc, tableId)
  const row = rules.get(from)
  if (!row) return
  const cells = row.toArray()
  rules.delete(from, 1)
  rules.insert(to, [ruleToY(cells)])
}
