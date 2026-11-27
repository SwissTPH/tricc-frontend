import ucumPkg from '@lhncbc/ucum-lhc'

/**
 * UCUM units (feature/20261127-decision-table-quantities.md §1): one small API over the NLM
 * reference library, so the rest of the code never depends on the library's own shapes. Used
 * by decision table columns, concept and question quantity units, and later the CQL checker.
 *
 * Conversions are rounded to 12 significant digits, so 1 a gives exactly 12 mo and a float
 * error never moves a value across a range bound; `tricc_oo` rounds the same way (shared
 * vectors `decision-table/__vectors__/units.json`).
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

let utils: ucumPkg.UcumUtils | undefined
/** The library loads its definitions (about 230 kB) on first use, not on import. */
function ucum(): ucumPkg.UcumUtils {
  utils ??= ucumPkg.UcumLhcUtils.getInstance()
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
 * Units for a completion list: the common ones whose code or name starts with the text, then
 * the library's synonyms search (`milligram` → `mg`, `mg/dL`…).
 */
export function suggestUnits(text: string, limit = 12): UnitSuggestion[] {
  const t = text.trim().toLowerCase()
  const out: UnitSuggestion[] = []
  const push = (s: UnitSuggestion): void => {
    if (out.length < limit && !out.some((x) => x.code === s.code)) out.push(s)
  }
  for (const code of COMMON_UNITS) {
    const name = unitName(code)
    if (!t || code.toLowerCase().startsWith(t) || name.toLowerCase().startsWith(t))
      push({ code, name })
  }
  if (t) {
    const exact = validateUnit(text.trim())
    if (exact.valid) push({ code: exact.code, name: exact.name })
    for (const s of searchUnits(t, limit)) push(s)
  }
  return out
}

function searchUnits(text: string, limit: number): UnitSuggestion[] {
  if (text.length < 2) return []
  const r = ucum().checkSynonyms(text)
  if (r.status !== 'succeeded' || !r.units) return []
  return r.units.slice(0, limit).map((u) => ({ code: u.code, name: u.name }))
}
