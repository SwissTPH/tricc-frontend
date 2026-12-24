/**
 * Dispatch tables and the Output preview (feature/20261224-segments-and-dispatch.md §1–§3,
 * tricc#207 §1–§2.2): a decision table with an `activity` output picks the activity a segment runs.
 *
 * The frontend static evaluator of the snippets RFC (feature/20261028-snippets-tab-and-params.md
 * §7, §14 decision 1) is not built yet. `foldStatic` is only what this preview needs: literals,
 * `Output()`, `HasCapability(name)`, `OutputOption(path)`, `not`, `and`, `or`, `=`, `!=`, `<>` and
 * parentheses. Anything else (patient data, other functions, parameters) does not fold: unknown.
 */
import type { DecisionTable, Project, SegmentEntry } from '../model/types.js'
import { calledActivities } from '../model/activity-kind.js'
import { compileTable, normalizeInputs } from '../decision-table/evaluate.js'
import { testCell, type CellParser, type InputValue } from '../decision-table/cell.js'
import { bundledStatements } from '../capabilities/bundled.js'
import { projectStatements } from '../capabilities/project.js'
import { resolveStatement, type Statement } from '../capabilities/statement.js'
import { RUNTIME_SEGMENT_DISPATCH, RUNTIME_SEGMENT_DISPATCH_OUTPUTS } from './pending-lang.js'
import { numberSegments } from './segments.js'

// ---------------------------------------------------------------- tables

/** The index (in `outputs`) of the table's `activity` column, or -1. */
export function dispatchColumn(table: DecisionTable): number {
  return table.outputs.findIndex((c) => c.type === 'activity')
}

/** A table with an `activity` output: only a dispatch can use it. */
export function isDispatchTable(table: DecisionTable | undefined): boolean {
  return table !== undefined && dispatchColumn(table) >= 0
}

/** Each row's target: an id, or `null` (the row calls nothing). */
export function dispatchTargets(table: DecisionTable): (string | null)[] {
  const column = table.inputs.length + dispatchColumn(table)
  if (column < table.inputs.length) return []
  return table.rules.map((rule) => {
    const cell = (rule[column] ?? '').trim()
    return cell === '' || cell === 'null' ? null : cell
  })
}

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

// ---------------------------------------------------------------- resolution

export interface DispatchResolution {
  /** Rows whose folded inputs pass, in order (every row when nothing folds). */
  candidates: number[]
  /** The row taken: every bound input folded, the first candidate. */
  chosen?: number
  /** The chosen row's target; `null` when it calls nothing. */
  target?: string | null
  /** Some input did not fold: the choice is made at run time (or the first row, by the output). */
  runtime: boolean
  /** No row is left, or the chosen one is `null`: `on_no_match` decides. */
  noMatch: boolean
}

/**
 * Resolve a dispatch for one output: fold each bound input, then keep the rows whose tests pass
 * for the inputs that folded. An unbound input is unknown here (its concept is read at run time).
 * `cells` is the FEEL cell parser, `parseTableCell` from `@tricc/core/lang`.
 */
export function resolveDispatch(
  table: DecisionTable,
  inputs: Record<string, string> | undefined,
  output: OutputContext,
  cells: CellParser,
): DispatchResolution {
  const values: StaticValue[] = table.inputs.map((col) => {
    const text = inputs?.[col.name]
    return text === undefined ? undefined : foldStatic(text, output)
  })
  const compiled = compileTable(table, cells)
  const known = values.map((v) => (v === undefined ? null : (v as InputValue)))
  const normalized = normalizeInputs(table, known).values
  const candidates: number[] = []
  compiled.rows.forEach((row, index) => {
    const pass = row.tests.every(
      (t, i) => values[i] === undefined || (t !== undefined && testCell(t, normalized[i] ?? null)),
    )
    if (pass) candidates.push(index)
  })
  const runtime = values.some((v) => v === undefined) && candidates.length > 1
  const targets = dispatchTargets(table)
  const chosen = runtime ? undefined : candidates[0]
  const target = chosen === undefined ? undefined : (targets[chosen] ?? null)
  return {
    candidates,
    ...(chosen !== undefined ? { chosen, target } : {}),
    runtime,
    noMatch: candidates.length === 0 || (chosen !== undefined && target === null),
  }
}

/** One segment row as an output builds it. */
export interface SegmentBuild {
  index: number
  number?: number
  /** The activity the row runs for this output; absent when it runs none (skip, no match). */
  activity?: string
  dispatch?: DispatchResolution
}

/** What one output builds of an intervention's segments: per row, and the activities reached. */
export interface InterventionBuild {
  output: string
  rows: SegmentBuild[]
  /** The activities the output builds: the rows' activities and every activity they call. */
  built: Set<string>
  /** Activities some output may build, but this one does not (dimmed in the preview). */
  dropped: string[]
}

/** Every activity reached from `roots` through Go to activity and Use block calls. */
export function reachedActivities(project: Project, roots: Iterable<string>): Set<string> {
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

/**
 * The Output preview of an intervention: each segment row resolved for `output`. A dispatch whose
 * bindings do not fold keeps its candidates; an output with `runtime_segment_dispatch` builds them
 * all, any other the first (tricc#207 §2.2, `W_DISPATCH_FIRST`).
 */
export function buildForOutput(
  project: Project,
  segments: readonly SegmentEntry[],
  extra: readonly string[],
  output: OutputContext,
  cells: CellParser,
): InterventionBuild {
  const rows: SegmentBuild[] = []
  const roots = new Set<string>(extra)
  const possible = new Set<string>(extra)
  for (const s of numberSegments(segments, project.activities)) {
    const row: SegmentBuild = {
      index: s.index,
      ...(s.number !== undefined ? { number: s.number } : {}),
    }
    const { entry } = s
    if (entry.activity) {
      row.activity = entry.activity
      roots.add(entry.activity)
      possible.add(entry.activity)
    } else if (entry.dispatch) {
      const table = project.decisionTables?.[entry.dispatch]
      if (table && isDispatchTable(table)) {
        const targets = dispatchTargets(table)
        for (const t of targets) if (t) possible.add(t)
        const r = resolveDispatch(table, entry.inputs, output, cells)
        row.dispatch = r
        if (r.target) {
          row.activity = r.target
          roots.add(r.target)
        } else if (r.runtime) {
          const runtime = output.capabilities.has(RUNTIME_SEGMENT_DISPATCH)
          const left = r.candidates.map((i) => targets[i]).filter((t): t is string => !!t)
          for (const t of runtime ? left : left.slice(0, 1)) roots.add(t)
          if (!runtime && left[0]) row.activity = left[0]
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
  }
}
