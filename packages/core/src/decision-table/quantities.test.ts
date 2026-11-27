import { describe, expect, it } from 'vitest'
import type { CodeSystem, DecisionTable, Project } from '../model/types.js'
import { createActivity, createProject } from '../format/serialize/index.js'
import { validateTables, expressionTableIssues } from '../validate/tables.js'
import { validateUnits } from '../validate/project.js'
import { callResultType, tableCalls } from './calls.js'
import { argumentUnit } from '../units/quantities.js'

/** Call checks with units (feature/20261127-decision-table-quantities.md §2, phase 3). */

const DD = 'http://example.org/dd'

const diazepam: DecisionTable = {
  id: 'diazepam',
  hitPolicy: 'first',
  inputs: [
    { name: 'weight', concept: 'weight', type: 'quantity', unit: 'kg' },
    { name: 'age', concept: 'age_in_months', type: 'quantity', unit: 'mo' },
  ],
  outputs: [{ name: 'dose', type: 'quantity', unit: 'mL' }],
  rules: [
    ['[10..15)', '-', '1.2'],
    ['-', '[12..36)', '1.2'],
  ],
}

const dictionary: CodeSystem = {
  id: 'dd',
  url: DD,
  status: 'draft',
  content: 'complete',
  concepts: {
    weight: { system: DD, code: 'weight', dataType: 'quantity', unit: 'kg', designations: [] },
    weight_g: { system: DD, code: 'weight_g', dataType: 'quantity', unit: 'g', designations: [] },
    temp: { system: DD, code: 'temp', dataType: 'quantity', unit: 'Cel', designations: [] },
    age_in_months: { system: DD, code: 'age_in_months', dataType: 'integer', designations: [] },
    bad: { system: DD, code: 'bad', dataType: 'quantity', unit: 'Kg', designations: [] },
  },
  conceptOrder: ['weight', 'weight_g', 'temp', 'age_in_months', 'bad'],
}

function project(expression: string): Project {
  const p = createProject({ id: 'p', title: 'P' })
  p.codeSystems[DD] = structuredClone(dictionary)
  p.decisionTables = { diazepam: structuredClone(diazepam) }
  const a = createActivity({ id: 'treat' })
  a.nodes['days'] = {
    id: 'days',
    type: 'quantity',
    name: 'age_days',
    unit_code: 'd',
    ui: { x: 0, y: 50 },
  }
  a.nodes['dose'] = {
    id: 'dose',
    type: 'calculate',
    name: 'dose',
    calculate: { expression },
    ui: { x: 0, y: 100 },
  }
  a.nodeOrder.push('days', 'dose')
  p.activities['treat'] = a
  return p
}

const rules = (p: Project, expression: string) =>
  expressionTableIssues(p, expression).map((i) => `${i.rule}:${i.severity}`)

describe('arguments to quantity columns', () => {
  const p = project('x')

  it('accepts the same unit and convertible units', () => {
    expect(rules(p, `DMN('diazepam', "weight", "age_days")`)).toEqual([])
    expect(rules(p, `DMN('diazepam', "weight_g", 2 'a')`)).toEqual([])
    expect(rules(p, `DMN('diazepam', 11500 'g', 1 'a')`)).toEqual([])
  })

  it('refuses a unit of another kind (E_DMN_UNIT)', () => {
    expect(rules(p, `DMN('diazepam', "temp", 1 'a')`)).toEqual(['E_DMN_UNIT:error'])
    expect(rules(p, `DMN('diazepam', 37 'Cel', 3 'kg')`)).toEqual([
      'E_DMN_UNIT:error',
      'E_DMN_UNIT:error',
    ])
  })

  it('warns that a plain number is read in the column unit (dmn.unit_assumed)', () => {
    expect(rules(p, `DMN('diazepam', 11.5, 1 'a')`)).toEqual(['dmn.unit_assumed:warning'])
    // A left-out argument reads the column concept: age_in_months is a plain integer.
    expect(rules(p, `DMN('diazepam', "weight")`)).toEqual(['dmn.unit_assumed:warning'])
  })

  it('reads the unit of arguments', () => {
    expect(argumentUnit(p, `11500 'g'`)).toMatchObject({ kind: 'quantity', unit: 'g' })
    expect(argumentUnit(p, `"age_days"`)).toMatchObject({ kind: 'quantity', unit: 'd' })
    expect(argumentUnit(p, `12`)).toMatchObject({ kind: 'number' })
    expect(argumentUnit(p, `Coalesce("weight", 0)`)).toEqual({ kind: 'unknown' })
  })
})

describe('quantity results', () => {
  const p = project('x')

  it('types the call as Quantity, or a list of them', () => {
    const [first] = tableCalls(`DMN('diazepam', 1 'kg')`)
    expect(callResultType(first!, diazepam)).toEqual({ type: 'Quantity', list: false, unit: 'mL' })
    const [list] = tableCalls(`DMNList('diazepam', 1 'kg')`)
    expect(callResultType(list!, diazepam)).toEqual({
      type: 'List<Quantity>',
      list: true,
      unit: 'mL',
    })
  })

  it('flags a quantity compared with a plain number', () => {
    expect(rules(p, `DMN('diazepam', "weight", "age_days") > 1`)).toEqual(['E_DMN_TYPE:error'])
    expect(rules(p, `DMN('diazepam', "weight", "age_days") > 1 'mL'`)).toEqual([])
  })
})

describe('column concept and unit', () => {
  it('flags a column whose concept measures something else', () => {
    const p = project(`DMN('diazepam', "weight", "age_days")`)
    p.decisionTables!['diazepam']!.inputs[0]!.concept = 'temp'
    const issues = validateTables(p).filter((i) => i.rule === 'E_DMN_UNIT')
    expect(issues.map((i) => i.location.column)).toEqual([0])
  })
})

describe('concept and question units', () => {
  it('warns on a unit that is not UCUM, with a suggestion', () => {
    const p = project('x')
    p.activities['treat']!.nodes['days']!.unit_code = 'days'
    const issues = validateUnits(p)
    expect(issues.map((i) => [i.rule, i.severity])).toEqual([
      ['concept.unit-ucum', 'warning'],
      ['node.unit-ucum', 'warning'],
    ])
    expect(issues[0]!.message).toMatch(/Did you mean kg/)
  })
})
