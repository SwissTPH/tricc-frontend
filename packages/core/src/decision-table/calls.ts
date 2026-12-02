import type { DecisionTable, FunctionAlias, HitPolicy, Project } from '../model/types.js'
import { effectiveAliases } from './file.js'
import { projectExpressions, type ExpressionSite } from '../terminology/retrieval.js'
import {
  bindArguments,
  E_CALL_ARG_UNKNOWN,
  E_CALL_ARITY,
  maskStrings,
  matchingParen,
  splitArgs,
  splitNamed,
  type CallBinding,
} from '../lang/call-binding.js'

/** The table functions. `DMN` uses the table's hit policy; the others force one. */
export const TABLE_FUNCTIONS = ['DMN', 'DMNFirst', 'DMNList'] as const
export type TableFunction = (typeof TABLE_FUNCTIONS)[number]

/** One call to a table in an expression. */
export interface TableCall {
  /** The name as written: `DMN`, `DMNList`, or an alias. */
  name: string
  function: TableFunction
  /** Set when the call goes through an alias. */
  alias?: FunctionAlias
  /** Offsets of the name and of the closing parenthesis (exclusive end). */
  start: number
  end: number
  /** Argument texts, trimmed. The first is the table (a string literal for a static call). */
  args: string[]
  /** The table id from a string literal first argument; `t.output` names an output. */
  table?: string
  output?: string
}

/** The policy a call uses. */
export function callPolicy(call: Pick<TableCall, 'function'>, table: DecisionTable): HitPolicy {
  if (call.function === 'DMNFirst') return 'first'
  if (call.function === 'DMNList') return 'rule_order'
  return table.hitPolicy
}

const CQL_TYPES: Record<string, string> = {
  string: 'String',
  integer: 'Integer',
  decimal: 'Decimal',
  boolean: 'Boolean',
  quantity: 'Quantity',
}

/**
 * The CQL type of a call's result: the output column's type (`Quantity` for a quantity
 * column), as a `List<…>` when the policy keeps every matching row.
 */
export function callResultType(call: Pick<TableCall, 'function' | 'output'>, table: DecisionTable) {
  const column = call.output ? table.outputs.find((o) => o.name === call.output) : table.outputs[0]
  const one = column ? (CQL_TYPES[column.type] ?? 'String') : 'String'
  const list = callPolicy(call, table) === 'rule_order'
  return {
    type: list ? `List<${one}>` : one,
    list,
    ...(column?.type === 'quantity' && column.unit ? { unit: column.unit } : {}),
  }
}

/** Every table call in an expression, outermost first. Calls inside arguments are found too. */
export function tableCalls(
  text: string | undefined,
  aliases?: Record<string, FunctionAlias>,
): TableCall[] {
  if (!text) return []
  const known = effectiveAliases(aliases)
  const names = [...TABLE_FUNCTIONS, ...Object.keys(known)]
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(?<![\\w."'])(${names.join('|')})\\s*\\(`, 'g')
  const masked = maskStrings(text)
  const calls: TableCall[] = []
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    const name = m[1]!
    const open = m.index + m[0].length - 1
    const close = matchingParen(masked, open)
    if (close < 0) continue
    const args = splitArgs(text, masked, open + 1, close)
    const alias = (TABLE_FUNCTIONS as readonly string[]).includes(name) ? undefined : known[name]
    const call: TableCall = {
      name,
      function: alias ? alias.function : (name as TableFunction),
      start: m.index,
      end: close + 1,
      args,
    }
    if (alias) call.alias = alias
    const tableIndex = alias ? Math.max(alias.args.indexOf('table'), 0) : 0
    const literal = /^'([^']*)'$/.exec(args[tableIndex] ?? '')
    if (literal) {
      const [id, output] = literal[1]!.split('.', 2)
      if (id) call.table = id
      if (output) call.output = output
    }
    calls.push(call)
  }
  return calls
}

/**
 * The arguments bound to each input column, in column order: the text passed, `null`, or
 * `undefined` where left out. Positional arguments, then a trailing `Tuple{ input: value }`.
 */
export function boundArguments(call: TableCall, table: DecisionTable): (string | undefined)[] {
  return bindTableCall(call, table).values.map((v) =>
    v.kind === 'passed' ? v.text : v.kind === 'null' ? 'null' : undefined,
  )
}

/**
 * Bind a call's arguments to the table inputs as the engine does
 * (`tricc_oo/converters/decision_table.py` `bind_table_call`): an alias passes its arguments by
 * input name, `DMN('t', …)` by position; a trailing `Tuple{…}` names the rest.
 */
export function bindTableCall(call: TableCall, table: DecisionTable): CallBinding {
  const { positional, named } = splitNamed(call.args)
  const inputs = table.inputs.map((c) => c.name)
  const owner = `the table "${table.id}"`
  if (!call.alias) return bindArguments(call.name, inputs, positional.slice(1), named, owner)
  const aliasArgs = call.alias.args
  const tableAt = Math.max(aliasArgs.indexOf('table'), 0)
  const byName: [string, string][] = []
  positional.forEach((text, i) => {
    if (i === tableAt || i >= aliasArgs.length) return
    byName.push([aliasArgs[i]!, text])
  })
  const binding = bindArguments(call.name, inputs, [], [...byName, ...named], owner, (name) =>
    byName.some(([n]) => n === name) ? 'E_ALIAS_UNKNOWN_INPUT' : E_CALL_ARG_UNKNOWN,
  )
  if (positional.length > aliasArgs.length) {
    binding.problems.unshift({
      code: E_CALL_ARITY,
      message: `${call.name} takes ${aliasArgs.length} arguments (${aliasArgs.join(', ')}); this call has ${positional.length}.`,
    })
  }
  return binding
}

/** The expressions that call a table, with where they are. */
export function tableUsage(project: Project, tableId: string): ExpressionSite[] {
  return projectExpressions(project).filter((s) =>
    tableCalls(s.text, project.aliases).some((c) => c.table === tableId),
  )
}
