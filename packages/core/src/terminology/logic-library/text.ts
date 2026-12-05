import type { Project } from '../../model/types.js'
import type { CallProblem } from '../../lang/call-binding.js'
import { parseConceptRef } from '../concept-ref.js'
import {
  type LibraryEntry,
  type ParsedLibrary,
  LOGIC_LIBRARY,
  LOGIC_LIBRARY_NAME,
  E_PARAM_TAG_UNKNOWN,
  type FunctionParam,
} from './types.js'

/** Reading and editing the CQL text of a library: entries, their ranges and doc-comment tags. */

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
