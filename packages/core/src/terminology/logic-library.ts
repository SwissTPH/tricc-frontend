import type { CodeSystem, Concept, Project } from '../model/types.js'
import type { CallProblem } from '../lang/call-binding.js'
import { calculateCodeSystem, emptyCodeSystem, projectDictionaries } from './dictionaries.js'
import { parseConceptRef } from './concept-ref.js'
import { cyclicNodes } from '../model/graph.js'

/**
 * The project's CQL libraries read as entries (feature/20261201-calculate-functions.md §1).
 *
 * Every `define function` and `define "name"` of every library in `project.libraries`, with its
 * range in the text and the tags of its doc comment, read as the engine reads them
 * (`tricc_oo/converters/cql_library.py`):
 *
 * ```cql
 * /*
 *  * @param.age: fallback=age_years retrievals=#age_years
 *  *\/
 * define function IsAdult(age Integer, declared Boolean) returns Boolean:
 *   Coalesce(declared, age >= 18)
 * ```
 *
 * An entry is written back by replacing its range only (`replaceEntry`), so comments, the other
 * defines and the order of the file are kept. A library that does not scan (an unclosed comment,
 * string or bracket) is never rewritten.
 */

/** Key of the logic library in `project.libraries`: the file `cql/logic.cql`. */
export const LOGIC_LIBRARY = 'logic'
/** Its CQL library name. */
export const LOGIC_LIBRARY_NAME = 'Logic'

/** The calculate dictionary extensions a function may carry (tricc#101 §1). */
export const FUNCTION_PARAMETER_URL = 'http://tricc.org/fhir/StructureDefinition/function-parameter'
export const FUNCTION_BODY_URL = 'http://tricc.org/fhir/StructureDefinition/function-body'

export const E_FUNCTION_TWICE = 'E_FUNCTION_TWICE'
export const E_FUNCTION_SIGNATURE_MISMATCH = 'E_FUNCTION_SIGNATURE_MISMATCH'
export const E_PARAM_TAG_UNKNOWN = 'E_PARAM_TAG_UNKNOWN'

export interface FunctionParam {
  name: string
  /** As written (`Integer`, `FHIR.decimal`); a dictionary parameter may have the TRICC type. */
  type: string
  /** Concept code whose latest value a left-out argument takes. */
  fallback?: string
  /** The fallback's dictionary when the tag names it (`fallback=system|code`), as written. */
  fallbackSystem?: string
  /** Retrieval codes (`#code`) a left-out argument may read, in order. */
  retrievals?: string[]
}

export type FunctionSource = 'library' | 'dictionary'

export interface ProjectFunction {
  code: string
  params: FunctionParam[]
  /** The return type as written in the library, else the dictionary `dataType`. */
  returns: string
  /** The body as written; empty for a declaration (`external`). */
  body: string
  /** The library it is defined in (key of `project.libraries`); '' when only in the dictionary. */
  library: string
  /** Where it is described: the library, the calculate dictionary, or both. */
  sources: FunctionSource[]
  /** `@description`, if any. */
  description?: string
  /** Every doc-comment tag, names lower-cased, values as written. */
  tags: Record<string, string>
  /** Declared only (`external`, or no body anywhere). */
  external: boolean
  /** `@retrieve: false`: the value depends on its arguments only. */
  pure: boolean
  /** Problems found reading its tags or linking it (`E_PARAM_TAG_UNKNOWN`, …). */
  problems: CallProblem[]
}

/** One `define` of a library. */
export interface LibraryEntry {
  library: string
  kind: 'function' | 'define'
  /** The name, without quotes. */
  code: string
  /** `[from, to)` in the library text: the doc comment (if any) through the end of the body. */
  range: [number, number]
  /** The text of `range`. */
  text: string
  /** Offset of `define`. */
  defineAt: number
  tags: Record<string, string>
  /** The expression after `:`, as written (trimmed); `external` for a declaration. */
  body: string
  /** A function's parameters and return type, as written. */
  params?: { name: string; type: string }[]
  returns?: string
  /** The header could not be read. */
  error?: string
}

export interface ParsedLibrary {
  /** Key in `project.libraries`. */
  key: string
  /** `library <name>`, if declared. */
  name?: string
  entries: LibraryEntry[]
  /** The text does not scan: entries are shown as text and never rewritten. */
  error?: string
}

const STATEMENT =
  /^(library|using|include|codesystem|valueset|code|concept|parameter|context|define)\b/

interface Scan {
  /** Statement starts (offset of the keyword), in order. */
  statements: { at: number; keyword: string }[]
  /** Block comments `[from, to)`. */
  comments: [number, number][]
  /** Offset just after the last code character (not whitespace, not a comment) before `i`. */
  codeEnd: number[]
  error?: string
}

/** Comments, strings and brackets, enough to find the top-level statements. */
function scan(text: string): Scan {
  const statements: Scan['statements'] = []
  const comments: [number, number][] = []
  const codeEnd: number[] = new Array(text.length + 1).fill(0)
  let depth = 0
  let lineStart = true
  let lastCode = 0
  let error: string | undefined
  const lineOf = (at: number) => text.slice(0, at).split('\n').length
  let i = 0
  while (i < text.length) {
    codeEnd[i] = lastCode
    const ch = text[i]!
    const next = text[i + 1]
    if (ch === '/' && next === '*') {
      const close = text.indexOf('*/', i + 2)
      const end = close < 0 ? text.length : close + 2
      if (close < 0) error ??= `A comment opened at line ${lineOf(i)} is never closed (*/).`
      comments.push([i, end])
      for (let k = i; k < end; k++) codeEnd[k] = lastCode
      i = end
      continue
    }
    if (ch === '/' && next === '/') {
      const nl = text.indexOf('\n', i)
      const end = nl < 0 ? text.length : nl
      for (let k = i; k < end; k++) codeEnd[k] = lastCode
      i = end
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      let k = i + 1
      while (k < text.length && text[k] !== ch && text[k] !== '\n') k += text[k] === '\\' ? 2 : 1
      if (text[k] !== ch) {
        error ??= `A text or name opened at line ${lineOf(i)} is never closed (${ch}).`
        k = Math.min(k, text.length - 1)
      }
      for (let j = i; j <= k; j++) codeEnd[j] = lastCode
      lastCode = k + 1
      lineStart = false
      i = k + 1
      continue
    }
    if (ch === '\n') {
      lineStart = true
      i++
      continue
    }
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (lineStart && depth === 0 && /[a-z]/.test(ch)) {
      const m = STATEMENT.exec(text.slice(i, i + 12))
      if (m) statements.push({ at: i, keyword: m[1]! })
    }
    lineStart = false
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth--
      if (depth < 0) {
        error ??= `Line ${lineOf(i)} closes a bracket that was never opened.`
        depth = 0
      }
    }
    lastCode = i + 1
    i++
  }
  codeEnd[text.length] = lastCode
  if (depth > 0) error ??= 'A bracket is never closed.'
  return { statements, comments, codeEnd, ...(error ? { error } : {}) }
}

const TAG = /^@(?<name>[A-Za-z_][A-Za-z0-9_.-]*)\s*:?\s*(?<value>.*)$/

/** `{tag: value}` from a comment body, names lower-cased; a line without `@` continues. */
export function parseTags(comment: string): Record<string, string> {
  const body = comment.replace(/^\/\*/, '').replace(/\*\/$/, '')
  const tags: Record<string, string> = {}
  let current: string | undefined
  for (const raw of body.split('\n')) {
    const line = raw.trim().replace(/^\*+/, '').trim()
    const m = TAG.exec(line)
    if (m) {
      current = m.groups!['name']!.toLowerCase()
      tags[current] = m.groups!['value']!.trim()
    } else if (current && line) {
      tags[current] = `${tags[current]} ${line}`.trim()
    }
  }
  return tags
}

const unquote = (s: string) => s.trim().replace(/^(["`])(.*)\1$/, '$2')

/** Split `text` at top-level commas (brackets and `<…>` nest). */
function topLevelSplit(text: string, sep = ','): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if ('([{<'.includes(ch)) depth++
    else if (')]}>'.includes(ch)) depth--
    else if (ch === sep && depth === 0) {
      out.push(text.slice(start, i))
      start = i + 1
    }
  }
  out.push(text.slice(start))
  return out.map((s) => s.trim()).filter(Boolean)
}

/** The index of the first top-level `:` in `text`, -1 if none. */
function topLevelColon(text: string): number {
  let depth = 0
  let quote: string | undefined
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (ch === quote) quote = undefined
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch
    else if ('([{<'.includes(ch)) depth++
    else if (')]}>'.includes(ch)) depth--
    else if (ch === ':' && depth === 0) return i
  }
  return -1
}

const FUNCTION_HEAD =
  /^define\s+(?:(?:public|private)\s+)?(?:fluent\s+)?function\s+("[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_]*)\s*\(/
const DEFINE_HEAD =
  /^define\s+(?:(?:public|private)\s+)?("[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_.]*)\s*:/

function readEntry(library: string, text: string, from: number, defineAt: number, to: number) {
  const own = text.slice(defineAt, to)
  const entry: LibraryEntry = {
    library,
    kind: 'define',
    code: '',
    range: [from, to],
    text: text.slice(from, to),
    defineAt,
    tags: from < defineAt ? parseTags(text.slice(from, defineAt).trim()) : {},
    body: '',
  }
  const fn = FUNCTION_HEAD.exec(own)
  if (fn) {
    entry.kind = 'function'
    entry.code = unquote(fn[1]!)
    const open = fn[0].length - 1
    let depth = 0
    let close = -1
    for (let i = open; i < own.length; i++) {
      if (own[i] === '(') depth++
      else if (own[i] === ')' && --depth === 0) {
        close = i
        break
      }
    }
    if (close < 0)
      return { ...entry, error: `function ${entry.code}: its parameters are not closed.` }
    entry.params = topLevelSplit(own.slice(open + 1, close)).map((p) => {
      const m = /^("[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_]*)\s+([\s\S]+)$/.exec(p)
      return m ? { name: unquote(m[1]!), type: m[2]!.trim() } : { name: unquote(p), type: '' }
    })
    const rest = own.slice(close + 1)
    const colon = topLevelColon(rest)
    if (colon < 0) return { ...entry, error: `function ${entry.code}: ":" and a body are missing.` }
    const returns = /^\s*returns\s+([\s\S]+?)\s*$/.exec(rest.slice(0, colon))
    if (returns) entry.returns = returns[1]!
    else if (rest.slice(0, colon).trim())
      return { ...entry, error: `function ${entry.code}: "returns <type>" is not readable.` }
    entry.body = rest.slice(colon + 1).trim()
    return entry
  }
  const def = DEFINE_HEAD.exec(own)
  if (def) {
    entry.code = unquote(def[1]!)
    entry.body = own.slice(def[0].length).trim()
    return entry
  }
  const name = /^define\s+(?:(?:public|private)\s+)?("[^"]+"|\S+)/.exec(own)?.[1]
  return {
    ...entry,
    code: name ? unquote(name) : '',
    error: 'This define is not readable: write define "name": <expression>.',
  }
}

/** Every `define` of one library, in file order, with its doc comment. */
export function readLibrary(key: string, text: string): ParsedLibrary {
  const s = scan(text)
  const parsed: ParsedLibrary = { key, entries: [] }
  if (s.error) parsed.error = s.error
  const lib = s.statements.find((st) => st.keyword === 'library')
  if (lib) {
    const m = /^library\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_.]*)/.exec(text.slice(lib.at))
    if (m) parsed.name = unquote(m[1]!)
  }
  s.statements.forEach((st, i) => {
    if (st.keyword !== 'define') return
    const nextAt = s.statements[i + 1]?.at ?? text.length
    const to = s.codeEnd[nextAt] ?? nextAt
    // The doc comment: the last block comment before `define` with only blanks between.
    let from = st.at
    const comment = [...s.comments].reverse().find(([, end]) => end <= st.at)
    if (comment && /^\s*$/.test(text.slice(comment[1], st.at))) {
      const previous = i > 0 ? s.statements[i - 1]!.at : -1
      if (comment[0] > previous) from = comment[0]
    }
    parsed.entries.push(readEntry(key, text, from, st.at, Math.max(to, st.at)))
  })
  return parsed
}

/** Every library of the project, read. Sorted by key. */
// Snapshots are immutable and share an unchanged `libraries` record (R1), so the parse is kept
// per record object (fix/20261204-project-rescans.md R3).
const parsedLibraries = new WeakMap<object, ParsedLibrary[]>()

/**
 * Every library, parsed, by key. Kept per `project.libraries` object: change a project's
 * libraries by giving it a new record, not in place.
 */
export function projectLibraries(project: Pick<Project, 'libraries'>): ParsedLibrary[] {
  const known = parsedLibraries.get(project.libraries)
  if (known) return [...known]
  const parsed = Object.keys(project.libraries)
    .sort()
    .map((key) => readLibrary(key, project.libraries[key] ?? ''))
  parsedLibraries.set(project.libraries, parsed)
  return [...parsed]
}

/** Every entry of every library. */
export function libraryEntries(project: Pick<Project, 'libraries'>): LibraryEntry[] {
  return projectLibraries(project).flatMap((l) => l.entries)
}

/** The entry `code` of a library text (exact name first, then case-insensitive). */
export function findEntry(
  parsed: ParsedLibrary,
  code: string,
  kind?: LibraryEntry['kind'],
): LibraryEntry | undefined {
  const of = parsed.entries.filter((e) => !kind || e.kind === kind)
  return (
    of.find((e) => e.code === code) ?? of.find((e) => e.code.toLowerCase() === code.toLowerCase())
  )
}

/**
 * The library text with one entry replaced (or appended, after a blank line, when it is not
 * there yet). Only that entry's range changes.
 *
 * @throws Error when the library does not scan: it is never rewritten.
 */
export function replaceEntry(
  key: string,
  text: string,
  code: string,
  entryText: string,
  kind?: LibraryEntry['kind'],
): string {
  const parsed = readLibrary(key, text)
  if (parsed.error) throw new Error(`The library ${key} is not readable (${parsed.error}).`)
  const entry = findEntry(parsed, code, kind)
  if (entry) return text.slice(0, entry.range[0]) + entryText + text.slice(entry.range[1])
  const base = text.replace(/\s*$/, '')
  return `${base}${base ? '\n\n' : ''}${entryText}\n`
}

/** The library text without one entry (and the blank line after it). */
export function removeEntry(
  key: string,
  text: string,
  code: string,
  kind?: LibraryEntry['kind'],
): string {
  const parsed = readLibrary(key, text)
  if (parsed.error) throw new Error(`The library ${key} is not readable (${parsed.error}).`)
  const entry = findEntry(parsed, code, kind)
  if (!entry) return text
  const after = text.slice(entry.range[1]).replace(/^[ \t]*\n(?:[ \t]*\n)*/, '')
  const before = text.slice(0, entry.range[0])
  return after ? before + after : before.replace(/\s*$/, '\n')
}

/** A new library file: the `library` line only. */
export function newLibraryText(name: string): string {
  return `library ${name} version '1.0.0'\n`
}

/** The CQL library name for a key: `logic` → `Logic`. */
export function libraryNameFor(key: string): string {
  return key === LOGIC_LIBRARY
    ? LOGIC_LIBRARY_NAME
    : key.replace(/(^|[^A-Za-z0-9])([a-z])/g, (_, __, c: string) => c.toUpperCase())
}

// --- parameters -------------------------------------------------------------

/**
 * `fallback=<concept> retrievals=#a,#b` → `{fallback, retrievals}` (engine `parse_param_tag`).
 * The concept is `code` or `system|code` (concept-ref.ts); a `system."code"` fallback keeps the
 * code.
 */
export function parseParamTag(
  value: string,
  fn: string,
  param: string,
): {
  fallback?: string
  fallbackSystem?: string
  retrievals: string[]
  problem?: CallProblem
} {
  let fallback: string | undefined
  let fallbackSystem: string | undefined
  const retrievals: string[] = []
  let key: string | undefined
  for (let token of value.replace(/,/g, ' ').split(/\s+/).filter(Boolean)) {
    if (token.includes('=')) {
      const at = token.indexOf('=')
      key = token.slice(0, at).trim().toLowerCase()
      token = token.slice(at + 1)
      if (key !== 'fallback' && key !== 'retrievals') {
        return {
          retrievals,
          problem: {
            code: E_PARAM_TAG_UNKNOWN,
            message: `Function ${fn}, parameter ${param}: "${key}" is not a parameter setting (use fallback= and retrievals=).`,
          },
        }
      }
      if (!token) continue
    }
    if (key === 'fallback') {
      if (token.endsWith('"')) {
        fallback = token.split('.').pop()!.replace(/"/g, '')
        fallbackSystem = undefined
      } else {
        const ref = parseConceptRef(token)
        fallback = ref.code
        fallbackSystem = ref.system
      }
    } else if (key === 'retrievals') retrievals.push(token)
    else {
      return {
        retrievals,
        problem: {
          code: E_PARAM_TAG_UNKNOWN,
          message: `Function ${fn}, parameter ${param}: "${token}" has no setting name (fallback=…).`,
        },
      }
    }
  }
  return {
    ...(fallback ? { fallback } : {}),
    ...(fallback && fallbackSystem ? { fallbackSystem } : {}),
    retrievals,
  }
}

/** The tag value for a parameter's fallback and retrievals; empty when it has neither. */
export function paramTagValue(
  p: Pick<FunctionParam, 'fallback' | 'fallbackSystem' | 'retrievals'>,
): string {
  const parts: string[] = []
  if (p.fallback)
    parts.push(`fallback=${p.fallbackSystem ? `${p.fallbackSystem}|${p.fallback}` : p.fallback}`)
  if (p.retrievals?.length) parts.push(`retrievals=${p.retrievals.join(',')}`)
  return parts.join(' ')
}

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

type Ext = { url?: string; extension?: Ext[]; [key: string]: unknown }

function extensionsOf(concept: Concept): Ext[] {
  const list = concept.extra?.['extension']
  return Array.isArray(list) ? (list as Ext[]) : []
}

/** Whether a concept carries a function (parameters or a body as dictionary extensions). */
export function hasDictionaryFunction(concept: Concept): boolean {
  return extensionsOf(concept).some(
    (e) => e.url === FUNCTION_PARAMETER_URL || e.url === FUNCTION_BODY_URL,
  )
}

/** A dictionary function (a project written by another tool), as the engine reads it. */
export function dictionaryFunction(concept: Concept): ProjectFunction | undefined {
  const exts = extensionsOf(concept)
  if (!hasDictionaryFunction(concept)) return undefined
  const problems: CallProblem[] = []
  const params: FunctionParam[] = []
  for (const e of exts.filter((x) => x.url === FUNCTION_PARAMETER_URL)) {
    const p: FunctionParam = { name: '', type: '' }
    for (const sub of e.extension ?? []) {
      const v = (sub['valueString'] ?? sub['valueCode']) as string | undefined
      if (sub.url === 'name') p.name = String(v ?? '')
      else if (sub.url === 'type') p.type = String(v ?? '')
      else if (sub.url === 'fallback') {
        const coding = sub['valueCoding'] as { code?: string } | undefined
        const code = coding?.code ?? v
        if (code) p.fallback = String(code)
      } else if (sub.url === 'retrieval' || sub.url === 'retrievals') {
        if (v) (p.retrievals ??= []).push(...String(v).split(/\s+/).filter(Boolean))
      } else {
        problems.push({
          code: E_PARAM_TAG_UNKNOWN,
          message: `Function ${concept.code}: "${sub.url}" is not a parameter field.`,
        })
      }
    }
    params.push(p)
  }
  const body = exts.find((x) => x.url === FUNCTION_BODY_URL)?.['valueExpression'] as
    { expression?: string } | undefined
  return {
    code: concept.code,
    params,
    returns: concept.dataType ?? '',
    body: body?.expression ?? '',
    library: '',
    sources: ['dictionary'],
    tags: {},
    external: !body?.expression,
    pure: false,
    problems,
  }
}

/** The concept with the function extensions removed (they move to the library). */
export function withoutDictionaryFunction(concept: Concept): Concept {
  const kept = extensionsOf(concept).filter(
    (e) => e.url !== FUNCTION_PARAMETER_URL && e.url !== FUNCTION_BODY_URL,
  )
  const extra = { ...(concept.extra ?? {}) }
  if (kept.length) extra['extension'] = kept
  else delete extra['extension']
  const next: Concept = { ...concept }
  if (Object.keys(extra).length) next.extra = extra
  else delete next.extra
  return next
}

// --- types ---------------------------------------------------------------------

const CQL_TO_DATA_TYPE: Record<string, string> = {
  boolean: 'boolean',
  integer: 'integer',
  long: 'integer',
  decimal: 'decimal',
  string: 'string',
  date: 'date',
  datetime: 'dateTime',
  quantity: 'quantity',
  code: 'coded',
  coding: 'coded',
  concept: 'coded',
  codeableconcept: 'coded',
}

/** The dictionary data type of a CQL type (`Boolean`, `System.Decimal`, `FHIR.decimal`). */
export function dataTypeOfCql(type: string): string | undefined {
  return CQL_TO_DATA_TYPE[type.trim().split('.').pop()!.toLowerCase()]
}

/** The CQL type written for a dictionary data type. */
export function cqlTypeOf(dataType: string): string {
  const map: Record<string, string> = {
    boolean: 'Boolean',
    integer: 'Integer',
    decimal: 'Decimal',
    string: 'String',
    date: 'Date',
    dateTime: 'DateTime',
    quantity: 'Quantity',
    coded: 'Code',
  }
  return map[dataType] ?? dataType
}

/** The types a function or parameter can have, as the editor offers them. */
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

/** The calculate concept of a function: its label and translations (tricc#101 §1). */
export function functionConcept(project: Project, code: string): Concept | undefined {
  const cs: CodeSystem | undefined = calculateCodeSystem(project)
  return cs?.concepts[code]
}

/** What saving a function writes (feature §1): the library entry and its calculate concept. */
export interface FunctionSave {
  library: string
  code: string
  /** The entry text (doc comment and `define function`). */
  text: string
  /** The code it had, when renamed: that entry is removed. */
  previous?: string
  /** The calculate dictionary, when it must be created first. */
  createCodeSystem?: CodeSystem
  system: string
  /** The calculate concept: label kept, `dataType` = the return type, dictionary extensions moved out. */
  concept: Concept
  /** The concept code it had, when renamed: that concept is removed. */
  previousConcept?: string
}

/**
 * Plan the save of a function from its page. It goes to its own library, else the logic
 * library. The calculate concept with the same code holds its label (created when missing, its
 * `dataType` kept equal to the return type); `function-parameter` / `function-body` extensions
 * a project written by another tool left on it are dropped, since the library now holds them.
 */
export function planFunctionSave(
  project: Project,
  draft: FunctionDraft & { label?: string },
  opts: { library?: string; previous?: string } = {},
): FunctionSave {
  const library = opts.library || LOGIC_LIBRARY
  const dictionary = calculateCodeSystem(project)
  let createCodeSystem: CodeSystem | undefined
  let system = dictionary?.url
  if (!dictionary) {
    createCodeSystem = emptyCodeSystem(
      projectDictionaries(project).find((d) => d.kind === 'calculate')!,
    )
    system = createCodeSystem.url
  }
  const renamed = opts.previous && opts.previous !== draft.code ? opts.previous : undefined
  const existing =
    dictionary?.concepts[draft.code] ?? (renamed ? dictionary?.concepts[renamed] : undefined)
  const base: Concept = existing
    ? withoutDictionaryFunction(existing)
    : { system: system!, code: draft.code, designations: [] }
  const concept: Concept = { ...base, system: system!, code: draft.code }
  const dataType = dataTypeOfCql(draft.returns)
  if (dataType) concept.dataType = dataType
  if (draft.label !== undefined) {
    if (draft.label) concept.display = draft.label
    else delete concept.display
  }
  return {
    library,
    code: draft.code,
    text: functionEntryText(draft),
    ...(renamed ? { previous: renamed } : {}),
    ...(createCodeSystem ? { createCodeSystem } : {}),
    system: system!,
    concept,
    ...(renamed && dictionary?.concepts[renamed] ? { previousConcept: renamed } : {}),
  }
}
