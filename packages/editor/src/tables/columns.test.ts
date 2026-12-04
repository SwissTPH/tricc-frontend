import { describe, expect, it } from 'vitest'
import type { TableColumn } from '@tricc/core'
import { columnLabel, columnTypeOf, parseTestValue } from './TablesView.js'

const col = (type: TableColumn['type'], unit?: string): TableColumn => ({
  name: 'weight',
  type,
  ...(unit !== undefined ? { unit } : {}),
})

describe('table column helpers', () => {
  it('maps a concept data type to a column type, and leaves the rest alone', () => {
    for (const t of ['integer', 'decimal', 'boolean', 'string', 'quantity']) {
      expect(columnTypeOf(t)).toBe(t)
    }
    expect(columnTypeOf('date')).toBeUndefined()
    expect(columnTypeOf(undefined)).toBeUndefined()
  })

  it('labels a quantity column with its unit, or a question mark when it has none', () => {
    expect(columnLabel(col('quantity', 'kg'))).toBe('weight (kg)')
    expect(columnLabel(col('quantity', ''))).toBe('weight (?)')
    expect(columnLabel(col('quantity'))).toBe('weight (?)')
    expect(columnLabel(col('integer', 'kg'))).toBe('weight')
  })

  it('reads a test value by column type', () => {
    expect(parseTestValue('  ', col('integer'))).toBeNull()
    expect(parseTestValue('true', col('boolean'))).toBe(true)
    expect(parseTestValue('yes', col('boolean'))).toBe(false)
    expect(parseTestValue(' as typed ', col('string'))).toBe(' as typed ')
    expect(parseTestValue(' 12 ', col('integer'))).toBe(12)
    expect(parseTestValue('-1,5', col('decimal'))).toBe(-1.5)
    expect(parseTestValue('abc', col('integer'))).toBeNull()
  })

  it('reads a quantity with its unit, and refuses a unit on a plain number', () => {
    expect(parseTestValue('11500 g', col('quantity', 'kg'))).toEqual({ value: 11500, unit: 'g' })
    expect(parseTestValue('3', col('quantity', 'kg'))).toBe(3)
    expect(parseTestValue('3 kg', col('integer'))).toBeNull()
  })
})
