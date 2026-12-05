import type { DecisionTable, HitPolicy, TableColumn } from '../model/types.js'
import {
  parseOutput,
  testCell,
  testsOverlap,
  type CellError,
  type CellParser,
  type CellTest,
  type CellValue,
  type InputValue,
  isQuantity,
} from './cell.js'
import { convert, validateUnit } from '../units/ucum.js'

/** One problem in a table, located on a cell or a column. */
export interface TableProblem {
  code:
    | 'E_DMN_CELL'
    | 'E_DMN_TYPE'
    | 'E_DMN_OVERLAP'
    | 'E_DMN_SHAPE'
    | 'E_DMN_LIST_VALUE'
    | 'E_DMN_UNIT'
  message: string
  /** Row index in `rules`. */
  row?: number
  /** Column index: inputs first, then outputs. */
  column?: number
}

/** A row's parsed tests (one per input) and output values; `undefined` where a cell is invalid. */
export interface CompiledRow {
  tests: (CellTest | undefined)[]
  outputs: (CellValue | undefined)[]
}

export interface CompiledTable {
  table: DecisionTable
  rows: CompiledRow[]
  problems: TableProblem[]
}

/**
 * Parse every cell once. Problems are returned, never thrown: a table is mostly half-written.
 * Input cells need the FEEL parser (`parseTableCell` from `@tricc/core/lang`); without it they
 * are not parsed, so their tests are `undefined`, no row matches and no `E_DMN_CELL`,
 * `E_DMN_TYPE` or `E_DMN_OVERLAP` is reported. Output cells, shape and units are always checked.
 */
export function compileTable(table: DecisionTable, cells?: CellParser): CompiledTable {
  const problems: TableProblem[] = columnUnitProblems(table)
  const width = table.inputs.length + table.outputs.length
  const rows = table.rules.map((rule, row): CompiledRow => {
    if (rule.length !== width) {
      problems.push({
        code: 'E_DMN_SHAPE',
        message: `Row ${row + 1} has ${rule.length} cells; the table has ${table.inputs.length} inputs and ${table.outputs.length} outputs (${width} cells).`,
        row,
      })
    }
    const tests = table.inputs.map((col, i) => {
      if (!cells) return undefined
      const parsed = cells(rule[i] ?? '', col.type)
      if (parsed.ok) return parsed.test
      problems.push(located(parsed.error, row, i))
      return undefined
    })
    const outputs = table.outputs.map((col, j) => {
      const column = table.inputs.length + j
      const parsed = parseOutput(rule[column] ?? '', col.type)
      if (parsed.ok) return parsed.value
      problems.push(located(parsed.error, row, column))
      return undefined
    })
    return { tests, outputs }
  })
  return { table, rows, problems }
}

/** A quantity column needs a UCUM unit; another column has none. */
export function columnUnitProblems(table: DecisionTable): TableProblem[] {
  const problems: TableProblem[] = []
  ;[...table.inputs, ...table.outputs].forEach((col, column) => {
    if (col.type === 'quantity') {
      if (!col.unit?.trim()) {
        problems.push({
          code: 'E_DMN_UNIT',
          message: `Column "${col.name}" is a quantity without a unit. Give its UCUM unit (kg, mo, mL…): the cells are read in it.`,
          column,
        })
        return
      }
      const check = validateUnit(col.unit)
      if (!check.valid) {
        problems.push({
          code: 'E_DMN_UNIT',
          message: `Column "${col.name}": ${check.message}`,
          column,
        })
      }
    } else if (col.unit !== undefined) {
      problems.push({
        code: 'E_DMN_UNIT',
        message: `Column "${col.name}" has the unit "${col.unit}" but is ${col.type}. Make it a quantity, or remove the unit.`,
        column,
      })
    }
  })
  return problems
}

function located(error: CellError, row: number, column: number): TableProblem {
  return { code: error.code, message: error.message, row, column }
}

/**
 * Problems of the table alone: cell syntax and types, and for `unique`, rows that can both
 * match. `listValues` adds the check of a list result read by XPath (`rule_order`, or a
 * `DMNList` call): a value with a space would read as two. Input cells are checked only with
 * `cells`, the FEEL parser (see `compileTable`).
 */
export function tableProblems(
  table: DecisionTable,
  opts: { cells?: CellParser; listValues?: boolean } = {},
): TableProblem[] {
  const compiled = compileTable(table, opts.cells)
  const problems = [...compiled.problems]
  if (table.hitPolicy === 'unique') problems.push(...overlaps(compiled))
  if (opts.listValues ?? table.hitPolicy === 'rule_order') {
    compiled.rows.forEach((r, row) =>
      r.outputs.forEach((v, j) => {
        if (typeof v === 'string' && /\s/.test(v.trim())) {
          problems.push({
            code: 'E_DMN_LIST_VALUE',
            message: `"${v}" has a space. A list result is a space-separated list in CHT and ODK, so it would read as several values. Use a code without spaces.`,
            row,
            column: table.inputs.length + j,
          })
        }
      }),
    )
  }
  return problems
}

function overlaps(compiled: CompiledTable): TableProblem[] {
  const problems: TableProblem[] = []
  const { rows } = compiled
  for (let a = 0; a < rows.length; a++) {
    for (let b = a + 1; b < rows.length; b++) {
      const x = rows[a]!.tests
      const y = rows[b]!.tests
      if (x.some((t) => !t) || y.some((t) => !t)) continue
      if (x.every((t, i) => testsOverlap(t!, y[i]!))) {
        problems.push({
          code: 'E_DMN_OVERLAP',
          message: `Rows ${a + 1} and ${b + 1} can both match, so the table is not unique. Narrow one of them, or make the hit policy "first".`,
          row: b,
        })
      }
    }
  }
  return problems
}

/** An input the table could not read: a unit that does not convert to the column's. */
export interface InputProblem {
  code: 'E_DMN_UNIT'
  message: string
  /** Input column index. */
  column: number
}

/**
 * An input as the table tests it. A quantity is converted to the column unit (a plain number
 * on a quantity column is read in the column unit); a whole-number column then rounds down.
 * A quantity that cannot be converted gives a problem and is tested as "not entered".
 */
export function normalizeInput(
  value: InputValue,
  column: TableColumn,
): { value: Exclude<InputValue, { unit: string }>; problem?: string } {
  let v: Exclude<InputValue, { unit: string }>
  if (isQuantity(value)) {
    if (column.type === 'quantity' && column.unit) {
      const c = convert(value.value, value.unit, column.unit)
      if (!c.ok) {
        return {
          value: null,
          problem: `"${column.name}" is in ${column.unit}; ${value.value} ${value.unit} cannot be read: ${c.message}`,
        }
      }
      v = c.value
    } else v = value.value
  } else v = value
  if (column.type === 'integer' && typeof v === 'number') v = Math.floor(v)
  return { value: v }
}

/** The inputs as tested, in column order, and the ones that could not be read. */
export function normalizeInputs(
  table: DecisionTable,
  inputs: InputValue[],
): { values: InputValue[]; problems: InputProblem[] } {
  const problems: InputProblem[] = []
  const values = table.inputs.map((col, i) => {
    const n = normalizeInput(inputs[i] ?? null, col)
    if (n.problem) problems.push({ code: 'E_DMN_UNIT', message: n.problem, column: i })
    return n.value
  })
  return { values, problems }
}

/**
 * The rows whose every input test passes, in row order. Invalid rows never match. A raw table
 * needs the cell parser (`parseTableCell` from `@tricc/core/lang`).
 */
export function matchingRows(compiled: CompiledTable, inputs: InputValue[]): number[]
export function matchingRows(
  table: DecisionTable,
  inputs: InputValue[],
  cells: CellParser,
): number[]
export function matchingRows(
  table: DecisionTable | CompiledTable,
  inputs: InputValue[],
  cells?: CellParser,
): number[] {
  const compiled = 'rows' in table ? table : compileTable(table, cells)
  const { values } = normalizeInputs(compiled.table, inputs)
  const out: number[] = []
  compiled.rows.forEach((row, index) => {
    if (row.tests.every((t, i) => t !== undefined && testCell(t, values[i] ?? null)))
      out.push(index)
  })
  return out
}

export interface TableResult {
  policy: HitPolicy
  /** Every row that matches. */
  matches: number[]
  /** The rows the policy keeps: the first one, or all of them for `rule_order`. */
  kept: number[]
  /**
   * `first` / `unique`: the output values of the kept row (empty when none matches);
   * `rule_order`: the values of each kept row, in row order.
   */
  value: (CellValue | undefined)[] | (CellValue | undefined)[][]
  /** Inputs that could not be read (a unit of another kind); they were tested as empty. */
  inputProblems: InputProblem[]
}

/**
 * The table's result for these inputs (in input order). `policy` overrides the table's, as
 * `DMNFirst` / `DMNList` do at a call. The same semantics as the `tricc_oo` expansion. `cells` is
 * the FEEL cell parser, `parseTableCell` from `@tricc/core/lang`.
 */
export function evaluateTable(
  table: DecisionTable,
  inputs: InputValue[],
  cells: CellParser,
  policy: HitPolicy = table.hitPolicy,
): TableResult {
  const compiled = compileTable(table, cells)
  const matches = matchingRows(compiled, inputs)
  const inputProblems = normalizeInputs(table, inputs).problems
  if (policy === 'rule_order') {
    return {
      policy,
      matches,
      kept: matches,
      value: matches.map((r) => compiled.rows[r]!.outputs),
      inputProblems,
    }
  }
  const first = matches[0]
  return {
    policy,
    matches,
    kept: first === undefined ? [] : [first],
    value: first === undefined ? [] : compiled.rows[first]!.outputs,
    inputProblems,
  }
}
