/**
 * Export-time folding of a CQL expression for one output (contract C8, C14): the editor's copy of
 * tricc_oo `static_functions.fold_text`, which replaces the static calls (`OutputStrategy()`,
 * `HasCapability(name)`, `OutputOption(path)`) by their values and then evaluates the expression
 * when it is constant (`visitors/constant_eval.evaluate_constant`).
 *
 * An expression folds only when ALL of it is constant: a reference (a concept, a definition) or a
 * construct outside the table below anywhere gives "known at run time only", even in a branch
 * that would not be taken (`if true then 1 else "x"`, `OutputStrategy() = 'fhir' and "x"` do not fold),
 * as in tricc_oo. The one exception is tricc_oo's parse-time simplification of a literal operand
 * of `and` / `or` / `not` (`"x" and false` is false; see `andJoin`).
 *
 * Folded: literals (text, numbers, booleans, null), parentheses, unary minus, `+ - * / div mod &`,
 * `< <= > >= = !=`, `and` / `or` / `not` (three-valued), `is [not] null|true|false`, `exists`,
 * `if … then … else …`, `Coalesce`, `Concatenate`, `Round`, `Abs`, `Min`, `Max` and the static
 * calls. CQL semantics: any other operator gives null for a null operand, division by zero is null,
 * comparing values of different kinds does not fold.
 *
 * The parser is a small precedence parser over the grammar's (`tricc_cql.g4`) levels, so that
 * `@tricc/core` keeps the ANTLR parser out of its main entry (it lives in `@tricc/core/lang`).
 * Anything it does not read does not fold.
 */
import functions from '@tricc/lang/functions.json' with { type: 'json' }
import type { OutputContext } from './output-context.js'

/** A folded value; `undefined` means the expression does not fold (known at run time only). */
export type StaticValue = string | number | boolean | null | undefined

type Value = string | number | boolean | null

type Token = { kind: 'str' | 'num' | 'id' | 'op' | 'quoted'; text: string }

const OPERATORS = [
  '<=',
  '>=',
  '!=',
  '!~',
  '<',
  '>',
  '=',
  '~',
  '+',
  '-',
  '*',
  '/',
  '^',
  '&',
  '(',
  ')',
  ',',
]

function tokenize(source: string): Token[] | undefined {
  const text = source.replace(/−/g, '-')
  const out: Token[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (text.startsWith('//', i) || text.startsWith('/*', i)) return undefined
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      let raw = ''
      while (j < text.length && text[j] !== c) {
        if (text[j] === '\\' && j + 1 < text.length) {
          raw += text[j]! + text[j + 1]!
          j += 2
          continue
        }
        raw += text[j]
        j++
      }
      if (j >= text.length) return undefined
      out.push({ kind: c === "'" ? 'str' : 'quoted', text: unescape(raw) })
      i = j + 1
      continue
    }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(text.slice(i))!
      out.push({ kind: 'num', text: m[0] })
      i += m[0].length
      continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i))!
      out.push({ kind: 'id', text: m[0] })
      i += m[0].length
      continue
    }
    const op = OPERATORS.find((o) => text.startsWith(o, i))
    if (!op) return undefined
    out.push({ kind: 'op', text: op })
    i += op.length
  }
  return out
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', f: '\f' }

/** The value of a literal's body (tricc_oo `unquote_literal`). */
function unescape(body: string): string {
  let out = ''
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (ch === '\\' && i + 1 < body.length) {
      const next = body[i + 1]!
      if (next === 'u' && i + 5 < body.length) {
        out += String.fromCharCode(parseInt(body.slice(i + 2, i + 6), 16))
        i += 5
        continue
      }
      out += ESCAPES[next] ?? next
      i += 1
      continue
    }
    out += ch
  }
  return out
}

// ---------------------------------------------------------------- the tree

type Node =
  | { t: 'lit'; value: Value }
  /** A concept, a definition, a parameter: collected data. */
  | { t: 'ref' }
  | { t: 'call'; name: string; args: Node[] }
  | { t: 'paren'; x: Node }
  | { t: 'unary'; op: 'not' | 'notexists' | 'neg' | 'exists'; x: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'and' | 'or'; xs: Node[] }
  /** tricc_oo's `and_join` of nothing (`true and true`): an empty text, not a value. */
  | { t: 'empty' }
  | { t: 'is'; x: Node; negated: boolean; what: 'null' | 'true' | 'false' }
  | { t: 'if'; c: Node; then: Node; else: Node }

class NoFold extends Error {}

// tricc_oo simplifies `and` / `or` / `not` while it parses (`models/base.py` `and_join`,
// `or_join`, `not_clean`): a literal true or false operand (`1` and `0` count, as in Python) is
// absorbed before anything is folded, so `"x" and false` is false although `"x"` is patient data.
// The structural rules (`x and not x`) are not copied: such an input stays known at run time.

const isTrue = (n: Node) => n.t === 'lit' && (n.value === true || n.value === 1)
const isFalse = (n: Node) => n.t === 'lit' && (n.value === false || n.value === 0)

function andJoin(a: Node, b: Node): Node {
  const items = [a, b].flatMap((n) => (n.t === 'and' ? n.xs : [n]))
  if (items.some(isFalse)) return { t: 'lit', value: false }
  const left = items.filter((n) => !isTrue(n))
  if (left.length === 0) return { t: 'empty' }
  return left.length === 1 ? left[0]! : { t: 'and', xs: left }
}

function orJoin(a: Node, b: Node): Node {
  if (a.t === 'lit' && b.t === 'lit' && a.value === b.value) return a
  const items = [a, b].flatMap((n) => (n.t === 'or' ? n.xs : [n]))
  if (items.some(isTrue)) return { t: 'lit', value: true }
  const left = items.filter((n) => !isFalse(n))
  if (left.length === 0) return { t: 'lit', value: null }
  return left.length === 1 ? left[0]! : { t: 'or', xs: left }
}

function notClean(x: Node): Node {
  if (x.t === 'empty' || isTrue(x)) return { t: 'lit', value: false }
  if (isFalse(x)) return { t: 'lit', value: true }
  if (x.t === 'unary' && x.op === 'not') return x.x
  // not of a value that is no operation: "does not exist"
  if (x.t === 'lit' || x.t === 'ref') return { t: 'unary', op: 'notexists', x }
  return { t: 'unary', op: 'not', x }
}

/** Words the grammar reserves: never a bare name (so `x is null` is not read as a name). */
const KEYWORDS = new Set([
  'and',
  'or',
  'xor',
  'implies',
  'not',
  'is',
  'as',
  'null',
  'true',
  'false',
  'if',
  'then',
  'else',
  'div',
  'mod',
  'exists',
  'in',
  'contains',
  'between',
  'properly',
  'case',
  'when',
  'end',
  'cast',
  'convert',
  'to',
  'from',
  'of',
  'start',
  'width',
  'successor',
  'predecessor',
  'singleton',
  'point',
  'minimum',
  'maximum',
  'distinct',
  'flatten',
  'expand',
  'collapse',
  'per',
])

/**
 * Parse with the levels of `tricc_cql.g4`, lowest first: `implies`; `or` / `xor`; `and`;
 * equality; inequality; the prefixes `not` / `exists` (whose operand stops before any binary
 * operator); the postfix `is [not] null|true|false`; then the terms: `+ - &`, `* / div mod`,
 * `^`, polarity, and the terms themselves.
 */
function parse(tokens: Token[]): Node {
  let pos = 0
  const peek = () => tokens[pos]
  const word = (w: string) => peek()?.kind === 'id' && peek()!.text === w
  const op = (o: string) => peek()?.kind === 'op' && peek()!.text === o
  const expect = (ok: boolean) => {
    if (!ok) throw new NoFold()
    pos++
  }

  const expression = (): Node => implies()
  const binary = (next: () => Node, ops: string[]) => (): Node => {
    let a = next()
    for (;;) {
      const t = peek()
      if (!t || !ops.includes(t.text) || t.kind === 'str' || t.kind === 'quoted') return a
      pos++
      const b = next()
      // `xor` is read as `or` (tricc_oo `visitOrExpression`)
      if (t.text === 'and') a = andJoin(a, b)
      else if (t.text === 'or' || t.text === 'xor') a = orJoin(a, b)
      else a = { t: 'bin', op: t.text, a, b }
    }
  }
  const prefix = (): Node => {
    if (word('not')) {
      pos++
      return notClean(prefix())
    }
    if (word('exists')) {
      pos++
      return { t: 'unary', op: 'exists', x: prefix() }
    }
    return postfix()
  }
  const postfix = (): Node => {
    let x = additive()
    while (word('is')) {
      pos++
      let negated = false
      if (word('not')) {
        negated = true
        pos++
      }
      const t = peek()
      if (!t || t.kind !== 'id' || !['null', 'true', 'false'].includes(t.text)) throw new NoFold()
      pos++
      x = { t: 'is', x, negated, what: t.text as 'null' | 'true' | 'false' }
    }
    return x
  }
  const power = (): Node => {
    let a = polarity()
    while (op('^')) {
      pos++
      a = { t: 'bin', op: '^', a, b: polarity() }
    }
    return a
  }
  const polarity = (): Node => {
    if (op('-') || op('+')) {
      const sign = peek()!.text
      pos++
      const x = polarity()
      // tricc_oo reads a leading `+` as nothing: null
      if (sign === '+') return { t: 'lit', value: null }
      return { t: 'unary', op: 'neg', x }
    }
    return term()
  }
  const multiplicative = binary(power, ['*', '/', 'div', 'mod'])
  const additive = binary(multiplicative, ['+', '-', '&'])
  const inequality = binary(prefix, ['<', '<=', '>', '>='])
  const equality = binary(inequality, ['=', '!=', '~', '!~'])
  const and = binary(equality, ['and'])
  const or = binary(and, ['or', 'xor'])
  const implies = binary(or, ['implies'])

  const term = (): Node => {
    const t = peek()
    if (!t) throw new NoFold()
    if (t.kind === 'op' && t.text === '(') {
      pos++
      const x = expression()
      expect(op(')'))
      return { t: 'paren', x }
    }
    pos++
    if (t.kind === 'str') return { t: 'lit', value: t.text }
    if (t.kind === 'num') return { t: 'lit', value: Number(t.text) }
    if (t.kind === 'quoted') return { t: 'ref' }
    if (t.kind !== 'id') throw new NoFold()
    if (t.text === 'true') return { t: 'lit', value: true }
    if (t.text === 'false') return { t: 'lit', value: false }
    if (t.text === 'null') return { t: 'lit', value: null }
    if (t.text === 'if') {
      const c = expression()
      expect(word('then'))
      const then = expression()
      expect(word('else'))
      return { t: 'if', c, then, else: expression() }
    }
    if (KEYWORDS.has(t.text)) throw new NoFold()
    // a bare name is a text, as tricc_oo reads it (`x` is 'x')
    if (!op('(')) return { t: 'lit', value: t.text }
    pos++
    const args: Node[] = []
    if (op(')')) pos++
    else {
      for (;;) {
        args.push(expression())
        if (op(',')) pos++
        else {
          expect(op(')'))
          break
        }
      }
    }
    return { t: 'call', name: t.text, args }
  }

  const tree = expression()
  if (pos !== tokens.length) throw new NoFold()
  return tree
}

// ---------------------------------------------------------------- evaluation

type Kind = 'boolean' | 'number' | 'string'
const kindOf = (v: Exclude<Value, null>): Kind => typeof v as Kind

/** A number as tricc_oo's `Decimal` arithmetic gives it, for the usual decimal inputs. */
const decimal = (n: number): number => {
  if (!Number.isFinite(n)) throw new NoFold()
  return Number(n.toPrecision(15))
}

function number(v: Value): number {
  if (typeof v !== 'number') throw new NoFold()
  return v
}

function sameKind(...values: Exclude<Value, null>[]): void {
  if (new Set(values.map(kindOf)).size > 1) throw new NoFold()
}

function boolean(v: Value): boolean | null {
  if (v !== null && typeof v !== 'boolean') throw new NoFold()
  return v
}

const COMPARE: Record<string, (a: Value, b: Value) => boolean> = {
  '=': (a, b) => a === b,
  '!=': (a, b) => a !== b,
  '<': (a, b) => a! < b!,
  '<=': (a, b) => a! <= b!,
  '>': (a, b) => a! > b!,
  '>=': (a, b) => a! >= b!,
}

/** The value of `name` for `output`, a string-literal argument each (tricc_oo `StaticContext.call`). */
function staticCall(name: string, args: Node[], output: OutputContext): Value {
  if (name === 'OutputStrategy') {
    if (args.length > 0) throw new NoFold()
    return output.key
  }
  const arg = args[0]
  if (args.length !== 1 || arg?.t !== 'lit' || typeof arg.value !== 'string') throw new NoFold()
  if (name === 'HasCapability') return output.capabilities.has(arg.value)
  const v = arg.value
    .split('.')
    .filter((k) => k !== '')
    .reduce<unknown>(
      (o, k) =>
        o && typeof o === 'object' && !Array.isArray(o) && k in o
          ? (o as Record<string, unknown>)[k]
          : null,
      output.options,
    )
  if (v === undefined || v === null) return null
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  throw new NoFold()
}

/** The static functions of the catalogue (`static: true`, `@tricc/lang` 1.4.0 and later). */
export const STATIC_FUNCTIONS: readonly string[] = functions.functions
  .filter((f) => 'static' in f && f.static)
  .map((f) => f.name)
const STATIC_CALLS = new Set(STATIC_FUNCTIONS)

function evaluate(node: Node, output: OutputContext): Value {
  const ev = (n: Node) => evaluate(n, output)
  switch (node.t) {
    case 'lit':
      return node.value
    case 'ref':
    case 'empty':
      throw new NoFold()
    case 'paren':
      return ev(node.x)
    case 'and':
    case 'or': {
      // every operand is checked first: collected data anywhere does not fold
      const values = node.xs.map(ev)
      const stop = node.t === 'or'
      let unknown = false
      for (const v of values) {
        const x = boolean(v)
        if (x === stop) return stop
        unknown ||= x === null
      }
      return unknown ? null : !stop
    }
    case 'if': {
      // every branch is checked: collected data anywhere does not fold
      const [c, then, otherwise] = [ev(node.c), ev(node.then), ev(node.else)]
      return boolean(c) === true ? then : otherwise
    }
    case 'is': {
      const v = ev(node.x)
      const hit =
        node.what === 'null' ? v === null : node.what === 'true' ? v === true : v === false
      return node.negated ? !hit : hit
    }
    case 'unary': {
      const v = ev(node.x)
      if (node.op === 'exists') return v !== null
      if (node.op === 'notexists') return v === null
      if (v === null) return null
      if (node.op === 'not') return !boolean(v)
      return decimal(-number(v))
    }
    case 'call': {
      if (STATIC_CALLS.has(node.name)) return staticCall(node.name, node.args, output)
      const args = node.args.map(ev)
      switch (node.name) {
        case 'Coalesce':
          return args.find((a) => a !== null) ?? null
        case 'Concatenate':
          if (args.some((a) => a === null)) return null
          if (args.some((a) => typeof a !== 'string')) throw new NoFold()
          return args.join('')
        case 'Abs':
          if (args.length !== 1) throw new NoFold()
          return args[0] === null ? null : Math.abs(number(args[0]!))
        case 'Round': {
          if (args.length < 1 || args.length > 2) throw new NoFold()
          if (args.some((a) => a === null)) return null
          const step = 10 ** -Math.trunc(number(args[1] ?? 0))
          // halves toward positive infinity (Round(-1.5) is -1)
          return decimal(Math.floor(decimal(number(args[0]!) / step) + 0.5) * step)
        }
        case 'Min':
        case 'Max': {
          if (args.length === 0) throw new NoFold()
          if (args.some((a) => a === null)) return null
          const values = args as Exclude<Value, null>[]
          sameKind(...values)
          return values.reduce((m, v) => ((node.name === 'Min' ? v < m : v > m) ? v : m))
        }
        default:
          // a project or catalogue function the export does not evaluate
          throw new NoFold()
      }
    }
    case 'bin': {
      const a = ev(node.a)
      const b = ev(node.b)
      const compare = COMPARE[node.op]
      if (compare) {
        if (a === null || b === null) return null
        sameKind(a, b)
        return compare(a, b)
      }
      if (a === null || b === null) {
        if (node.op === '+' || node.op === '-' || node.op === '*' || node.op === '/') return null
        if (node.op === 'div' || node.op === 'mod' || node.op === '&') return null
        throw new NoFold()
      }
      switch (node.op) {
        case '+':
          if (typeof a === 'string' && typeof b === 'string') return a + b
          return decimal(number(a) + number(b))
        case '-':
          return decimal(number(a) - number(b))
        case '*':
          return decimal(number(a) * number(b))
        case '/':
        case 'div':
          return number(b) === 0 ? null : decimal(number(a) / number(b))
        case 'mod':
          return number(b) === 0 ? null : decimal(number(a) % number(b))
        case '&':
          if (typeof a !== 'string' || typeof b !== 'string') throw new NoFold()
          return a + b
        default:
          // `^`, `~`, `!~`, `implies`: not evaluated at export
          throw new NoFold()
      }
    }
  }
}

/**
 * Fold an expression for one output (tricc_oo `fold_text`). `undefined` when it does not fold: it
 * reads patient data, or uses a construct the export does not evaluate.
 */
export function foldStatic(text: string, output: OutputContext): StaticValue {
  const tokens = tokenize(text)
  if (!tokens || tokens.length === 0) return undefined
  try {
    return evaluate(parse(tokens), output)
  } catch (e) {
    if (e instanceof NoFold) return undefined
    throw e
  }
}
