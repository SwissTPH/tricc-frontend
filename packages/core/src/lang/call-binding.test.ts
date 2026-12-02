import { describe, expect, it } from 'vitest'
import {
  bindArguments,
  bindingPlan,
  findCalls,
  splitNamed,
  tupleElements,
  type PlanTarget,
} from './call-binding.js'

const IS_ADULT: PlanTarget = {
  code: 'IsAdult',
  params: [
    { name: 'age', type: 'Integer', fallback: 'age_years', retrievals: ['#age_years'] },
    { name: 'declared', type: 'Boolean' },
  ],
}

const call = (text: string) => findCalls(text, ['IsAdult'])[0]!

describe('finding calls', () => {
  it('finds calls, nested ones too, and not inside strings or after a dot', () => {
    const text = `IsAdult(IsAdult(1), "x") and 'IsAdult(2)' = Helper.IsAdult(3)`
    expect(findCalls(text, ['IsAdult']).map((c) => c.args)).toEqual([['IsAdult(1)', '"x"'], ['1']])
  })

  it('reads a trailing Tuple by name', () => {
    expect(tupleElements('Tuple{ declared: "d" = \'yes\', age: f(1, 2) }')).toEqual([
      ['declared', `"d" = 'yes'`],
      ['age', 'f(1, 2)'],
    ])
    expect(splitNamed(['1', 'Tuple { b: 2 }'])).toEqual({ positional: ['1'], named: [['b', '2']] })
    expect(splitNamed(['1', '2'])).toEqual({ positional: ['1', '2'], named: [] })
  })
})

describe('binding', () => {
  it('binds positional arguments', () => {
    expect(bindArguments('F', ['a', 'b'], ['1', '2']).values).toEqual([
      { kind: 'passed', text: '1' },
      { kind: 'passed', text: '2' },
    ])
  })

  it('binds named arguments, case-insensitively', () => {
    expect(bindArguments('F', ['age', 'declared'], [], [['Declared', 'true']]).values).toEqual([
      { kind: 'missing' },
      { kind: 'passed', text: 'true' },
    ])
  })

  it('keeps null as no value', () => {
    expect(bindArguments('F', ['a', 'b'], ['null'], [['b', 'NULL']]).values).toEqual([
      { kind: 'null' },
      { kind: 'null' },
    ])
  })

  it('binds mixed positional and named arguments', () => {
    const b = bindArguments('F', ['a', 'b', 'c'], ['1'], [['c', '3']])
    expect(b.values.map((v) => v.kind)).toEqual(['passed', 'missing', 'passed'])
    expect(b.problems).toEqual([])
  })

  it('reports too many values, an unknown name and a value given twice', () => {
    expect(bindArguments('F', ['a'], ['1', '2']).problems.map((p) => p.code)).toEqual([
      'E_CALL_ARITY',
    ])
    expect(bindArguments('F', ['a'], [], [['b', '1']]).problems.map((p) => p.code)).toEqual([
      'E_CALL_ARG_UNKNOWN',
    ])
    expect(bindArguments('F', ['a'], ['1'], [['a', '2']]).problems.map((p) => p.code)).toEqual([
      'E_CALL_ARG_TWICE',
    ])
  })
})

describe('bindingPlan', () => {
  it('shows passed, null, and the fallback steps of a left-out parameter', () => {
    expect(bindingPlan(call(`IsAdult("age_estimated")`), IS_ADULT)).toEqual([
      { param: IS_ADULT.params[0], given: 'passed', text: '"age_estimated"', steps: [] },
      {
        param: IS_ADULT.params[1],
        given: 'missing',
        steps: [{ kind: 'earlierCall' }, { kind: 'none' }],
      },
    ])
    const rows = bindingPlan(call(`IsAdult(Tuple{ declared: null })`), IS_ADULT)
    expect(rows[0]!.steps).toEqual([
      { kind: 'fallback', concept: 'age_years' },
      { kind: 'earlierCall' },
      { kind: 'retrieval', code: '#age_years' },
      { kind: 'none' },
    ])
    expect(rows[1]!.given).toBe('null')
  })
})
