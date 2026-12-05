import { describe, expect, it } from 'vitest'
import { convert, sameKind, suggestUnits, validateUnit } from './ucum.js'
import { triccTestJson } from '../__fixtures__/tricc-test-data.js'

const vectors = triccTestJson<{
  valid: string[]
  invalid: { unit: string; suggest?: string }[]
  conversions: { value: number; from: string; to: string; result: number }[]
  incommensurable: { from: string; to: string }[]
}>('data/decision_tables/units.json')

describe('UCUM units (shared vectors)', () => {
  for (const unit of vectors.valid) {
    it(`${unit} is valid`, () => expect(validateUnit(unit).valid).toBe(true))
  }
  for (const c of vectors.invalid) {
    it(`${JSON.stringify(c.unit)} is not`, () => {
      const r = validateUnit(c.unit)
      expect(r.valid).toBe(false)
      if (c.suggest && !r.valid) expect(r.suggestions.map((s) => s.code)).toContain(c.suggest)
    })
  }
  for (const c of vectors.conversions) {
    it(`${c.value} ${c.from} → ${c.to}`, () => {
      expect(convert(c.value, c.from, c.to)).toEqual({ ok: true, value: c.result })
    })
  }
  for (const c of vectors.incommensurable) {
    it(`${c.from} does not convert to ${c.to}`, () => {
      const r = convert(1, c.from, c.to)
      expect(r.ok ? 'ok' : r.reason).toBe('incommensurable')
      expect(sameKind(c.from, c.to)).toBe(false)
    })
  }
})

describe('suggestUnits', () => {
  it('offers the common units first, then synonyms', () => {
    expect(suggestUnits('k')[0]).toEqual({ code: 'kg', name: 'kilogram' })
    expect(suggestUnits('milligram').map((s) => s.code)).toContain('mg')
    expect(suggestUnits('').length).toBeGreaterThan(5)
  })
  it('finds a unit by the word an author types, best match first', () => {
    const first = (t: string) => suggestUnits(t)[0]?.code
    expect(first('mo')).toBe('mo')
    expect(first('month')).toBe('mo')
    expect(first('months')).toBe('mo')
    expect(first('Months')).toBe('mo')
    expect(first('year')).toBe('a')
    expect(first('years')).toBe('a')
    expect(first('days')).toBe('d')
    expect(first('weeks')).toBe('wk')
    expect(first('kilo')).toBe('kg')
    expect(first('litre')).toBe('L')
    expect(first('millilitre')).toBe('mL')
    expect(first('milliliters')).toBe('mL')
    expect(first('celsius')).toBe('Cel')
    expect(first('mmhg')).toBe('mm[Hg]')
    expect(first('tablet')).toBe('{tablet}')
    expect(first('bpm')).toBe('/min')
    expect(first('mg/kg/d')).toBe('mg/kg/d')
  })
  it('says why an unknown unit is wrong', () => {
    expect(convert(1, 'Kg', 'g')).toMatchObject({ ok: false, reason: 'invalid' })
  })
})
