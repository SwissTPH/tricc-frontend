import {
  evaluateTable,
  type CellValue,
  type DecisionTable,
  type HitPolicy,
  type InputValue,
  type Project,
  type TableColumn,
  type TableColumnType,
} from '@tricc/core'

import { type TypeaheadOption } from '../components/Typeahead.js'

/** How each hit policy reads to an author. */
export const POLICY_TEXT: Record<HitPolicy, { label: string; help: string }> = {
  first: {
    label: 'First',
    help: 'The first matching row, from the top. Row order matters.',
  },
  unique: {
    label: 'Unique',
    help: 'At most one row may match; rows that can both match are flagged. Row order does not matter.',
  },
  rule_order: {
    label: 'List',
    help: 'Every matching row, in row order (DMN "rule order"). Count, exists or Sum the list in the expression.',
  },
}

export function conceptChoices(project: Project): TypeaheadOption[] {
  const out: TypeaheadOption[] = []
  const seen = new Set<string>()
  for (const cs of Object.values(project.codeSystems)) {
    for (const code of cs.conceptOrder) {
      const c = cs.concepts[code]
      if (!c || seen.has(code)) continue
      seen.add(code)
      out.push({
        id: code,
        label: c.display ?? code,
        hint: c.dataType ? `${code} · ${c.dataType}` : code,
      })
    }
  }
  return out
}

export function findConcept(project: Project, code: string) {
  for (const cs of Object.values(project.codeSystems)) {
    const c = cs.concepts[code]
    if (c) return c
  }
  return undefined
}

/** The column type a concept's data type gives; undefined keeps the column's. */
export function columnTypeOf(dataType: string | undefined): TableColumnType | undefined {
  if (
    dataType === 'integer' ||
    dataType === 'decimal' ||
    dataType === 'boolean' ||
    dataType === 'string' ||
    dataType === 'quantity'
  )
    return dataType
  return undefined
}

/** `weight (kg)` for a quantity column, else its name. */
export function columnLabel(column: TableColumn): string {
  return column.type === 'quantity' ? `${column.name} (${column.unit || '?'})` : column.name
}

/**
 * The column with another type: a quantity keeps its unit or takes the concept's; any other
 * type drops the unit.
 */
export function withType(
  column: TableColumn,
  type: TableColumnType,
  fromConcept: string | undefined,
): TableColumn {
  const { unit, ...rest } = column
  if (type !== 'quantity') return { ...rest, type }
  return { ...rest, type, unit: unit || fromConcept || '' }
}

/** The unit of the column's concept: a dictionary concept's, or a question's UCUM code. */
export function conceptUnit(project: Project, column: TableColumn): string | undefined {
  if (!column.concept) return undefined
  const concept = findConcept(project, column.concept)
  if (concept?.unit) return concept.unit
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) {
      if (n.name === column.concept && (n.unit_code || n.unit)) return n.unit_code ?? n.unit
    }
  }
  return undefined
}

/** A test value: a number, or for a quantity column a number and a unit (`11500 g`). */
export function parseTestValue(text: string, column: TableColumn): InputValue {
  const t = text.trim()
  if (t === '') return null
  if (column.type === 'boolean') return t === 'true'
  if (column.type === 'string') return text
  const m = /^(-?\d+(?:[.,]\d+)?)\s*(.*)$/.exec(t)
  if (!m) return null
  const n = Number(m[1]!.replace(',', '.'))
  const unit = m[2]!.trim()
  if (unit && column.type === 'quantity') return { value: n, unit }
  return unit ? null : n
}

function show(values: (CellValue | undefined)[], table: DecisionTable): string {
  return values
    .map((v, i) => {
      const col = table.outputs[i]
      const name = table.outputs.length > 1 ? `${col?.name} = ` : ''
      if (v === undefined) return `${name}?`
      if (String(v) === '') return `${name}(empty)`
      const unit = col?.type === 'quantity' && col.unit ? ` ${col.unit}` : ''
      return `${name}${String(v)}${unit}`
    })
    .join(', ')
}

export function describeResult(
  table: DecisionTable,
  result: ReturnType<typeof evaluateTable>,
): string {
  const rows = (list: number[]) => list.map((r) => r + 1).join(', ')
  const unread = result.inputProblems.map((p) => `${p.message} `).join('')
  if (result.matches.length === 0) return `${unread}No row matches: the result is empty.`
  const matched = `${unread}Matching rows: ${rows(result.matches)}.`
  if (result.policy === 'rule_order') {
    const list = result.value as (CellValue | undefined)[][]
    return `${matched} List: ${list.map((v) => `[${show(v, table)}]`).join(', ')}.`
  }
  const first = result.value as (CellValue | undefined)[]
  return `${matched} Row ${rows(result.kept)} gives ${show(first, table)}.`
}
