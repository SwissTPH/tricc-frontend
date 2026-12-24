import type { TableColumnType } from '../model/types.js'
import type { CellTest, CellParser, ParsedCell } from '../decision-table/cell.js'
import { CellError, parseCell, type CellTest as FeelCellTest } from './feel.js'

/**
 * A decision-table input cell, parsed on the shared FEEL grammar: what `compileTable`,
 * `tableProblems`, `evaluateTable` and `validateTables` take as their cell parser
 * (fix/20261204-lazy-antlr.md). Errors are returned as `E_DMN_CELL` / `E_DMN_TYPE`, not thrown.
 */
export const parseTableCell: CellParser = (text: string, type: TableColumnType): ParsedCell => {
  try {
    // A quantity's cells are numbers in the column unit: the FEEL grammar reads them as decimals.
    // An `activity` column holds ids: read as text (it is an output; an input one is reported).
    const cellType = type === 'quantity' ? 'decimal' : type === 'activity' ? 'string' : type
    return { ok: true, test: fromFeel(parseCell(text, cellType)) }
  } catch (e) {
    if (e instanceof CellError) return { ok: false, error: { code: e.code, message: e.message } }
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
