import {
  CellError as FeelCellError,
  parseCell as parseFeelCell,
  type CellTest as FeelCellTest,
} from '../lang/feel.js'
import type { TableColumnType } from '../model/types.js'

/**
 * Decision table cells: a subset of FEEL unary tests, identical to `tricc_oo`
 * (tricc/feature/*-decision-tables.md §1, feature/20261120-decision-table-editor.md).
 *
 * | Cell                                     | Test                                   |
 * | ---------------------------------------- | -------------------------------------- |
 * | `-`                                      | any value (no test)                    |
 * | `null` / `not(null)`                     | empty / not empty                      |
 * | `< v`, `<= v`, `> v`, `>= v`, `= v`, `v` | comparison / equality                  |
 * | `[a..b)`, `(a..b]`, `[a..b]`, `(a..b)`   | range, square bracket = inclusive      |
 * | `a, b, c`                                | any of                                 |
 *
 * `v` is a number, `'text'` or `true` / `false`. Output cells are literals of the column type.
 */

export type CellValue = number | string | boolean
/** A value with its UCUM unit (`11500 g`), for a `quantity` column. */
export interface Quantity {
  value: number
  unit: string
}
/**
 * An input value; `null` is "not entered". A quantity is converted to the column unit before
 * the tests (`normalizeInput`); `testCell` only ever sees plain values.
 */
export type InputValue = CellValue | Quantity | null

export function isQuantity(value: unknown): value is Quantity {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Quantity).value === 'number' &&
    typeof (value as Quantity).unit === 'string'
  )
}

export type CellTest =
  | { kind: 'any' }
  | { kind: 'null'; not: boolean }
  | { kind: 'compare'; op: '<' | '<=' | '>' | '>=' | '='; value: CellValue }
  | { kind: 'range'; low: number; high: number; lowIn: boolean; highIn: boolean }
  | { kind: 'list'; items: CellTest[] }

export type CellErrorCode = 'E_DMN_CELL' | 'E_DMN_TYPE'

export interface CellError {
  code: CellErrorCode
  message: string
}

export type ParsedCell = { ok: true; test: CellTest } | { ok: false; error: CellError }

const NUMBER = /^-?\d+(?:\.\d+)?$/

/**
 * Parse an input cell against its column type, on the shared FEEL grammar (`@tricc/core/lang`,
 * feature/20261125-expression-languages.md §1.5): the same parser and messages as tricc_oo.
 */
export function parseCell(text: string, type: TableColumnType): ParsedCell {
  try {
    // A quantity's cells are numbers in the column unit: the FEEL grammar reads them as decimals.
    const cellType = type === 'quantity' ? 'decimal' : type
    return { ok: true, test: fromFeel(parseFeelCell(text, cellType)) }
  } catch (e) {
    if (e instanceof FeelCellError)
      return { ok: false, error: { code: e.code, message: e.message } }
    throw e
  }
}

function fromFeel(test: FeelCellTest): CellTest {
  switch (test.kind) {
    case 'null':
      return { kind: 'null', not: test.negated }
    case 'list':
      return { kind: 'list', items: test.items.map(fromFeel) }
    default:
      return test
  }
}

/** A number, `'text'` or a boolean; undefined when it is none of them. */
export function parseLiteral(text: string): CellValue | undefined {
  if (NUMBER.test(text)) return Number(text)
  if (text === 'true') return true
  if (text === 'false') return false
  const quoted = /^'((?:[^'\\]|\\.)*)'$/.exec(text) ?? /^"((?:[^"\\]|\\.)*)"$/.exec(text)
  if (quoted) return quoted[1]!.replace(/\\(.)/g, '$1')
  return undefined
}

/** Number columns: comparisons and ranges. A quantity's cells are numbers in the column unit. */
export function isNumeric(type: TableColumnType): boolean {
  return type === 'integer' || type === 'decimal' || type === 'quantity'
}

/** Whether a value passes a test. `null` passes only `-`, `null` and lists holding `null`. */
export function testCell(test: CellTest, input: InputValue): boolean {
  // A quantity reaching a test has been converted already; its number is in the column unit.
  const value = isQuantity(input) ? input.value : input
  switch (test.kind) {
    case 'any':
      return true
    case 'null':
      return test.not ? value !== null : value === null
    case 'list':
      return test.items.some((t) => testCell(t, value))
    case 'range':
      if (typeof value !== 'number') return false
      return (
        (test.lowIn ? value >= test.low : value > test.low) &&
        (test.highIn ? value <= test.high : value < test.high)
      )
    case 'compare': {
      if (value === null) return false
      if (test.op === '=') return value === test.value
      if (typeof value !== 'number' || typeof test.value !== 'number') return false
      if (test.op === '<') return value < test.value
      if (test.op === '<=') return value <= test.value
      if (test.op === '>') return value > test.value
      return value >= test.value
    }
  }
}

/** An output cell as a value of the column type. Text is kept as written. */
export function parseOutput(
  text: string,
  type: TableColumnType,
): { ok: true; value: CellValue } | { ok: false; error: CellError } {
  if (type === 'string') return { ok: true, value: text }
  const cell = text.trim()
  if (isNumeric(type)) {
    if (!NUMBER.test(cell)) {
      return {
        ok: false,
        error: {
          code: 'E_DMN_TYPE',
          message: `This output is ${type}; "${text}" is not a number.`,
        },
      }
    }
    const n = Number(cell)
    if (type === 'integer' && !Number.isInteger(n)) {
      return {
        ok: false,
        error: { code: 'E_DMN_TYPE', message: `This output is a whole number; ${cell} is not.` },
      }
    }
    return { ok: true, value: n }
  }
  if (cell === 'true' || cell === 'false') return { ok: true, value: cell === 'true' }
  return {
    ok: false,
    error: {
      code: 'E_DMN_TYPE',
      message: `This output is yes/no; write true or false, not "${text}".`,
    },
  }
}

// ---------------------------------------------------------------- overlap (hit policy unique)

interface Interval {
  low: number
  high: number
  lowIn: boolean
  highIn: boolean
}

/** The values a test accepts, in a form two tests can be intersected on. */
interface ValueSet {
  null: boolean
  /** Every value that is not null. */
  all: boolean
  intervals: Interval[]
  /** Text and yes/no values, as `typeof:value`. */
  points: Set<string>
}

function valueSet(test: CellTest): ValueSet {
  const set: ValueSet = { null: false, all: false, intervals: [], points: new Set() }
  const add = (t: CellTest): void => {
    switch (t.kind) {
      case 'any':
        set.null = true
        set.all = true
        return
      case 'null':
        if (t.not) set.all = true
        else set.null = true
        return
      case 'list':
        t.items.forEach(add)
        return
      case 'range':
        set.intervals.push({ low: t.low, high: t.high, lowIn: t.lowIn, highIn: t.highIn })
        return
      case 'compare': {
        if (typeof t.value !== 'number') {
          set.points.add(`${typeof t.value}:${String(t.value)}`)
          return
        }
        const v = t.value
        const inf = Number.POSITIVE_INFINITY
        if (t.op === '=') set.intervals.push({ low: v, high: v, lowIn: true, highIn: true })
        else if (t.op === '<')
          set.intervals.push({ low: -inf, high: v, lowIn: false, highIn: false })
        else if (t.op === '<=')
          set.intervals.push({ low: -inf, high: v, lowIn: false, highIn: true })
        else if (t.op === '>')
          set.intervals.push({ low: v, high: inf, lowIn: false, highIn: false })
        else set.intervals.push({ low: v, high: inf, lowIn: true, highIn: false })
      }
    }
  }
  add(test)
  return set
}

function intervalsMeet(a: Interval, b: Interval): boolean {
  if (a.high < b.low || b.high < a.low) return false
  if (a.high === b.low) return a.highIn && b.lowIn
  if (b.high === a.low) return b.highIn && a.lowIn
  return true
}

function nonEmpty(s: ValueSet): boolean {
  return s.all || s.intervals.length > 0 || s.points.size > 0
}

/** Whether some value passes both tests. */
export function testsOverlap(a: CellTest, b: CellTest): boolean {
  const x = valueSet(a)
  const y = valueSet(b)
  if (x.null && y.null) return true
  if (x.all && nonEmpty(y)) return true
  if (y.all && nonEmpty(x)) return true
  for (const i of x.intervals) for (const j of y.intervals) if (intervalsMeet(i, j)) return true
  for (const p of x.points) if (y.points.has(p)) return true
  return false
}
