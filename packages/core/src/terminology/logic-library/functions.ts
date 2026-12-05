import type { Project } from '../../model/types.js'
import type { CallProblem } from '../../lang/call-binding.js'
import { calculateCodeSystem } from '../dictionaries.js'
import { cyclicNodes } from '../../model/graph.js'
import {
  type LibraryEntry,
  type ProjectFunction,
  type FunctionParam,
  E_PARAM_TAG_UNKNOWN,
  E_FUNCTION_TWICE,
  E_FUNCTION_SIGNATURE_MISMATCH,
} from './types.js'
import { parseParamTag, libraryEntries, paramTagValue } from './text.js'
import { dataTypeOfCql, dictionaryFunction } from './dictionary-function.js'

/** The project's functions: from its libraries and its dictionary, linked, found and checked. */

function functionFromEntry(entry: LibraryEntry): ProjectFunction {
  const problems: CallProblem[] = []
  const params: FunctionParam[] = (entry.params ?? []).map((p) => ({ ...p }))
  for (const [tag, value] of Object.entries(entry.tags)) {
    if (!tag.startsWith('param.')) continue
    const name = tag.slice('param.'.length)
    const param = params.find((p) => p.name.toLowerCase() === name)
    if (!param) {
      problems.push({
        code: E_PARAM_TAG_UNKNOWN,
        message: `Function ${entry.code}: @${tag} names no parameter (${params.map((p) => p.name).join(', ') || 'none'}).`,
      })
      continue
    }
    const read = parseParamTag(value, entry.code, param.name)
    if (read.problem) problems.push(read.problem)
    if (read.fallback) param.fallback = read.fallback
    if (read.fallbackSystem) param.fallbackSystem = read.fallbackSystem
    if (read.retrievals.length) param.retrievals = read.retrievals
  }
  const external = entry.body === '' || entry.body === 'external'
  return {
    code: entry.code,
    params,
    returns: entry.returns ?? '',
    body: external ? '' : entry.body,
    library: entry.library,
    sources: ['library'],
    ...(entry.tags['description'] ? { description: entry.tags['description'] } : {}),
    tags: entry.tags,
    external,
    pure: (entry.tags['retrieve'] ?? 'true').toLowerCase() === 'false',
    problems,
  }
}

// --- the calculate dictionary side --------------------------------------------

export const FUNCTION_TYPES = [
  'Boolean',
  'Integer',
  'Decimal',
  'String',
  'Date',
  'DateTime',
  'Quantity',
  'Code',
] as const

function sameType(a: string, b: string): boolean {
  if (!a || !b) return true
  return (dataTypeOfCql(a) ?? a.toLowerCase()) === (dataTypeOfCql(b) ?? b.toLowerCase())
}

// --- the one list ----------------------------------------------------------------

/**
 * Every function of the project, linked as the engine links them (`link_functions`): a library
 * function and a calculate-dictionary concept with the same code are one function. Library
 * functions first (by library, in file order), then dictionary-only ones.
 */
export function projectFunctions(project: Project): ProjectFunction[] {
  const out: ProjectFunction[] = []
  const byCode = new Map<string, ProjectFunction>()
  for (const entry of libraryEntries(project)) {
    if (entry.kind !== 'function' || !entry.code || entry.error) continue
    const fn = functionFromEntry(entry)
    const seen = byCode.get(fn.code.toLowerCase())
    if (seen) {
      seen.problems.push({
        code: E_FUNCTION_TWICE,
        message: `Function ${fn.code} is defined twice (${seen.library} and ${fn.library}). Keep one.`,
      })
      continue
    }
    byCode.set(fn.code.toLowerCase(), fn)
    out.push(fn)
  }
  const calc = calculateCodeSystem(project)
  for (const code of calc?.conceptOrder ?? []) {
    const concept = calc!.concepts[code]
    const dic = concept && dictionaryFunction(concept)
    if (!dic) continue
    const lib = byCode.get(code.toLowerCase())
    if (!lib) {
      byCode.set(code.toLowerCase(), dic)
      out.push(dic)
      continue
    }
    link(lib, dic)
  }
  return out
}

function link(lib: ProjectFunction, dic: ProjectFunction): void {
  lib.sources = ['dictionary', 'library']
  lib.problems.push(...dic.problems)
  const mismatch = (message: string) =>
    lib.problems.push({ code: E_FUNCTION_SIGNATURE_MISMATCH, message })
  if (!lib.external && !dic.external) {
    lib.problems.push({
      code: E_FUNCTION_TWICE,
      message: `Function ${lib.code} has a formula in ${lib.library} and in the calculate dictionary. Keep one.`,
    })
  }
  if (lib.external && !dic.external) {
    lib.body = dic.body
    lib.external = false
  }
  if (dic.params.length === 0) return
  if (dic.params.length !== lib.params.length) {
    mismatch(
      `Function ${lib.code} has ${lib.params.length} parameters in ${lib.library} and ${dic.params.length} in the calculate dictionary.`,
    )
    return
  }
  lib.params = lib.params.map((p, i) => {
    const d = dic.params[i]!
    if (p.name.toLowerCase() !== d.name.toLowerCase() || !sameType(p.type, d.type)) {
      mismatch(
        `Function ${lib.code}: parameter ${p.name} ${p.type} in ${lib.library} differs from ${d.name} ${d.type} in the calculate dictionary.`,
      )
      return p
    }
    if (p.fallback && d.fallback && p.fallback !== d.fallback)
      mismatch(
        `Function ${lib.code}: parameter ${p.name} falls back to ${p.fallback} in ${lib.library} and to ${d.fallback} in the dictionary.`,
      )
    const pr = (p.retrievals ?? []).join(',')
    const dr = (d.retrievals ?? []).join(',')
    if (pr && dr && pr !== dr)
      mismatch(
        `Function ${lib.code}: parameter ${p.name} lists retrievals ${pr} in ${lib.library} and ${dr} in the dictionary.`,
      )
    const merged: FunctionParam = { name: p.name, type: p.type || d.type }
    const fallback = p.fallback ?? d.fallback
    if (fallback) merged.fallback = fallback
    if (p.fallback && p.fallbackSystem) merged.fallbackSystem = p.fallbackSystem
    const retrievals = p.retrievals?.length ? p.retrievals : d.retrievals
    if (retrievals?.length) merged.retrievals = [...retrievals]
    return merged
  })
}

/** The function `code` (exact, then case-insensitive), if the project has it. */
export function findFunction(
  functions: readonly ProjectFunction[],
  code: string,
): ProjectFunction | undefined {
  return (
    functions.find((f) => f.code === code) ??
    functions.find((f) => f.code.toLowerCase() === code.toLowerCase())
  )
}

// --- writing ---------------------------------------------------------------------

/** What the function page saves. */
export interface FunctionDraft {
  code: string
  params: FunctionParam[]
  returns: string
  body: string
  /** Tags other than `@param.*`, kept in order (`description`, `retrieve`, …). */
  tags?: Record<string, string>
}

/** The doc comment and the `define function` of a function, as the editor writes it. */
export function functionEntryText(fn: FunctionDraft): string {
  const lines: string[] = []
  for (const [tag, value] of Object.entries(fn.tags ?? {})) {
    if (tag.startsWith('param.')) continue
    lines.push(` * @${tag}: ${value}`.trimEnd())
  }
  for (const p of fn.params) {
    const value = paramTagValue(p)
    if (value) lines.push(` * @param.${p.name}: ${value}`)
  }
  const params = fn.params.map((p) => `${p.name} ${p.type || 'String'}`).join(', ')
  const returns = fn.returns ? ` returns ${fn.returns}` : ''
  const body = fn.body.trim() ? fn.body.trim().replace(/\n/g, '\n  ') : 'null'
  const head = lines.length ? `/*\n${lines.join('\n')}\n */\n` : ''
  return `${head}define function ${fn.code}(${params})${returns}:\n  ${body}`
}

/** The function names a body calls, of the ones in `known` (case-insensitive). */
export function calledFunctions(body: string, known: readonly string[]): string[] {
  if (!body || known.length === 0) return []
  const out = new Set<string>()
  const lower = new Map(known.map((k) => [k.toLowerCase(), k]))
  const masked = body.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, (m) =>
    ' '.repeat(m.length),
  )
  for (const m of masked.matchAll(/(?<![\w.])([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    const k = lower.get(m[1]!.toLowerCase())
    if (k) out.add(k)
  }
  return [...out]
}

/** The functions each function's body calls, by code: every body scanned once. */
export function functionCallGraph(functions: readonly ProjectFunction[]): Map<string, string[]> {
  const known = functions.map((f) => f.code)
  return new Map(functions.map((f) => [f.code, calledFunctions(f.body, known)]))
}

/**
 * The functions that call themselves, directly or through others: those on a cycle of the call
 * graph, found in one pass.
 */
export function functionCycles(
  functions: readonly ProjectFunction[],
  calls: Map<string, string[]> = functionCallGraph(functions),
): Set<string> {
  return cyclicNodes(calls)
}

/**
 * A path of calls from `code` back to itself through the function bodies (`['A', 'B', 'A']`),
 * or undefined when it does not call itself. `calls` is `functionCallGraph(functions)`, when the
 * caller has it already.
 */
export function recursionPath(
  functions: readonly ProjectFunction[],
  code: string,
  calls: Map<string, string[]> = functionCallGraph(functions),
): string[] | undefined {
  const start = findFunction(functions, code)?.code
  if (!start) return undefined
  const stack: string[] = [start]
  const visited = new Set<string>()
  const walk = (at: string): string[] | undefined => {
    for (const next of calls.get(at) ?? []) {
      if (next === start) return [...stack, next]
      if (visited.has(next)) continue
      visited.add(next)
      stack.push(next)
      const found = walk(next)
      if (found) return found
      stack.pop()
    }
    return undefined
  }
  return walk(start)
}

/** The functions whose body calls `code`, directly or through others (they may not be called from it). */
export function callersOf(functions: readonly ProjectFunction[], code: string): string[] {
  const known = functions.map((f) => f.code)
  const out = new Set<string>()
  let frontier = [code.toLowerCase()]
  while (frontier.length) {
    const next: string[] = []
    for (const f of functions) {
      if (out.has(f.code)) continue
      const called = calledFunctions(f.body, known).map((c) => c.toLowerCase())
      if (called.some((c) => frontier.includes(c))) {
        out.add(f.code)
        next.push(f.code.toLowerCase())
      }
    }
    frontier = next
  }
  out.delete(findFunction(functions, code)?.code ?? code)
  return [...out]
}

/** What saving a function writes (feature §1): the library entry and its calculate concept. */
