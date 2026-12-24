/**
 * Dispatch tables and the Output preview (feature/20261224-segments-and-dispatch.md §1–§3,
 * tricc#207 §1–§2.2): a decision table with an `activity` output picks the activity a segment runs.
 *
 * The frontend static evaluator of the snippets RFC (feature/20261028-snippets-tab-and-params.md
 * §7, §14 decision 1) is not built yet. `foldStatic` is only what this preview needs: literals,
 * `Output()`, `HasCapability(name)`, `OutputOption(path)`, `not`, `and`, `or`, `=`, `!=`, `<>` and
 * parentheses. Anything else (patient data, other functions, parameters) does not fold: unknown.
 */
import type { Activity, DecisionTable, Intervention, Project } from '../model/types.js'
import { calledActivities } from '../model/activity-kind.js'
import { compileTable, normalizeInputs } from '../decision-table/evaluate.js'
import { testCell, type CellParser, type InputValue } from '../decision-table/cell.js'
import { bundledStatements } from '../capabilities/bundled.js'
import { projectStatements } from '../capabilities/project.js'
import { resolveStatement, type Statement } from '../capabilities/statement.js'
import {
  RUNTIME_SEGMENT_DISPATCH,
  RUNTIME_SEGMENT_DISPATCH_OUTPUTS,
  pendingMessage,
  type SegmentCode,
} from './pending-lang.js'
import { numberSegments, type SegmentContext } from './segments.js'
import { dispatchTargets, isDispatchTable, targetOfCell } from './targets.js'

// ---------------------------------------------------------------- tables

export { dispatchColumn, dispatchTargets, isDispatchTable, targetOfCell } from './targets.js'

/** The targets of the project's table `tableId`; none when it is not a dispatch table. */
export function projectDispatchTargets(
  project: Pick<Project, 'decisionTables'>,
  tableId: string,
): (string | null)[] {
  const table = project.decisionTables?.[tableId]
  return table && isDispatchTable(table) ? dispatchTargets(table) : []
}

// ---------------------------------------------------------------- outputs

/** What the static functions read for one output being built (tricc#207 §1.3). */
export interface OutputContext {
  /** The statement's `options.key`: `cht`, `cht_hf`, `fhir`, … (`Output()`). */
  key: string
  strategy: string
  /** `features`, `retrieval_contexts` and `populate_contexts` (`HasCapability()`). */
  capabilities: Set<string>
  /** `outputs.<key>` after the defaults of the statement's options schema (`OutputOption()`). */
  options: Record<string, unknown>
}

interface StatementWithOptions extends Statement {
  options?: {
    key?: string
    schema?: { properties?: Record<string, { default?: unknown }> }
  }
}

/**
 * One context per output the project can build: its loaded statements, then the bundled ones for
 * the other outputs. `runtime_segment_dispatch` is added for FHIR and OpenSRP until the statements
 * that declare it are published (pending-lang.ts).
 */
export function outputContexts(project: Project): OutputContext[] {
  const all = new Map<string, Statement>()
  for (const s of bundledStatements()) all.set(s.id, s)
  for (const [id, s] of projectStatements(project).loaded) all.set(id, s)
  const byKey = new Map<string, OutputContext>()
  for (const statement of all.values()) {
    const s = statement as StatementWithOptions
    const key = s.options?.key
    if (!key || byKey.has(key)) continue
    let capabilities: Set<string>
    try {
      const r = resolveStatement(s.id, all)
      capabilities = new Set([...r.features, ...r.retrieval_contexts, ...r.populate_contexts])
    } catch {
      // An unresolvable `extends`: the statement's own lists.
      capabilities = new Set([
        ...(s.features ?? []),
        ...(s.retrieval_contexts ?? []),
        ...(s.populate_contexts ?? []),
      ])
    }
    if (RUNTIME_SEGMENT_DISPATCH_OUTPUTS.includes(key)) capabilities.add(RUNTIME_SEGMENT_DISPATCH)
    const defaults = Object.fromEntries(
      Object.entries(s.options?.schema?.properties ?? {})
        .filter(([, p]) => p.default !== undefined)
        .map(([name, p]) => [name, structuredClone(p.default)]),
    )
    byKey.set(key, {
      key,
      strategy: s.strategy,
      capabilities,
      options: { ...defaults, ...(project.outputs?.[key] ?? {}) },
    })
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key))
}

// ---------------------------------------------------------------- folding

/** A folded value; `undefined` means the expression does not fold (known at run time only). */
export type StaticValue = string | number | boolean | null | undefined

type Token = { kind: 'str' | 'num' | 'id' | 'op' | 'quoted'; text: string }

function tokenize(text: string): Token[] | undefined {
  const out: Token[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (/\s/.test(c)) i++
    else if (c === "'" || c === '"') {
      let j = i + 1
      let value = ''
      while (j < text.length && text[j] !== c) {
        if (text[j] === '\\' && j + 1 < text.length) j++
        value += text[j]
        j++
      }
      if (j >= text.length) return undefined
      out.push({ kind: c === "'" ? 'str' : 'quoted', text: value })
      i = j + 1
    } else if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(text.slice(i))!
      out.push({ kind: 'num', text: m[0] })
      i += m[0].length
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(text.slice(i))!
      out.push({ kind: 'id', text: m[0] })
      i += m[0].length
    } else {
      const two = text.slice(i, i + 2)
      if (two === '!=' || two === '<>') {
        out.push({ kind: 'op', text: '!=' })
        i += 2
      } else if ('()=,{}'.includes(c)) {
        out.push({ kind: 'op', text: c })
        i++
      } else return undefined
    }
  }
  return out
}

/** A value that is not a constant: the rest of the expression still parses, the result is unknown. */
const UNKNOWN = Symbol('unknown')
type V = Exclude<StaticValue, undefined> | typeof UNKNOWN

/**
 * Fold an expression for one output. `undefined` when it does not fold: it reads patient data, or
 * uses a construct this preview does not evaluate.
 */
export function foldStatic(text: string, output: OutputContext): StaticValue {
  const tokens = tokenize(text)
  if (!tokens || tokens.length === 0) return undefined
  let pos = 0
  const peek = () => tokens[pos]
  const isWord = (word: string) =>
    peek()?.kind === 'id' && peek()!.text.toLowerCase() === word.toLowerCase()
  const isOp = (op: string) => peek()?.kind === 'op' && peek()!.text === op
  let failed = false
  const fail = (): V => {
    failed = true
    return UNKNOWN
  }

  const or = (): V => {
    let left = and()
    while (isWord('or')) {
      pos++
      const right = and()
      left =
        left === true || right === true ? true : left === false && right === false ? false : UNKNOWN
    }
    return left
  }
  const and = (): V => {
    let left = not()
    while (isWord('and')) {
      pos++
      const right = not()
      left =
        left === false || right === false ? false : left === true && right === true ? true : UNKNOWN
    }
    return left
  }
  const not = (): V => {
    if (isWord('not')) {
      pos++
      const v = not()
      return v === UNKNOWN ? UNKNOWN : typeof v === 'boolean' ? !v : fail()
    }
    return compare()
  }
  const compare = (): V => {
    const left = primary()
    if (isOp('=') || isOp('!=')) {
      const op = peek()!.text
      pos++
      const right = primary()
      if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN
      return op === '=' ? left === right : left !== right
    }
    return left
  }
  const args = (): V[] => {
    const out: V[] = []
    if (!isOp('(')) return (fail(), out)
    pos++
    if (isOp(')')) {
      pos++
      return out
    }
    for (;;) {
      out.push(or())
      if (isOp(',')) pos++
      else if (isOp(')')) {
        pos++
        return out
      } else return (fail(), out)
    }
  }
  const primary = (): V => {
    const t = peek()
    if (!t) return fail()
    if (t.kind === 'op' && t.text === '(') {
      pos++
      const v = or()
      if (!isOp(')')) return fail()
      pos++
      return v
    }
    if (t.kind === 'str') return (pos++, t.text)
    if (t.kind === 'num') return (pos++, Number(t.text))
    // A quoted identifier is a concept or a definition: patient data.
    if (t.kind === 'quoted') return (pos++, UNKNOWN)
    if (t.kind === 'id') {
      pos++
      const word = t.text.toLowerCase()
      if (word === 'true') return true
      if (word === 'false') return false
      if (word === 'null') return null
      if (!isOp('(')) return UNKNOWN
      const values = args()
      if (t.text === 'Output' && values.length === 0) return output.key
      if (t.text === 'HasCapability' && values.length === 1) {
        const name = values[0]
        return typeof name === 'string' ? output.capabilities.has(name) : UNKNOWN
      }
      if (t.text === 'OutputOption' && values.length === 1) {
        const path = values[0]
        if (typeof path !== 'string') return UNKNOWN
        const v = path
          .split('.')
          .reduce<unknown>(
            (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
            output.options,
          )
        return v === undefined || v === null
          ? null
          : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
            ? v
            : UNKNOWN
      }
      return UNKNOWN
    }
    return fail()
  }

  const value = or()
  if (failed || pos !== tokens.length || value === UNKNOWN) return undefined
  return value
}

// ---------------------------------------------------------------- resolution (C1, C8)

/** The kinds of a resolution (tricc_oo `resolve_entry`, contract C1, C8). */
export type DispatchKind = 'static' | 'onoff' | 'switch' | 'first'

/** A row left after folding for one output, in row order. */
export interface DispatchRowLeft {
  row: number
  /** `null`: the row calls nothing. */
  target: string | null
  /** Some input of the row is tested at run time (patient data). */
  conditional: boolean
  /** The row's `args.<param>` values (empty cells left out). */
  args: Record<string, string>
}

/** A target the output builds, and whether a run-time condition starts its segment. */
export interface DispatchBuilt {
  target: string
  conditional: boolean
  args: Record<string, string>
}

/**
 * What a dispatch entry gives one output (tricc_oo `DispatchResolution`):
 * - `static`: one target or nothing (`targets` empty), known at export;
 * - `onoff`: one target or nothing, chosen by patient data: its row condition starts the segment,
 *   on every output (C1);
 * - `switch`: 2+ targets chosen by patient data, the output has `runtime_segment_dispatch`;
 * - `first`: the same without it, the first row left (which may be `null`), `W_DISPATCH_FIRST`;
 * - `error`: `code` (`E_CALL_ARG_UNKNOWN`, `E_DISPATCH_INPUT_UNBOUND`, `E_DISPATCH_HIT_POLICY`,
 *   `E_DISPATCH_NO_MATCH`) and its rendered `message`.
 */
export type DispatchResolution =
  | { kind: DispatchKind; targets: DispatchBuilt[]; rows: DispatchRowLeft[] }
  | { kind: 'error'; code: string; message: string; targets: []; rows: DispatchRowLeft[] }

/** The value of a case's `expected` in `dispatch_vectors.json`. */
export function expectedOf(r: DispatchResolution): Record<string, unknown> {
  if (r.kind === 'error') return { kind: 'error', code: r.code }
  if (r.kind === 'switch') return { kind: 'switch', targets: r.targets.map((t) => t.target) }
  const out: Record<string, unknown> = { kind: r.kind, target: r.targets[0]?.target ?? null }
  if (r.kind === 'first') out['warning'] = 'W_DISPATCH_FIRST'
  return out
}

/** An input as bound for resolution: CQL text, or the column's concept (patient data). */
type Bound = { text: string } | { concept: string }

/**
 * Bind the table's inputs by name (tricc_oo `bind_dispatch_inputs`): a bound input takes its
 * expression (an explicit `null` is a bound null), an unbound one its column's concept. Names
 * match exactly, case included (C11). A name that is no input is `E_CALL_ARG_UNKNOWN`; an unbound
 * input whose column has no concept is `E_DISPATCH_INPUT_UNBOUND` (C7).
 */
export function bindDispatchInputs(
  table: DecisionTable,
  inputs: Record<string, string | null> | undefined,
  where = 'dispatch',
): { bound: Bound[] } | { code: string; message: string; input: string } {
  const names = table.inputs.map((c) => c.name)
  for (const key of Object.keys(inputs ?? {})) {
    if (!names.includes(key))
      return {
        code: 'E_CALL_ARG_UNKNOWN',
        input: key,
        message: `${where}: table '${table.id}' has no input '${key}' (inputs: ${names.join(', ') || 'none'}).`,
      }
  }
  const bound: Bound[] = []
  for (const column of table.inputs) {
    if (inputs && Object.prototype.hasOwnProperty.call(inputs, column.name)) {
      const v = inputs[column.name]
      bound.push({ text: v === null || v === undefined ? 'null' : v })
    } else if (column.concept) bound.push({ concept: column.concept })
    else
      return {
        code: 'E_DISPATCH_INPUT_UNBOUND',
        input: column.name,
        message: pendingMessage('E_DISPATCH_INPUT_UNBOUND', {
          where,
          input: column.name,
          table: table.id,
        }),
      }
  }
  return { bound }
}

/** The `args.<param>` columns of a table: param name → index in `outputs`. */
export function argsColumns(table: DecisionTable): Record<string, number> {
  const out: Record<string, number> = {}
  table.outputs.forEach((c, j) => {
    if (c.name.startsWith('args.')) out[c.name.slice('args.'.length)] = j
  })
  return out
}

/** The hit policies a dispatch table may have (C13). */
export function isDispatchHitPolicy(policy: string): boolean {
  return policy === 'unique' || policy === 'first'
}

/**
 * Resolve a dispatch entry for one output: the reference algorithm of tricc_oo `resolve_entry`
 * (contract C1, C8; checked against `fixtures/dispatch_vectors.json`).
 *
 * 1. The inputs are bound by name and folded for the output; the rows left are kept in order
 *    (under `first`, up to the first one that always holds).
 * 2. A target in `unavailable` (its applicability folds to false for the output) counts as `null`.
 * 3. No row left: `on_no_match: error` (the default) is `E_DISPATCH_NO_MATCH`; `skip` calls nothing.
 * 4. Each row's run-time condition is made exclusive under `first` (not any earlier row).
 * 5. No real target: `static` null. One: `static` when it always runs, else `onoff`. Two or more:
 *    `switch` with `runtime_segment_dispatch`, else `first` (the first row left).
 *
 * `cells` is the FEEL cell parser, `parseTableCell` from `@tricc/core/lang`.
 */
export function resolveEntry(
  table: DecisionTable,
  entryInputs: Record<string, string | null> | undefined,
  output: OutputContext,
  cells: CellParser,
  opts: { runtimeDispatch?: boolean; unavailable?: Iterable<string>; where?: string } = {},
): DispatchResolution {
  const where = opts.where ?? 'dispatch'
  const error = (code: string, message: string): DispatchResolution => ({
    kind: 'error',
    code,
    message,
    targets: [],
    rows: [],
  })
  if (!isDispatchHitPolicy(table.hitPolicy))
    return error(
      'E_DISPATCH_HIT_POLICY',
      pendingMessage('E_DISPATCH_HIT_POLICY', { table: table.id, policy: table.hitPolicy }),
    )
  const binding = bindDispatchInputs(table, entryInputs, where)
  if (!('bound' in binding)) return error(binding.code, binding.message)
  // Fold each input: a literal or null is tested at export, anything else at run time.
  const folded: StaticValue[] = binding.bound.map((b) =>
    'concept' in b ? undefined : foldStatic(b.text, output),
  )
  const known = folded.map((v) => (v === undefined ? null : (v as InputValue)))
  const normalized = normalizeInputs(table, known).values
  const compiled = compileTable(table, cells)
  const at = table.inputs.length + table.outputs.findIndex((c) => c.type === 'activity')
  const args = argsColumns(table)
  const unavailable = new Set(opts.unavailable ?? [])
  const rows: DispatchRowLeft[] = []
  for (let r = 0; r < compiled.rows.length; r++) {
    const tests = compiled.rows[r]!.tests
    if (tests.some((t) => t === undefined)) continue
    let possible = true
    let conditional = false
    tests.forEach((t, i) => {
      if (!possible) return
      if (folded[i] !== undefined) {
        if (!testCell(t!, normalized[i] ?? null)) possible = false
      } else if (t!.kind !== 'any') conditional = true
    })
    if (!possible) continue
    const rule = table.rules[r] ?? []
    const target = targetOfCell(rule[at])
    const rowArgs: Record<string, string> = {}
    for (const [param, j] of Object.entries(args)) {
      const v = rule[table.inputs.length + j]
      if (v !== undefined && v !== '') rowArgs[param] = v
    }
    rows.push({
      row: r,
      target: target !== null && unavailable.has(target) ? null : target,
      conditional,
      args: rowArgs,
    })
    if (!conditional && table.hitPolicy === 'first') break
  }
  if (rows.length === 0) {
    if ((table.onNoMatch ?? 'error') === 'error')
      return error(
        'E_DISPATCH_NO_MATCH',
        pendingMessage('E_DISPATCH_NO_MATCH', { where, table: table.id, output: output.key }),
      )
    return { kind: 'static', targets: [], rows }
  }
  // A row runs unconditionally only when it has no condition and, under `first`, no earlier row has.
  const exclusive: boolean[] = []
  let earlier = false
  for (const row of rows) {
    exclusive.push(row.conditional || (table.hitPolicy === 'first' && earlier))
    if (row.conditional) earlier = true
  }
  const targets = [...new Set(rows.map((r) => r.target).filter((t): t is string => t !== null))]
  if (targets.length === 0) return { kind: 'static', targets: [], rows }
  const built = (target: string): DispatchBuilt => {
    const mine = rows.map((r, i) => ({ r, c: exclusive[i]! })).filter((x) => x.r.target === target)
    return { target, conditional: mine.every((x) => x.c), args: { ...mine[0]!.r.args } }
  }
  if (targets.length === 1) {
    const one = built(targets[0]!)
    return { kind: one.conditional ? 'onoff' : 'static', targets: [one], rows }
  }
  const runtime = opts.runtimeDispatch ?? output.capabilities.has(RUNTIME_SEGMENT_DISPATCH)
  if (runtime) return { kind: 'switch', targets: targets.map(built), rows }
  const first = rows[0]!
  return {
    kind: 'first',
    targets: first.target
      ? [{ target: first.target, conditional: false, args: { ...first.args } }]
      : [],
    rows,
  }
}

// ---------------------------------------------------------------- the Output preview

const STATIC_CALL = /\b(Output|HasCapability|OutputOption)\s*\(/

/**
 * False when the activity's applicability folds to false for the output (tricc_oo `_applicable`):
 * only an expression with a static function call is folded.
 */
export function applicableFor(activity: Activity | undefined, output: OutputContext): boolean {
  const text = activity?.applicability?.expression
  if (!text || !STATIC_CALL.test(text)) return true
  return foldStatic(text, output) !== false
}

/** One segment row as an output builds it. */
export interface SegmentBuild {
  index: number
  number?: number
  /** The activities the row runs for this output (none: skipped). */
  activities: string[]
  /** A run-time condition starts the row's segment (on / off, or each target of a switch). */
  conditional: boolean
  dispatch?: DispatchResolution
}

/** A message of the preview: `W_DISPATCH_FIRST`, `W_DISPATCH_PROVIDES` or a dispatch error. */
export interface PreviewMessage {
  code: string
  index: number
  message: string
}

/** What one output builds of an intervention's segments: per row, and the activities reached. */
export interface InterventionBuild {
  output: string
  rows: SegmentBuild[]
  /** The activities the output builds: the rows' activities and every activity they call. */
  built: Set<string>
  /** Activities some output may build, but this one does not (dimmed in the preview). */
  dropped: string[]
  messages: PreviewMessage[]
}

/** Every activity reached from `roots` through Go to activity and Use block calls. */
export function reachedActivities(
  project: Pick<Project, 'activities'>,
  roots: Iterable<string>,
): Set<string> {
  const seen = new Set<string>()
  const stack = [...roots]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (seen.has(id) || !project.activities[id]) continue
    seen.add(id)
    stack.push(...calledActivities(project.activities[id]!))
  }
  return seen
}

/** The node types whose `name` is a field the activity asks (tricc_oo `_FIELD_TYPES`). */
const FIELD_TYPES = new Set([
  'integer',
  'decimal',
  'quantity',
  'text',
  'date',
  'select_one',
  'select_multiple',
  'select_yesno',
  'calculate',
  'add',
  'count',
  'diagnosis',
  'proposed_diagnosis',
])

/**
 * `W_DISPATCH_PROVIDES` (tricc#207 §2.2, tricc_oo `_warn_provides`): per target of a switch, the
 * concepts the other targets ask (questions and calculates of the activities each reaches) and it
 * does not. Undefined when every target asks the same.
 */
export function dispatchProvides(
  project: Pick<Project, 'activities'>,
  targets: readonly string[],
): string | undefined {
  const asked = new Map<string, Set<string>>()
  for (const t of targets) {
    const names = new Set<string>()
    for (const id of reachedActivities(project, [t]))
      for (const n of Object.values(project.activities[id]!.nodes))
        if (FIELD_TYPES.has(n.type) && n.name) names.add(n.name)
    asked.set(t, names)
  }
  const parts: string[] = []
  for (const t of targets) {
    const others = new Set(targets.filter((o) => o !== t).flatMap((o) => [...asked.get(o)!]))
    const gap = [...others].filter((n) => !asked.get(t)!.has(n)).sort()
    if (gap.length > 0) parts.push(`${t}: ${gap.join(', ')}`)
  }
  return parts.length > 0 ? parts.join('; ') : undefined
}

/**
 * The Output preview of an intervention (tricc_oo `plan_segments`): each segment row resolved for
 * `output` with `resolveEntry`, activities whose applicability folds to false left out, and the
 * activities the rows reach.
 */
export function buildForOutput(
  project: Project,
  intervention: Pick<Intervention, 'id' | 'segments' | 'activities'>,
  output: OutputContext,
  cells: CellParser,
): InterventionBuild {
  const ctx: SegmentContext = project
  const rows: SegmentBuild[] = []
  const messages: PreviewMessage[] = []
  const extra = intervention.activities.map((r) => r.ref)
  const roots = new Set<string>(extra)
  const possible = new Set<string>(extra)
  const add = (code: SegmentCode, index: number, values: Record<string, string | number>) =>
    messages.push({ code, index, message: pendingMessage(code, values) })
  for (const s of numberSegments(intervention.segments ?? [], ctx)) {
    const where = `intervention '${intervention.id}' segment ${s.index + 1}`
    const row: SegmentBuild = {
      index: s.index,
      ...(s.number !== undefined ? { number: s.number } : {}),
      activities: [],
      conditional: false,
    }
    const { entry } = s
    if (entry.activity) {
      possible.add(entry.activity)
      if (applicableFor(project.activities[entry.activity], output)) {
        row.activities = [entry.activity]
        roots.add(entry.activity)
      }
    } else if (entry.dispatch) {
      const table = project.decisionTables?.[entry.dispatch]
      if (table && isDispatchTable(table)) {
        const all = dispatchTargets(table).filter((t): t is string => t !== null)
        for (const t of all) possible.add(t)
        const unavailable = all.filter((t) => !applicableFor(project.activities[t], output))
        const r = resolveEntry(table, entry.inputs, output, cells, { unavailable, where })
        row.dispatch = r
        row.activities = r.targets.map((t) => t.target)
        row.conditional = r.targets.some((t) => t.conditional)
        for (const t of row.activities) roots.add(t)
        if (r.kind === 'error') messages.push({ code: r.code, index: s.index, message: r.message })
        if (r.kind === 'first') {
          const first = r.rows[0]!
          add('W_DISPATCH_FIRST', s.index, {
            output: output.key,
            where,
            rows: r.rows.map((x) => x.row + 1).join(', '),
            table: table.id,
            row: first.row + 1,
            target: first.target ?? 'null',
          })
        }
        if (r.kind === 'switch') {
          const missing = dispatchProvides(project, row.activities)
          if (missing)
            add('W_DISPATCH_PROVIDES', s.index, {
              output: output.key,
              where,
              table: table.id,
              missing,
            })
        }
      }
    }
    rows.push(row)
  }
  const built = reachedActivities(project, roots)
  const all = reachedActivities(project, possible)
  return {
    output: output.key,
    rows,
    built,
    dropped: [...all].filter((id) => !built.has(id)).sort(),
    messages,
  }
}
