import { describe, expect, it } from 'vitest'
import { FUNCTIONS } from '@tricc/core/lang'
import {
  FUNCTION_LABELS,
  functionCallText,
  functionHelp,
  functionHelpByOutput,
} from './function-labels.js'
import { readableCql, type ReadableCql } from './readable.js'
import type { ExpressionName } from './names.js'

const names = new Map<string, ExpressionName>([
  ['w', { code: 'w', label: 'Weight', source: 'concept' }],
  ['fever', { code: 'fever', label: 'Fever', source: 'question' }],
])
const ctx = {
  names,
  paramLabel: (n: string) => (n === 'limit' ? 'Upper limit' : undefined),
  tables: { dose: { id: 'dose', title: 'Paracetamol dose' } },
}

const show = (r: ReadableCql) =>
  r.lines.map((l) => '  '.repeat(l.indent) + l.segments.map((s) => s.text).join(''))

describe('readableCql', () => {
  it('shows labels, settings, operator words and function labels', () => {
    const r = readableCql('"w" >= {{limit}} and AgeInMonths() < 60', ctx)
    expect(show(r)).toEqual(['Weight ≥ Upper limit', 'and age in months < 60'])
    expect(r.lines[0]!.segments[0]).toMatchObject({ kind: 'name', code: 'w', source: [0, 3] })
    expect(r.lines[1]!.segments[2]).toMatchObject({
      kind: 'function',
      code: 'AgeInMonths',
      source: [21, 34],
    })
  })

  it('writes = and != as words and keeps unknown names as codes', () => {
    const r = readableCql('"fever" = true or "x" != 1', ctx)
    expect(show(r)).toEqual(['Fever is true', 'or x is not 1'])
    expect(r.lines[1]!.segments.find((s) => s.kind === 'name')).toMatchObject({ unknown: true })
  })

  it('shows a table call by its title and keeps its inputs', () => {
    expect(show(readableCql(`DMN('dose', "w", 3)`, ctx))).toEqual(['Paracetamol dose(Weight, 3)'])
    expect(show(readableCql(`DMN('dose')`, ctx))).toEqual(['Paracetamol dose'])
    expect(show(readableCql(`DMN('dose.mg', "w")`, ctx))).toEqual(['Paracetamol dose → mg(Weight)'])
  })

  it('breaks long groups and keeps short ones on one line', () => {
    expect(show(readableCql('("w" > 1 or "w" < 0) and "fever"', ctx))).toEqual([
      '(Weight > 1 or Weight < 0)',
      'and Fever',
    ])
    const long = '("w" > 1000000000000 or "fever" = true or "w" < 0000000000000000000)'
    expect(show(readableCql(long, ctx))).toEqual([
      '(Weight > 1000000000000',
      '  or Fever is true',
      '  or Weight < 0000000000000000000)',
    ])
  })

  it("keeps the author's newlines and marks a broken quote", () => {
    expect(show(readableCql('1 +\n  2', ctx))).toEqual(['1 +', '2'])
    const r = readableCql('"w" > "abc', ctx)
    expect(r.broken).toBe(true)
    expect(r.lines[0]!.segments.at(-1)).toMatchObject({ kind: 'error' })
  })
})

describe('function labels', () => {
  it('names every catalogue function with its arguments', () => {
    for (const f of FUNCTIONS) {
      const label = FUNCTION_LABELS[f.name]
      expect(label, f.name).toBeDefined()
      expect(label!.params, f.name).toEqual(f.params.map((p) => p.name))
      expect(label!.reads, f.name).toBe(f.reads === 'none' ? undefined : f.reads)
    }
  })

  it('builds a call with the first argument selected', () => {
    expect(functionCallText('Round')).toEqual({ text: 'Round(value, precision)', select: [6, 11] })
    expect(functionCallText('Today')).toEqual({ text: 'Today()' })
  })
})

describe('function docs from @tricc/lang', () => {
  it('prefers the catalogue doc, then adds the outputs’ own notes', () => {
    expect(functionHelp('OutputStrategy')).toMatch(/^The key of the output being built/)
    expect(functionHelp('Abs')).toBe(FUNCTION_LABELS['Abs']!.help)
    expect(functionHelpByOutput('AgeInDays')).toMatch(/\nfhir: CQL only/)
    expect(functionHelp('NotAFunction')).toBeUndefined()
  })
})
