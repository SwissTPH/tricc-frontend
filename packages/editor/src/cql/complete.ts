import { capabilityText, type Project } from '@tricc/core'
import { FUNCTION_LABELS, functionCallText } from './function-labels.js'
import type { ExpressionName, NameKind } from './names.js'
import { callableOf, type CallableFunction } from './project-functions.js'
import { tableNamePrefix, tableResultLabel } from './TableAssist.js'

/**
 * Completion at the cursor of the CQL side (feature/20261128-cql-editor-and-readable-view.md
 * §1.5): a table after `DMN('`, a name inside `"…`, a setting after `{{`, a function on a word.
 */

export interface CompletionItem {
  key: string
  label: string
  detail?: string
  /** Replaces `[from, cursor)`. */
  insert: string
  /** Selected after insertion, relative to the start of `insert` (a placeholder argument). */
  select?: [number, number]
  disabled?: string
  testId?: string
}

/**
 * Which names a quoted search offers (feature §1.5). `main` (the default) holds the names most
 * often used, inputs and calculated values together.
 */
export type NameScope = 'main' | 'prefilled' | 'all'
export const NAME_SCOPES: { scope: NameScope; label: string }[] = [
  { scope: 'main', label: 'Inputs and calculated' },
  { scope: 'prefilled', label: 'Prefilled' },
  { scope: 'all', label: 'All' },
]

function inScope(kind: NameKind | undefined, scope: NameScope): boolean {
  if (scope === 'all') return true
  if (scope === 'prefilled') return kind === 'prefilled'
  return kind !== 'prefilled'
}

export interface Completion {
  kind: 'table' | 'name' | 'param' | 'function'
  from: number
  /** End of the replaced text when it is not the cursor (the rest of a reference typed into). */
  to?: number
  items: CompletionItem[]
}

export interface CompletionContext {
  project: Pick<Project, 'aliases' | 'decisionTables'>
  names: Map<string, ExpressionName>
  params: { name: string; label: string }[]
  /** The page is a block: functions reading stored data are not allowed. */
  inBlock?: boolean
  testId: string
  scope?: NameScope
  /** Names of this page come first. */
  activityId?: string
  /** In a function body: its parameters, used by name (feature/20261201-calculate-functions.md §3). */
  bodyParams?: { name: string; type: string }[]
  /** The project's functions offered here (in a body: not itself nor those calling it). */
  functions?: CallableFunction[]
  /**
   * The arguments of the static functions (tricc#207 §1.3): capability names for
   * `HasCapability('…`, option paths for `OutputOption('…`.
   */
  staticArgs?: { capabilities: string[]; options: string[] }
}

/** `HasCapability('` or `OutputOption('` just before the cursor, with what is typed. */
const STATIC_ARG = /\b(HasCapability|OutputOption)\(\s*'([A-Za-z0-9_.-]*)$/

const LIMIT = 30

export function completionAt(
  text: string,
  cursor: number,
  ctx: CompletionContext,
): Completion | undefined {
  const before = text.slice(0, cursor)
  const after = text.slice(cursor)

  const typing = tableNamePrefix(text, cursor, ctx.project)
  if (typing) {
    const closed = after.startsWith("'")
    const items = Object.values(ctx.project.decisionTables ?? {})
      .filter((t) => t.id.toLowerCase().startsWith(typing.prefix.toLowerCase()))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((t) => ({
        key: t.id,
        label: t.id,
        detail: [t.title, `→ ${tableResultLabel(t)}`].filter(Boolean).join(' '),
        insert: closed ? t.id : `${t.id}'`,
        testId: `${ctx.testId}-table-${t.id}`,
      }))
    return items.length ? { kind: 'table', from: typing.from, items } : undefined
  }

  const staticArg = STATIC_ARG.exec(before)
  if (staticArg && ctx.staticArgs) {
    const [, fn, typed] = staticArg as unknown as [string, string, string]
    const pool = fn === 'HasCapability' ? ctx.staticArgs.capabilities : ctx.staticArgs.options
    const closed = after.startsWith("'")
    const items = pool
      .filter((name) => name.toLowerCase().startsWith(typed.toLowerCase()))
      .slice(0, LIMIT)
      .map((name) => ({
        key: name,
        label: name,
        detail:
          fn === 'HasCapability'
            ? (capabilityText(name) ?? 'feature or context')
            : 'output setting',
        insert: closed ? name : `${name}'`,
        testId: `${ctx.testId}-static-${name}`,
      }))
    return items.length ? { kind: 'function', from: cursor - typed.length, items } : undefined
  }

  const quote = openQuote(before)
  if (quote !== undefined) {
    const prefix = before.slice(quote + 1).toLowerCase()
    // Typing inside a reference replaces all of it, up to its closing quote.
    const line = after.split('\n')[0]!
    const close = line.indexOf('"')
    const to = close >= 0 ? cursor + close + 1 : undefined
    const scope = ctx.scope ?? 'main'
    const items: CompletionItem[] = []
    const onPage = (info: ExpressionName) =>
      Number(!!ctx.activityId && info.activityId === ctx.activityId)
    const matches = [...ctx.names.values()]
      .filter((info) => inScope(info.kind, scope))
      .map((info) => ({ info, rank: nameRank(info, prefix) }))
      .filter((m) => m.rank < NO_MATCH)
      .sort((a, b) => a.rank - b.rank || onPage(b.info) - onPage(a.info))
      .map((m) => m.info)
    for (const info of matches.slice(0, LIMIT)) {
      const insert = `${info.code}"`
      items.push({
        key: info.code,
        label: info.label,
        detail: nameDetail(info),
        insert,
      })
    }
    return { kind: 'name', from: quote + 1, to, items }
  }

  const param = /\{\{\s*([a-z0-9_]*)$/.exec(before)
  if (param) {
    const prefix = param[1]!
    const items = ctx.params
      .filter((p) => p.name.startsWith(prefix))
      .map((p) => ({
        key: p.name,
        label: p.label,
        detail: p.name,
        insert: after.startsWith('}}') ? p.name : `${p.name}}}`,
      }))
    return items.length ? { kind: 'param', from: cursor - prefix.length, items } : undefined
  }

  const word = /(?:^|[^\w."'])([A-Za-z_][A-Za-z0-9_]*)$/.exec(before)
  if (word && word[1]!.length >= 2 && !/^\w/.test(after)) {
    const prefix = word[1]!.toLowerCase()
    const params: CompletionItem[] = (ctx.bodyParams ?? [])
      .filter((p) => p.name.toLowerCase().startsWith(prefix))
      .map((p) => ({
        key: `param-${p.name}`,
        label: p.name,
        detail: `parameter · ${p.type}`,
        insert: p.name,
        testId: `${ctx.testId}-complete-param-${p.name}`,
      }))
    const own: CompletionItem[] = (ctx.functions ?? [])
      .filter(
        (f) => f.code.toLowerCase().startsWith(prefix) || f.label.toLowerCase().includes(prefix),
      )
      .map((f) => {
        const call = functionCallText(
          f.code,
          f.params.map((p) => p.name),
        )
        return {
          key: `fn-${f.code}`,
          label: f.code,
          detail: `${f.label} · project function`,
          insert: call.text,
          select: call.select,
          testId: `${ctx.testId}-complete-fn-${f.code}`,
        }
      })
    const catalogue = Object.entries(FUNCTION_LABELS)
      .filter(([name, f]) => name.toLowerCase().startsWith(prefix) || f.label.includes(prefix))
      .slice(0, LIMIT)
      .map(([name, f]) => {
        const call = functionCallText(name)
        return {
          key: name,
          label: name,
          detail: f.label,
          insert: call.text,
          select: call.select,
          disabled:
            ctx.inBlock && f.reads ? 'Reads stored data; not allowed in a block.' : undefined,
        }
      })
    const items = [...params, ...own, ...catalogue].slice(0, LIMIT)
    return items.length ? { kind: 'function', from: cursor - word[1]!.length, items } : undefined
  }
  return undefined
}

/** The code under a name's label, and "calculated" so it stands apart from the inputs. */
function nameDetail(info: ExpressionName): string | undefined {
  const parts = [
    info.label === info.code ? undefined : info.code,
    info.kind === 'calculated' ? 'calculated' : undefined,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}

const NO_MATCH = 5

/**
 * How well a name matches what was typed after `"`: the code (a question's name or a concept's
 * code) before the label, a start before a match inside. `NO_MATCH` when neither holds it.
 */
function nameRank(info: ExpressionName, typed: string): number {
  if (!typed) return 0
  const code = info.code.toLowerCase()
  const label = info.label.toLowerCase()
  if (code === typed) return 0
  if (code.startsWith(typed)) return 1
  if (label.startsWith(typed)) return 2
  if (code.includes(typed)) return 3
  if (label.includes(typed)) return 4
  return NO_MATCH
}

/** The offset of an unclosed `"` before the cursor, outside single-quoted strings. */
function openQuote(before: string): number | undefined {
  let open: number | undefined
  let single = false
  for (let i = 0; i < before.length; i++) {
    const c = before[i]!
    if (open === undefined && c === "'") single = !single
    else if (!single && c === '"') open = open === undefined ? i : undefined
    else if (open !== undefined && c === '\n') open = undefined
  }
  return open
}

/**
 * The catalogue or project function call the cursor is in, which argument (0-based), and the
 * parameter names and help to show; outside table calls.
 */
export function functionCallAt(
  text: string,
  cursor: number,
  functions?: readonly CallableFunction[],
): { name: string; arg: number; params: string[]; help: string } | undefined {
  const stack: { name?: string; arg: number }[] = []
  let quote: string | undefined
  for (let i = 0; i < cursor; i++) {
    const c = text[i]!
    if (quote) {
      if (c === quote) quote = undefined
      continue
    }
    if (c === "'" || c === '"') quote = c
    else if (c === '(') {
      const name = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(text.slice(0, i))?.[1]
      stack.push({ name, arg: 0 })
    } else if (c === ')') stack.pop()
    else if (c === ',' && stack.length) stack[stack.length - 1]!.arg += 1
  }
  const top = stack[stack.length - 1]
  if (!top?.name) return undefined
  const own = callableOf(functions, top.name)
  if (own) {
    return { name: own.code, arg: top.arg, params: own.params.map((p) => p.name), help: own.help }
  }
  const f = FUNCTION_LABELS[top.name]
  if (!f) return undefined
  if (['DMN', 'DMNFirst', 'DMNList', 'DrugDosage'].includes(top.name)) return undefined
  return { name: top.name, arg: top.arg, params: f.params, help: f.help }
}
