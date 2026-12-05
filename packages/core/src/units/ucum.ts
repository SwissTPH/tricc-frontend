import * as ucumModule from '@lhncbc/ucum-lhc'
import type { UcumUtils } from '@lhncbc/ucum-lhc'

/**
 * UCUM units (feature/20261127-decision-table-quantities.md §1): one small API over the NLM
 * reference library, so the rest of the code never depends on the library's own shapes. Used
 * by decision table columns, concept and question quantity units, and later the CQL checker.
 *
 * Conversions are rounded to 12 significant digits, so 1 a gives exactly 12 mo and a float
 * error never moves a value across a range bound; `tricc_oo` rounds the same way (shared
 * vectors `data/decision_tables/units.json` of `@tricc/test-data`).
 */

/** The FHIR system of UCUM units (`unit_system`). */
export const UCUM_SYSTEM = 'http://unitsofmeasure.org'

export interface UnitSuggestion {
  code: string
  name: string
}

export type UnitCheck =
  | { valid: true; code: string; name: string }
  | { valid: false; message: string; suggestions: UnitSuggestion[] }

export type Conversion =
  | { ok: true; value: number }
  | { ok: false; reason: 'invalid' | 'incommensurable'; message: string }

// The package is CommonJS marked __esModule, with no default export: Node hands its exports
// over as `default`, Vite's dev server by name (and `default` undefined). Take whichever is there.
const UcumLhcUtils = ucumModule.UcumLhcUtils ?? ucumModule.default.UcumLhcUtils

let utils: UcumUtils | undefined
/** The library loads its definitions (about 230 kB) on first use, not on import. */
function ucum(): UcumUtils {
  utils ??= UcumLhcUtils.getInstance()
  return utils
}

const checked = new Map<string, UnitCheck>()

/** Whether `code` is a UCUM unit (case-sensitive: `mL`, `kg`, `mo`, `Cel`), with suggestions. */
export function validateUnit(code: string): UnitCheck {
  const key = code.trim()
  const known = checked.get(key)
  if (known) return known
  const result = check(key)
  checked.set(key, result)
  return result
}

function check(code: string): UnitCheck {
  if (!code) return { valid: false, message: 'The unit is empty.', suggestions: [] }
  const r = ucum().validateUnitString(code, true)
  if (r.status === 'valid' && r.ucumCode === code) {
    return { valid: true, code, name: r.unit?.name ?? code }
  }
  const suggestions: UnitSuggestion[] = []
  const add = (s: string | null | undefined): void => {
    if (!s || s === code || suggestions.some((x) => x.code === s)) return
    const v = ucum().validateUnitString(s, false)
    if (v.status === 'valid' && v.ucumCode === s)
      suggestions.push({ code: s, name: v.unit?.name ?? s })
  }
  add(r.ucumCode)
  for (const group of r.suggestions ?? []) for (const [s] of group.units ?? []) add(s)
  // UCUM is case-sensitive; a case slip (Kg, ML) is the usual mistake.
  for (const variant of [code.toLowerCase(), caseFix(code)]) add(variant)
  for (const s of searchUnits(code, 5)) add(s.code)
  const hint = suggestions.length
    ? ` Did you mean ${suggestions
        .slice(0, 3)
        .map((s) => s.code)
        .join(', ')}?`
    : ''
  return {
    valid: false,
    message: `"${code}" is not a UCUM unit (they are case-sensitive: kg, g, mo, a, Cel, mL, mg).${hint}`,
    suggestions,
  }
}

/** `ML` → `mL`, `MG` → `mg`: the prefix lower case and a litre `L`. */
function caseFix(code: string): string {
  const lower = code.toLowerCase()
  return lower.endsWith('l') ? `${lower.slice(0, -1)}L` : lower
}

/**
 * `value` in `from` expressed in `to`. Not convertible when either is not a unit, or they
 * measure different things (`Cel` to `kg`).
 */
export function convert(value: number, from: string, to: string): Conversion {
  const a = from.trim()
  const b = to.trim()
  for (const u of [a, b]) {
    const v = validateUnit(u)
    if (!v.valid) return { ok: false, reason: 'invalid', message: v.message }
  }
  if (a === b) return { ok: true, value }
  const r = ucum().convertUnitTo(a, value, b)
  if (r.status !== 'succeeded' || typeof r.toVal !== 'number') {
    return {
      ok: false,
      reason: 'incommensurable',
      message: `${a} (${unitName(a)}) cannot be converted to ${b} (${unitName(b)}): they measure different things.`,
    }
  }
  return { ok: true, value: roundUnit(r.toVal) }
}

/** 12 significant digits: the conversion's float noise removed. Shared with `tricc_oo`. */
export function roundUnit(value: number): number {
  return Number(value.toPrecision(12))
}

/** Whether a value in one unit can be expressed in the other (both mass, both time…). */
export function sameKind(a: string, b: string): boolean {
  return convert(1, a, b).ok
}

/** The unit's name (`kilogram`), or the code itself when unknown. */
export function unitName(code: string): string {
  const v = validateUnit(code)
  return v.valid ? v.name : code
}

/** Units commonly used in clinical forms, offered first by the completion. */
export const COMMON_UNITS: readonly string[] = [
  'kg',
  'g',
  'mo',
  'a',
  'wk',
  'd',
  'h',
  'min',
  'Cel',
  'mL',
  'L',
  'mg',
  'ug',
  'cm',
  'mm',
  'mm[Hg]',
  '/min',
  '%',
  'g/dL',
  'mg/kg',
  'mmol/L',
  '{tablet}',
]

/**
 * Words authors type for a unit, mapped to its UCUM code: the library's synonyms do not know
 * them (`celsius`, `mmhg`, `tablet`) or rank them poorly.
 */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  celsius: ['Cel'],
  centigrade: ['Cel'],
  fahrenheit: ['[degF]'],
  mmhg: ['mm[Hg]'],
  'mm hg': ['mm[Hg]'],
  mercury: ['mm[Hg]'],
  bpm: ['/min'],
  beat: ['/min'],
  breath: ['/min'],
  'per minute': ['/min'],
  tablet: ['{tablet}'],
  tab: ['{tablet}'],
  capsule: ['{capsule}'],
  sachet: ['{sachet}'],
  puff: ['{puff}'],
  drop: ['[drp]'],
  percent: ['%'],
  iu: ['[IU]'],
  'international unit': ['[IU]'],
  kilo: ['kg'],
  kilogram: ['kg'],
  gram: ['g'],
  milligram: ['mg'],
  microgram: ['ug'],
  liter: ['L'],
  milliliter: ['mL'],
  meter: ['m'],
  centimeter: ['cm'],
  millimeter: ['mm'],
  year: ['a'],
  yr: ['a'],
  month: ['mo'],
  week: ['wk'],
  day: ['d'],
  hour: ['h'],
  hr: ['h'],
  minute: ['min'],
  second: ['s'],
  sec: ['s'],
}

/**
 * What an author may type for a unit name, as the library spells it: lower case, US spelling
 * (`litre` → `liter`), and the singular (`months` → `month`).
 */
function variants(text: string): string[] {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/litre/g, 'liter')
    .replace(/metre/g, 'meter')
  const out = [t]
  const singular = t.replace(/(?<=\w{2})s\b/g, '')
  if (singular !== t) out.push(singular)
  return out
}

/** Whether `name` (`month`, `Liters`) is what the author typed, ignoring case and plural. */
function sameName(name: string, words: string[]): boolean {
  return variants(name).some((n) => words.includes(n))
}

/**
 * Units for a completion list, best first. Searched by code (`mo`) and by name, as an author
 * would type it (`month`, `months`, `millilitre`, `celsius`, `tablet`); a valid code typed in
 * full comes first, then a unit whose name is the word typed, then the common units.
 */
export function suggestUnits(text: string, limit = 12): UnitSuggestion[] {
  const raw = text.trim()
  if (!raw) return COMMON_UNITS.slice(0, limit).map((code) => ({ code, name: unitName(code) }))
  const words = variants(raw)
  const candidates = new Map<string, string>()
  const add = (code: string, name?: string): void => {
    if (candidates.has(code)) return
    if (name !== undefined) candidates.set(code, name)
    else {
      const v = validateUnit(code)
      if (v.valid) candidates.set(code, v.name)
    }
  }
  add(raw)
  add(caseFix(raw))
  for (const code of COMMON_UNITS) add(code)
  for (const [alias, codes] of Object.entries(ALIASES)) {
    if (words.some((w) => w.length >= 2 && alias.startsWith(w))) codes.forEach((c) => add(c))
  }
  for (const w of words) for (const s of searchUnits(w, 30)) add(s.code, s.name)

  const common = new Set(COMMON_UNITS)
  const score = (code: string, name: string): number => {
    const lowerName = name.toLowerCase()
    if (code === raw) return 0
    if (sameName(name, words)) return 1
    if (Object.entries(ALIASES).some(([a, cs]) => cs.includes(code) && words.includes(a))) return 1
    if (code.toLowerCase() === raw.toLowerCase()) return 2
    if (code.toLowerCase().startsWith(raw.toLowerCase())) return 3
    if (words.some((w) => lowerName.startsWith(w))) return 3
    if (
      Object.entries(ALIASES).some(
        ([a, cs]) => cs.includes(code) && words.some((w) => a.startsWith(w)),
      )
    )
      return 4
    if (words.some((w) => lowerName.includes(w))) return 5
    return 9
  }
  return [...candidates]
    .map(([code, name]) => ({ code, name, s: score(code, name) }))
    .filter((c) => c.s < 9)
    .sort(
      (a, b) =>
        a.s - b.s ||
        Number(common.has(b.code)) - Number(common.has(a.code)) ||
        a.code.length - b.code.length ||
        a.code.localeCompare(b.code),
    )
    .slice(0, limit)
    .map(({ code, name }) => ({ code, name }))
}

function searchUnits(text: string, limit: number): UnitSuggestion[] {
  if (text.length < 2) return []
  const r = ucum().checkSynonyms(text)
  if (r.status !== 'succeeded' || !r.units) return []
  return r.units.slice(0, limit).map((u) => ({ code: u.code, name: u.name }))
}
