import type { Project, TriccNode } from '../model/types.js'
import { UCUM_SYSTEM, validateUnit } from './ucum.js'

/**
 * What a value in an expression is, as far as units go (feature/20261127-decision-table-
 * quantities.md §1, Calls): a quantity in a UCUM unit, a plain number, or unknown.
 */
export type ValueUnit =
  | { kind: 'quantity'; unit: string; source: string }
  | { kind: 'number'; source: string }
  | { kind: 'unknown' }

const NUMBER = /^-?\d+(?:\.\d+)?$/
/** A CQL quantity literal: `11500 'g'`. */
const QUANTITY = /^(-?\d+(?:\.\d+)?)\s*'([^']+)'$/
const NAME = /^"([^"]+)"$|^([A-Za-z_][\w.]*)$/

/** The unit a question, a calculation or a concept carries; `number` for plain numbers. */
export function nameUnit(project: Project, name: string): ValueUnit {
  for (const cs of Object.values(project.codeSystems)) {
    const c = cs.concepts[name]
    if (!c) continue
    if (c.dataType === 'quantity' && c.unit) return { kind: 'quantity', unit: c.unit, source: name }
    if (c.dataType === 'integer' || c.dataType === 'decimal')
      return { kind: 'number', source: name }
  }
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) {
      if (n.name !== name) continue
      const unit = nodeUnit(n)
      if (unit) return { kind: 'quantity', unit, source: name }
      if (n.type === 'integer' || n.type === 'decimal') return { kind: 'number', source: name }
      // A calculation's result type is not declared; a number is the usual case
      // (age_in_months), and the table reads it in the column unit.
      if (n.type === 'calculate') return { kind: 'number', source: name }
    }
  }
  return { kind: 'unknown' }
}

/** A quantity question's UCUM unit: `unit_code` in UCUM (or no system), else `unit`. */
export function nodeUnit(node: TriccNode): string | undefined {
  if (node.type !== 'quantity') return undefined
  if (node.unit_code && (!node.unit_system || node.unit_system === UCUM_SYSTEM)) {
    return node.unit_code
  }
  if (!node.unit_system && node.unit && validateUnit(node.unit).valid) return node.unit
  return undefined
}

/** What an argument text is: `11500 'g'`, `12`, `"weight"`, `weight`; else unknown. */
export function argumentUnit(project: Project, text: string): ValueUnit {
  const t = text.trim()
  const q = QUANTITY.exec(t)
  if (q) return { kind: 'quantity', unit: q[2]!, source: t }
  if (NUMBER.test(t)) return { kind: 'number', source: t }
  const name = NAME.exec(t)
  if (name) return nameUnit(project, (name[1] ?? name[2])!)
  return { kind: 'unknown' }
}
