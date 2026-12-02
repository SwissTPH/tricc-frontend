import {
  findCalls,
  tableCalls,
  type DecisionTable,
  type FunctionAlias,
  type TableCall,
} from '@tricc/core'
import { callableOf, type CallableFunction } from './project-functions.js'
import { FUNCTION_LABELS } from './function-labels.js'
import { truncateLabel, type ExpressionName } from './names.js'
import { presentCql } from './present.js'

/**
 * The readable version of one CQL fragment (feature/20261128-cql-editor-and-readable-view.md
 * §1.2). Built from the fast tokenizer, so it works before the parser loads and on text that
 * does not parse. The stored text is never changed.
 */

export type ReadableKind =
  | 'text'
  | 'keyword'
  | 'operator'
  | 'name'
  | 'param'
  | 'function'
  /** A call to a project function (feature/20261201-calculate-functions.md §3). */
  | 'call'
  | 'table'
  | 'number'
  | 'error'

export interface ReadableSegment {
  kind: ReadableKind
  /** What is shown. */
  text: string
  /** Offsets in the CQL text `[from, to)`, for the cross-highlight. */
  source: [number, number]
  /** Quoted name, parameter name, table id or function name. */
  code?: string
  /** A name or setting the project does not know. */
  unknown?: boolean
  /** A project function call: its arguments as written. */
  args?: string[]
  /** A decision-table call: the call, to bind its arguments to the table inputs. */
  call?: TableCall
}

export interface ReadableLine {
  indent: number
  segments: ReadableSegment[]
}

export interface ReadableCql {
  lines: ReadableLine[]
  /** The text does not tokenize to the end (an unclosed quote). */
  broken: boolean
}

export interface ReadableContext {
  names: Map<string, ExpressionName>
  /** A setting's label, or undefined when the page has no such setting. */
  paramLabel?: (name: string) => string | undefined
  tables?: Record<string, Pick<DecisionTable, 'id' | 'title'>>
  aliases?: Record<string, FunctionAlias>
  /** The project's functions: a call shows the function's label. */
  functions?: readonly CallableFunction[]
}

/** A group longer than this, in readable characters, puts each condition on its own line. */
export const GROUP_BREAK = 60

const OPERATOR_WORDS: Record<string, string> = {
  '=': 'is',
  '!=': 'is not',
  '<>': 'is not',
  '>=': '≥',
  '<=': '≤',
}

interface Item {
  seg: ReadableSegment
  depth: number
  /** `and` / `or`: a place a line may break. */
  joint?: boolean
  /** The author's newline. */
  newline?: boolean
  space?: boolean
}

export function readableCql(text: string, ctx: ReadableContext): ReadableCql {
  const { tokens, diagnostics } = presentCql(text)
  const broken = tokens.some((t) => t.kind === 'error') && diagnostics.length > 0
  if (tokens.length === 0) return { lines: [], broken: false }

  // Offsets of each token.
  const starts: number[] = []
  let at = 0
  for (const t of tokens) {
    starts.push(at)
    at += t.text.length
  }

  const calls = new Map(tableCalls(text, ctx.aliases).map((c) => [c.start, c]))
  const ownCalls = new Map(
    findCalls(
      text,
      (ctx.functions ?? []).map((f) => f.code),
    ).map((c) => [c.start, c]),
  )
  const skip = new Set<number>()
  const items: Item[] = []
  let depth = 0

  const nextSolid = (from: number): number => {
    let j = from
    while (j < tokens.length && /^\s+$/.test(tokens[j]!.text)) j++
    return j
  }

  for (let i = 0; i < tokens.length; i++) {
    if (skip.has(i)) continue
    const t = tokens[i]!
    const from = starts[i]!
    const source: [number, number] = [from, from + t.text.length]

    if (t.kind === 'text' && /^\s+$/.test(t.text)) {
      const newline = t.text.includes('\n')
      const last = items[items.length - 1]
      if (last?.space || last?.newline) {
        if (newline) last.newline = true
        continue
      }
      items.push({ seg: { kind: 'text', text: ' ', source }, depth, space: true, newline })
      continue
    }

    if (t.kind === 'function') {
      const call = calls.get(from)
      if (call) {
        const tableId = call.table
        const title = tableId ? ctx.tables?.[tableId]?.title || tableId : 'decision table'
        const shown = call.output ? `${title} → ${call.output}` : title
        // Hide `DMN('id',` and keep the remaining arguments in brackets.
        const open = nextSolid(i + 1)
        const first = nextSolid(open + 1)
        let end = first
        if (tokens[first]?.kind === 'text' && tokens[first]!.text.startsWith("'")) end = first + 1
        const comma = nextSolid(end)
        const more = call.args.length > 1
        for (let k = i + 1; k <= (more && tokens[comma]?.text === ',' ? comma : end - 1); k++)
          skip.add(k)
        items.push({
          seg: {
            kind: 'table',
            text: shown,
            source: [from, call.end],
            code: tableId,
            unknown: !!tableId && !ctx.tables?.[tableId],
            call,
          },
          depth,
        })
        if (more) {
          items.push({
            seg: { kind: 'operator', text: '(', source: [starts[open]!, starts[open]! + 1] },
            depth,
          })
          depth += 1
          const after = nextSolid(comma + 1)
          for (let k = comma + 1; k < after; k++) skip.add(k)
        } else {
          // `DMN('id')`: the closing bracket goes too.
          for (let k = end; k < tokens.length && starts[k]! < call.end; k++) skip.add(k)
        }
        continue
      }
      const own = callableOf(ctx.functions, t.text)
      if (own) {
        items.push({
          seg: {
            kind: 'call',
            text: truncateLabel(own.label),
            source,
            code: own.code,
            args: ownCalls.get(from)?.args ?? [],
          },
          depth,
        })
        continue
      }
      const label = FUNCTION_LABELS[t.text]?.label
      const open = nextSolid(i + 1)
      const close = nextSolid(open + 1)
      const empty = tokens[open]?.text === '(' && tokens[close]?.text === ')'
      if (empty && label) {
        for (let k = i + 1; k <= close; k++) skip.add(k)
        items.push({
          seg: { kind: 'function', text: label, source: [from, starts[close]! + 1], code: t.text },
          depth,
        })
        continue
      }
      items.push({ seg: { kind: 'function', text: label ?? t.text, source, code: t.text }, depth })
      continue
    }

    if (t.kind === 'name' && t.label !== undefined) {
      const info = ctx.names.get(t.label)
      const named = !!info && info.label !== t.label
      items.push({
        seg: {
          kind: 'name',
          text: named ? truncateLabel(info.label) : t.label,
          source,
          code: t.label,
          unknown: !named,
        },
        depth,
      })
      continue
    }

    if (t.kind === 'param' && t.label !== undefined) {
      const label = ctx.paramLabel?.(t.label)
      items.push({
        seg: { kind: 'param', text: label ?? t.label, source, code: t.label, unknown: !label },
        depth,
      })
      continue
    }

    if (t.kind === 'operator') {
      if (t.text === '(') {
        items.push({ seg: { kind: 'operator', text: '(', source }, depth })
        depth += 1
        continue
      }
      if (t.text === ')') {
        depth = Math.max(0, depth - 1)
        items.push({ seg: { kind: 'operator', text: ')', source }, depth })
        continue
      }
      items.push({
        seg: { kind: 'operator', text: OPERATOR_WORDS[t.text] ?? t.text, source },
        depth,
      })
      continue
    }

    if (t.kind === 'keyword') {
      const lower = t.text.toLowerCase()
      items.push({
        seg: { kind: 'keyword', text: t.text, source },
        depth,
        joint: lower === 'and' || lower === 'or',
      })
      continue
    }

    items.push({
      seg: { kind: t.kind === 'error' ? 'error' : t.kind, text: t.text, source },
      depth,
    })
  }

  return { lines: layout(items), broken }
}

/** Break before `and` / `or` at depth 0, and inside groups longer than `GROUP_BREAK`. */
function layout(items: Item[]): ReadableLine[] {
  // Readable length of the group each item sits in (by the index of its opening bracket).
  const groupOf: number[] = []
  const length = new Map<number, number>()
  const stack: number[] = []
  items.forEach((item, i) => {
    const t = item.seg.text
    if (item.seg.kind === 'operator' && t === ')') stack.pop()
    groupOf[i] = stack[stack.length - 1] ?? -1
    for (const g of stack) length.set(g, (length.get(g) ?? 0) + t.length)
    if (item.seg.kind === 'operator' && t === '(') stack.push(i)
  })

  const lines: ReadableLine[] = []
  let line: ReadableLine = { indent: 0, segments: [] }
  const flush = () => {
    while (line.segments[line.segments.length - 1]?.text === ' ') line.segments.pop()
    if (line.segments.length > 0) lines.push(line)
  }
  items.forEach((item, i) => {
    const breakHere =
      item.joint &&
      line.segments.length > 0 &&
      (item.depth === 0 || (length.get(groupOf[i]!) ?? 0) > GROUP_BREAK)
    if (breakHere) {
      flush()
      line = { indent: item.depth, segments: [] }
    }
    if (item.newline) {
      flush()
      line = { indent: item.depth, segments: [] }
      return
    }
    if (item.space && line.segments.length === 0) return
    line.segments.push(item.seg)
  })
  flush()
  return lines
}

/** Logical lines: the count used where nothing is laid out (tests, no layout engine). */
export const readableLineCount = (readable: ReadableCql): number => readable.lines.length
