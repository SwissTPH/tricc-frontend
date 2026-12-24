import { dispatchColumn, dispatchTargets, isDispatchTable } from '../segments/dispatch.js'
import { pendingMessage } from '../segments/pending-lang.js'
import { activityKind } from '../model/activity-kind.js'
import { effectiveParams } from '../params/effective.js'
import type { DecisionTable, Project } from '../model/types.js'
import { projectExpressions } from '../terminology/retrieval.js'
import { projectRetrievalCodes } from '../terminology/retrieval-library.js'
import {
  bindTableCall,
  boundArguments,
  callPolicy,
  callResultType,
  tableCalls,
  type TableCall,
} from '../decision-table/calls.js'
import { argumentUnit, nameUnit, type ValueUnit } from '../units/quantities.js'
import { convert, validateUnit } from '../units/ucum.js'
import { tableProblems } from '../decision-table/evaluate.js'
import type { CellParser } from '../decision-table/cell.js'
import { issue, type Issue, type IssueLocation } from './types.js'

/**
 * Decision tables and the calls to them (feature/20261120-decision-table-editor.md §2). Rule
 * ids are the `tricc_oo` codes, so both tools name a problem the same way. Input cells are
 * checked only with `cells`, the FEEL parser from `@tricc/core/lang` (`parseTableCell`), as CQL
 * is only parsed with `lang`: without it there is no `E_DMN_CELL`, `E_DMN_TYPE` or `E_DMN_OVERLAP`.
 */
export function validateTables(project: Project, cells?: CellParser): Issue[] {
  const issues: Issue[] = []
  const tables = project.decisionTables ?? {}
  const calls = projectExpressions(project).flatMap((site) =>
    tableCalls(site.text, project.aliases).map((call) => ({ site, call })),
  )

  for (const { site, call } of calls) {
    const where: IssueLocation = {
      ...(site.activityId ? { activityId: site.activityId } : {}),
      ...(site.nodeId ? { nodeId: site.nodeId } : {}),
      ...(site.edgeId ? { edgeId: site.edgeId } : {}),
      ...(site.interventionId ? { interventionId: site.interventionId } : {}),
      field: site.field,
    }
    issues.push(...callIssues(call, tables, where, site.text, project))
  }

  const callsByTable = new Map<string, typeof calls>()
  for (const c of calls) {
    const id = c.call.table
    if (id === undefined) continue
    const list = callsByTable.get(id)
    if (list) list.push(c)
    else callsByTable.set(id, [c])
  }
  // Built once for every table: both scan the whole project.
  const retrievals = projectRetrievalCodes(project)
  const conceptNames = conceptNameSet(project)

  for (const id of Object.keys(tables).sort()) {
    const table = tables[id]!
    const used = callsByTable.get(id) ?? []
    const listed = used.some((c) => c.call.function === 'DMNList')
    for (const p of tableProblems(table, {
      ...(cells ? { cells } : {}),
      listValues: table.hitPolicy === 'rule_order' || listed,
    })) {
      issues.push(
        issue(p.code, 'error', `Table "${id}": ${p.message}`, {
          tableId: id,
          ...(p.row !== undefined ? { row: p.row } : {}),
          ...(p.column !== undefined ? { column: p.column } : {}),
        }),
      )
    }
    issues.push(...columnIssues(project, table, retrievals, conceptNames))
    if (isDispatchTable(table)) {
      issues.push(...dispatchTableIssues(project, table))
      continue
    }
    if (used.length === 0) {
      issues.push(
        issue(
          'dmn.unused',
          'warning',
          `No expression calls the table "${id}", so it changes nothing in the forms. Call it with DMN('${id}', …), or delete it.`,
          { tableId: id },
        ),
      )
    }
  }
  return issues
}

/** The problems of the table calls in one expression, for the expression field. */
export function expressionTableIssues(
  project: Project,
  text: string,
  where: IssueLocation = {},
): Issue[] {
  const tables = project.decisionTables ?? {}
  return tableCalls(text, project.aliases).flatMap((call) =>
    callIssues(call, tables, { ...where, range: [call.start, call.end] }, text, project),
  )
}

/** Functions that take a list: a call there must give a list, and a list goes nowhere else. */
const LIST_FUNCTIONS =
  /(?:^|[^\w.])(Count|exists|Sum|Min|Max|Avg|Median|Mode|AllTrue|AnyTrue|First|Last|flatten|distinct|Length|IndexOf|Combine|singleton\s+from)\s*\(\s*$/
const OPERATOR_BEFORE = /(?:[<>=!~+\-*/]|\b(?:and|or|xor|implies|div|mod))\s*$/
const OPERATOR_AFTER = /^\s*(?:[<>=!~+\-*/]|(?:and|or|xor|implies|div|mod|in)\b)/

/**
 * Where the policy's result type clashes with its place: a list (`rule_order`, `DMNList`)
 * compared or added like one value, or one value handed to a list function.
 */
function resultTypeIssue(call: TableCall, table: DecisionTable, text: string): string | undefined {
  const list = callPolicy(call, table) === 'rule_order'
  const before = text.slice(0, call.start)
  const after = text.slice(call.end)
  const inList = LIST_FUNCTIONS.test(before)
  if (list && !inList && (OPERATOR_BEFORE.test(before) || OPERATOR_AFTER.test(after))) {
    return `${call.name}('${table.id}', …) gives a list (every matching row), so it cannot be compared or added as one value. Use Count(…), exists(…), Sum(…) or First(…) on it, or DMNFirst for one value.`
  }
  if (!list && inList) {
    const fn = LIST_FUNCTIONS.exec(before)?.[1]
    return `${call.name}('${table.id}', …) gives one value (hit policy "${table.hitPolicy}"), and ${fn} takes a list. Use DMNList for every matching row.`
  }
  return undefined
}

function callIssues(
  call: TableCall,
  tables: Record<string, DecisionTable>,
  where: IssueLocation,
  text: string,
  project: Project,
): Issue[] {
  if (!call.table) {
    return [
      issue(
        'E_DMN_TABLE_NOT_STATIC',
        'error',
        `${call.name}: the table must be written as a name in quotes, such as ${call.name}('diazepam', …), so the export can build it into the form.`,
        where,
      ),
    ]
  }
  const table = tables[call.table]
  if (table && isDispatchTable(table)) {
    return [
      issue(
        'E_DISPATCH_TABLE_IN_EXPRESSION',
        'error',
        pendingMessage('E_DISPATCH_TABLE_IN_EXPRESSION', { call: call.name, table: table.id }),
        where,
      ),
    ]
  }
  if (!table) {
    return [
      issue(
        'E_DMN_TABLE_UNKNOWN',
        'error',
        `${call.name}: there is no table "${call.table}". Check the name, or add the table to the project.`,
        where,
      ),
    ]
  }
  const out: Issue[] = []
  if (call.output && !table.outputs.some((o) => o.name === call.output)) {
    out.push(
      issue(
        'E_DMN_TABLE_UNKNOWN',
        'error',
        `${call.name}: the table "${table.id}" has no output "${call.output}". Its outputs are ${table.outputs.map((o) => o.name).join(', ') || 'none'}.`,
        where,
      ),
    )
  }
  if (call.alias) {
    for (const name of call.alias.args) {
      if (name === 'table' || table.inputs.some((c) => c.name === name)) continue
      out.push(
        issue(
          'E_ALIAS_UNKNOWN_INPUT',
          'error',
          `${call.name} passes "${name}", but the table "${table.id}" has no input of that name. Rename the input, or change the alias.`,
          where,
        ),
      )
    }
  }
  for (const p of bindTableCall(call, table).problems) {
    // An alias naming an input the table lacks is reported once, above.
    if (p.code !== 'E_ALIAS_UNKNOWN_INPUT') out.push(issue(p.code, 'error', p.message, where))
  }
  const mismatch = resultTypeIssue(call, table, text) ?? quantityResultIssue(call, table, text)
  if (mismatch) out.push(issue('E_DMN_TYPE', 'error', mismatch, where))
  const bound = boundArguments(call, table)
  table.inputs.forEach((col, i) => {
    if (bound[i] === 'null') return
    if (col.type === 'quantity' && col.unit && validateUnit(col.unit).valid) {
      const given = bound[i] !== undefined && bound[i] !== ''
      const value = given
        ? argumentUnit(project, bound[i]!)
        : col.concept
          ? nameUnit(project, col.concept)
          : ({ kind: 'unknown' } as const)
      const problem = argumentUnitIssue(call, table, col.name, col.unit, value, where)
      if (problem) out.push(problem)
    }
    if (bound[i] !== undefined && bound[i] !== '') return
    if (col.concept || col.retrievals?.length) return
    out.push(
      issue(
        'E_CALL_ARITY',
        'error',
        `${call.name}('${table.id}', …) gives no value for "${col.name}", and that input has no concept or retrieval to read it from. Pass the value, or pick a concept for the column.`,
        where,
      ),
    )
  })
  return out
}

/**
 * A value given to a quantity column: same unit or convertible is fine (the export converts);
 * another kind is `E_DMN_UNIT`; a plain number is read in the column unit (warning).
 */
function argumentUnitIssue(
  call: TableCall,
  table: DecisionTable,
  column: string,
  unit: string,
  value: ValueUnit,
  where: IssueLocation,
): Issue | undefined {
  if (value.kind === 'quantity') {
    const c = convert(1, value.unit, unit)
    if (c.ok) return undefined
    return issue(
      'E_DMN_UNIT',
      'error',
      `${call.name}('${table.id}', …): "${column}" is in ${unit}, and ${value.source} is in ${value.unit}. ${c.message}`,
      where,
    )
  }
  if (value.kind === 'number') {
    return issue(
      'dmn.unit_assumed',
      'warning',
      `${call.name}('${table.id}', …): ${value.source} is a plain number, read as ${unit} for "${column}". Give it a unit (a quantity question, or ${value.source} '${unit}') if it may be in another one.`,
      where,
    )
  }
  return undefined
}

const NUMBER_AFTER = /^\s*(?:<=|>=|!=|<|>|=|~|\+|-)\s*-?\d+(?:\.\d+)?(?!\s*'|\d)/
const NUMBER_BEFORE = /(?:^|[^\w.'])-?\d+(?:\.\d+)?\s*(?:<=|>=|!=|<|>|=|~|\+|-)\s*$/

/** A `Quantity` result compared with, or added to, a plain number. */
function quantityResultIssue(call: TableCall, table: DecisionTable, text: string) {
  const result = callResultType(call, table)
  if (result.list || !result.unit) return undefined
  const before = text.slice(0, call.start)
  const after = text.slice(call.end)
  if (!NUMBER_AFTER.test(after) && !NUMBER_BEFORE.test(before)) return undefined
  return `${call.name}('${table.id}', …) gives a Quantity in ${result.unit}; compare it with a quantity such as 1 '${result.unit}', not a plain number.`
}

function columnIssues(
  project: Project,
  table: DecisionTable,
  retrievals: ReadonlySet<string>,
  conceptNames: ReadonlySet<string>,
): Issue[] {
  const out: Issue[] = []
  const at = (column: number): IssueLocation => ({ tableId: table.id, column })
  // A dispatch table may have no inputs: its first row always matches (tricc#207 §1.1).
  if ((table.inputs.length === 0 && !isDispatchTable(table)) || table.outputs.length === 0) {
    out.push(
      issue(
        'E_DMN_SHAPE',
        'error',
        `Table "${table.id}" needs at least one input and one output column.`,
        { tableId: table.id },
      ),
    )
  }
  const seen = new Set<string>()
  ;[...table.inputs, ...table.outputs].forEach((col, i) => {
    if (seen.has(col.name)) {
      out.push(
        issue(
          'E_DMN_SHAPE',
          'error',
          `Table "${table.id}" has two columns named "${col.name}". Each column needs its own name.`,
          at(i),
        ),
      )
    }
    seen.add(col.name)
    if (col.type === 'activity' && i < table.inputs.length) {
      out.push(
        issue(
          'E_DMN_TYPE',
          'error',
          `Table "${table.id}", input "${col.name}": an activity column is an output (the target of a dispatch).`,
          at(i),
        ),
      )
    }
    if (col.type === 'quantity' && col.unit && col.concept && validateUnit(col.unit).valid) {
      const value = nameUnit(project, col.concept)
      if (value.kind === 'quantity' && !convert(1, value.unit, col.unit).ok) {
        out.push(
          issue(
            'E_DMN_UNIT',
            'error',
            `Table "${table.id}", column "${col.name}" is in ${col.unit}, but its concept "${col.concept}" is in ${value.unit}, which measures something else. Pick another concept, or change the unit.`,
            at(i),
          ),
        )
      }
    }
    const unknown = (col.retrievals ?? []).filter((r) => !retrievals.has(r))
    if (unknown.length) {
      out.push(
        issue(
          'E_PARAM_RETRIEVAL_UNKNOWN',
          'error',
          `Table "${table.id}", column "${col.name}": ${unknown.join(', ')} ${unknown.length === 1 ? 'is not a retrieval' : 'are not retrievals'} of the project. Add ${unknown.length === 1 ? 'it' : 'them'} on the Logic tab, or remove ${unknown.length === 1 ? 'it' : 'them'} from the column.`,
          at(i),
        ),
      )
    }
    if (col.concept && !conceptNames.has(col.concept)) {
      out.push(
        issue(
          'E_DMN_CONCEPT',
          'error',
          `Table "${table.id}", column "${col.name}": "${col.concept}" is not in any dictionary, and no question or calculation has that name. Pick another concept, or clear it.`,
          at(i),
        ),
      )
    }
  })
  return out
}

/**
 * Whether a column concept names something an expression can read: a concept in one of the
 * project's dictionaries, or the name of a question or calculation (`age_in_months`).
 */
export function conceptExists(project: Project, code: string): boolean {
  if (Object.values(project.codeSystems).some((cs) => code in cs.concepts)) return true
  return Object.values(project.activities).some((a) =>
    Object.values(a.nodes).some((n) => n.name === code),
  )
}

/** Every name `conceptExists` accepts, collected in one pass over the project. */
function conceptNameSet(project: Project): Set<string> {
  const names = new Set<string>()
  for (const cs of Object.values(project.codeSystems)) {
    for (const code of Object.keys(cs.concepts)) names.add(code)
  }
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) if (n.name !== undefined) names.add(n.name)
  }
  return names
}

/**
 * The rules of a dispatch table (tricc#207 §1.1, §3.3, §4.1, §5): `E_DISPATCH_HIT_POLICY`,
 * `E_DISPATCH_TARGET_UNKNOWN`, `E_DISPATCH_KIND` and `E_DISPATCH_ARGS`. Abstract blocks
 * (block-kinds RFC) do not exist yet: `runtime_abstract` must name a building block, and every
 * target must be a block; the kind itself is not checked.
 */
function dispatchTableIssues(project: Project, table: DecisionTable): Issue[] {
  const out: Issue[] = []
  const at: IssueLocation = { tableId: table.id }
  if (table.hitPolicy !== 'unique' && table.hitPolicy !== 'first') {
    out.push(
      issue(
        'E_DISPATCH_HIT_POLICY',
        'error',
        pendingMessage('E_DISPATCH_HIT_POLICY', { table: table.id, policy: table.hitPolicy }),
        { ...at, field: 'hitPolicy' },
      ),
    )
  }
  const column = table.inputs.length + dispatchColumn(table)
  const targets = dispatchTargets(table)
  targets.forEach((target, row) => {
    if (target === null || project.activities[target]) return
    out.push(
      issue(
        'E_DISPATCH_TARGET_UNKNOWN',
        'error',
        pendingMessage('E_DISPATCH_TARGET_UNKNOWN', { table: table.id, row: row + 1, target }),
        { ...at, row, column },
      ),
    )
  })
  const argColumns = table.outputs.filter((c) => c.name.startsWith('args.'))
  const abstract = table.runtimeAbstract
  if (typeof abstract === 'string') {
    const block = project.activities[abstract]
    const kind = (reason: string) =>
      out.push(
        issue(
          'E_DISPATCH_KIND',
          'error',
          pendingMessage('E_DISPATCH_KIND', { table: table.id, reason }),
          {
            ...at,
            field: 'runtime_abstract',
          },
        ),
      )
    if (!block || activityKind(block) !== 'block')
      kind(`runtime_abstract '${abstract}' is not a building block of the project`)
    const notBlocks = [...new Set(targets)].filter(
      (t): t is string =>
        !!t && !!project.activities[t] && activityKind(project.activities[t]!) !== 'block',
    )
    if (notBlocks.length > 0)
      kind(`${notBlocks.join(', ')} ${notBlocks.length === 1 ? 'is' : 'are'} not a block`)
    if (argColumns.length > 0)
      out.push(
        issue(
          'E_DISPATCH_ARGS',
          'error',
          pendingMessage('E_DISPATCH_ARGS', {
            table: table.id,
            reason: `the columns ${argColumns.map((c) => c.name).join(', ')} set arguments per row, which a choice at run time cannot`,
          }),
          at,
        ),
      )
  } else {
    for (const col of argColumns) {
      const name = col.name.slice('args.'.length)
      const without = [...new Set(targets)].filter(
        (t): t is string =>
          !!t &&
          !!project.activities[t] &&
          !effectiveParams(project, t).some((p) => p.name === name),
      )
      if (without.length === 0) continue
      out.push(
        issue(
          'E_DISPATCH_ARGS',
          'error',
          pendingMessage('E_DISPATCH_ARGS', {
            table: table.id,
            reason: `${without.join(', ')} ${without.length === 1 ? 'does' : 'do'} not declare the setting '${name}'`,
          }),
          { ...at, column: table.inputs.length + table.outputs.indexOf(col) },
        ),
      )
    }
  }
  return out
}
