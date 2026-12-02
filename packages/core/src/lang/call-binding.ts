/**
 * Calls in an expression, and how their arguments bind to parameters
 * (feature/20261201-calculate-functions.md §2, the engine's `tricc_oo/converters/call_binding.py`).
 *
 * Shared by decision-table calls (`DMN('t', …)`, aliases) and project function calls
 * (`IsAdult(age, Tuple{ declared: x })`): positional arguments first, then a trailing
 * `Tuple{ name: value }` by name. Each parameter ends up passed, `null` (no value, nothing is
 * looked up) or missing (left out: bound by the build from its fallbacks).
 *
 * Text based, like the rest of the main entry: no parser is loaded.
 */

export const E_CALL_ARITY = 'E_CALL_ARITY'
export const E_CALL_ARG_UNKNOWN = 'E_CALL_ARG_UNKNOWN'
export const E_CALL_ARG_TWICE = 'E_CALL_ARG_TWICE'

/** One call found in an expression. */
export interface CallSite {
  /** The name as written. */
  name: string
  /** Offsets of the name and of the closing parenthesis (exclusive end). */
  start: number
  end: number
  /** Argument texts, trimmed, the trailing `Tuple{…}` included as written. */
  args: string[]
}

/** The value a parameter gets from a call. */
export type BoundArg =
  | { kind: 'passed'; text: string }
  /** An explicit `null`: no value, no fallback. */
  | { kind: 'null' }
  /** Left out: the build binds it from the parameter's fallbacks. */
  | { kind: 'missing' }

export interface CallProblem {
  code: string
  message: string
}

export interface CallBinding {
  /** One per parameter, in parameter order. */
  values: BoundArg[]
  problems: CallProblem[]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Every call to one of `names` in an expression, outermost first. Calls inside arguments are
 * found too. A name preceded by `.`, a quote or a word character is not a call (`Helper.F(`).
 */
export function findCalls(text: string | undefined, names: readonly string[]): CallSite[] {
  if (!text || names.length === 0) return []
  const alternatives = [...new Set(names)].sort((a, b) => b.length - a.length).map(escape)
  const re = new RegExp(`(?<![\\w."'])(${alternatives.join('|')})\\s*\\(`, 'g')
  const masked = maskStrings(text)
  const calls: CallSite[] = []
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    const open = m.index + m[0].length - 1
    const close = matchingParen(masked, open)
    if (close < 0) continue
    calls.push({
      name: m[1]!,
      start: m.index,
      end: close + 1,
      args: splitArgs(text, masked, open + 1, close),
    })
  }
  return calls
}

/** Replace the inside of quoted strings by spaces, so brackets in them are not counted. */
export function maskStrings(text: string): string {
  let out = ''
  let quote: string | undefined
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\') {
        out += '  '
        i++
        continue
      }
      if (ch === quote) {
        quote = undefined
        out += ch
      } else out += ' '
      continue
    }
    if (ch === "'" || ch === '"') quote = ch
    out += ch
  }
  return out
}

/** The offset of the `)` closing the bracket at `open`, -1 when unbalanced. */
export function matchingParen(masked: string, open: number): number {
  let depth = 0
  for (let i = open; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth--
      if (depth === 0) return ch === ')' ? i : -1
    }
  }
  return -1
}

/** The texts between top-level commas of `text[from, to)`, trimmed. */
export function splitArgs(text: string, masked: string, from: number, to: number): string[] {
  if (masked.slice(from, to).trim() === '') return []
  const args: string[] = []
  let depth = 0
  let start = from
  for (let i = from; i < to; i++) {
    const ch = masked[i]
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') depth--
    else if (ch === ',' && depth === 0) {
      args.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  args.push(text.slice(start, to).trim())
  return args
}

const TUPLE = /^Tuple\s*\{([\s\S]*)\}$/

/** Whether an argument is a `Tuple{…}` of named arguments. */
export function isNamedArguments(arg: string | undefined): boolean {
  return !!arg && TUPLE.test(arg.trim())
}

/** `Tuple{ a: x, b: y }` → `[['a', 'x'], ['b', 'y']]`; undefined when it is not one. */
export function tupleElements(arg: string): [string, string][] | undefined {
  const m = TUPLE.exec(arg.trim())
  if (!m) return undefined
  const inner = m[1]!
  const masked = maskStrings(inner)
  const out: [string, string][] = []
  for (const part of splitArgs(inner, masked, 0, inner.length)) {
    const colon = maskStrings(part).indexOf(':')
    if (colon < 0) continue
    const name = part
      .slice(0, colon)
      .trim()
      .replace(/^["`](.*)["`]$/, '$1')
    out.push([name, part.slice(colon + 1).trim()])
  }
  return out
}

/** A call's arguments split into the positional ones and the trailing `Tuple{…}` by name. */
export function splitNamed(args: readonly string[]): {
  positional: string[]
  named: [string, string][]
} {
  const last = args[args.length - 1]
  if (last !== undefined && isNamedArguments(last)) {
    return { positional: args.slice(0, -1), named: tupleElements(last) ?? [] }
  }
  return { positional: [...args], named: [] }
}

const isNull = (text: string) => /^null$/i.test(text.trim())

function indexOf(params: readonly string[], key: string): number {
  const exact = params.indexOf(key)
  if (exact >= 0) return exact
  const lowered = key.toLowerCase()
  return params.findIndex((p) => p.toLowerCase() === lowered)
}

/**
 * One value per parameter: passed, `null` or missing, as the engine binds it. Names match
 * case-insensitively. Problems are collected, not thrown.
 *
 * @param call The name of the call, for messages.
 * @param params The parameter names, in order.
 * @param named `[name, value]` per named argument; `unknownCode` is the code for a name that is
 *   not a parameter (`E_ALIAS_UNKNOWN_INPUT` for an alias argument).
 * @param owner What the parameters belong to, for messages (`table "diazepam"`).
 */
export function bindArguments(
  call: string,
  params: readonly string[],
  positional: readonly string[],
  named: readonly (readonly [string, string])[] = [],
  owner = '',
  unknownCode: (name: string) => string = () => E_CALL_ARG_UNKNOWN,
): CallBinding {
  const of = owner || call
  const problems: CallProblem[] = []
  const values: BoundArg[] = params.map(() => ({ kind: 'missing' }))
  const value = (text: string): BoundArg =>
    isNull(text) ? { kind: 'null' } : { kind: 'passed', text }
  if (positional.length > params.length) {
    problems.push({
      code: E_CALL_ARITY,
      message: `${call}: ${of} takes up to ${params.length} value${params.length === 1 ? '' : 's'}${params.length ? ` (${params.join(', ')})` : ''}; this call passes ${positional.length}.`,
    })
  }
  positional.slice(0, params.length).forEach((text, i) => (values[i] = value(text)))
  for (const [key, text] of named) {
    const at = indexOf(params, key)
    if (at < 0) {
      problems.push({
        code: unknownCode(key),
        message: `${call}: ${of} has no parameter "${key}"${params.length ? `; its parameters are ${params.join(', ')}` : ''}.`,
      })
      continue
    }
    if (values[at]!.kind !== 'missing') {
      problems.push({
        code: E_CALL_ARG_TWICE,
        message: `${call}: "${params[at]}" is given twice, by position and by name or twice by name. Give it once.`,
      })
      continue
    }
    values[at] = value(text)
  }
  return { values, problems }
}

// --- project function calls ------------------------------------------------------

/** What `bindingPlan` needs of a function or a table: its name and parameters. */
export interface PlanTarget {
  code: string
  params: readonly PlanParam[]
}

export interface PlanParam {
  name: string
  type?: string
  /** Concept whose latest value a left-out argument takes (a table input: its `concept`). */
  fallback?: string
  retrievals?: readonly string[]
}

/** A place a left-out argument may take its value from, in the order the build tries them. */
export type PlanStep =
  | { kind: 'fallback'; concept: string }
  | { kind: 'earlierCall' }
  | { kind: 'retrieval'; code: string }
  | { kind: 'none' }

/** Where one parameter's value comes from, as declared (feature §2). */
export interface PlanRow {
  param: PlanParam
  given: 'passed' | 'null' | 'missing'
  /** The argument as written, when passed. */
  text?: string
  /**
   * Left out: every step the build may use, in order. "Earlier call" is possible, not resolved:
   * only the build knows the walk order.
   */
  steps: PlanStep[]
}

/** The steps for a left-out parameter: fallback concept, earlier call, listed retrievals, none. */
export function fallbackSteps(param: PlanParam): PlanStep[] {
  return [
    ...(param.fallback ? [{ kind: 'fallback', concept: param.fallback } as const] : []),
    { kind: 'earlierCall' } as const,
    ...(param.retrievals ?? []).map((code) => ({ kind: 'retrieval', code }) as const),
    { kind: 'none' } as const,
  ]
}

/** The rows of a binding: passed, `null`, or the fallback steps of a left-out parameter. */
export function planRows(binding: CallBinding, params: readonly PlanParam[]): PlanRow[] {
  return params.map((param, i) => {
    const v = binding.values[i] ?? { kind: 'missing' }
    if (v.kind === 'passed') return { param, given: 'passed', text: v.text, steps: [] }
    if (v.kind === 'null') return { param, given: 'null', steps: [] }
    return { param, given: 'missing', steps: fallbackSteps(param) }
  })
}

/** Bind a call to a project function (`F(a, Tuple{ b: x })`). */
export function bindFunctionCall(
  call: Pick<CallSite, 'name' | 'args'>,
  fn: PlanTarget,
): CallBinding {
  const { positional, named } = splitNamed(call.args)
  return bindArguments(
    call.name,
    fn.params.map((p) => p.name),
    positional,
    named,
    `the function ${fn.code}`,
  )
}

/** Per parameter of `fn`, where its value comes from in this call. */
export function bindingPlan(call: Pick<CallSite, 'name' | 'args'>, fn: PlanTarget): PlanRow[] {
  return planRows(bindFunctionCall(call, fn), fn.params)
}

/** The calls to the given functions in an expression (`names` as the functions spell them). */
export function functionCalls(text: string | undefined, names: readonly string[]): CallSite[] {
  return findCalls(text, names)
}
