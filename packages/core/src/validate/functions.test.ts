import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import type { Project } from '../model/types.js'
import { emptyCodeSystem, projectDictionaries } from '../terminology/dictionaries.js'
import { validateFunctions } from './functions.js'
import { validateProject } from './project.js'
import {
  functionCycles,
  recursionPath,
  type ProjectFunction,
} from '../terminology/logic-library/index.js'
import { validateTables } from './tables.js'

/** The sample project with a retrieval `#age_years`, a library, and an expression on a node. */
function project(library: string, expression?: string): Project {
  const p = sampleProject()
  const dictionary = projectDictionaries(p).find((d) => d.kind === 'retrieve')!
  const cs = emptyCodeSystem(dictionary)
  cs.concepts['#age_years'] = {
    system: cs.url,
    code: '#age_years',
    designations: [],
    retrieval: { context: 'patient', function: 'AgeInYears' },
  }
  cs.conceptOrder.push('#age_years')
  p.codeSystems[cs.url] = cs
  p.libraries = { logic: library }
  if (expression) {
    const activity = Object.values(p.activities)[0]!
    Object.values(activity.nodes)[0]!.relevance = { expression }
  }
  return p
}

const nodeName = (p: Project) =>
  Object.values(Object.values(p.activities)[0]!.nodes).find((n) => n.name)!.name!

const ADULT = `/*
 * @param.age: fallback=AGE retrievals=#age_years
 */
define function IsAdult(age Integer, declared Boolean) returns Boolean:
  Coalesce(declared, age >= 18)
`

const rules = (p: Project) => validateFunctions(p).map((i) => i.rule)

describe('function validation', () => {
  it('passes a valid function and calls', () => {
    const p = project('')
    p.libraries['logic'] = ADULT.replace('AGE', nodeName(p))
    const activity = Object.values(p.activities)[0]!
    Object.values(activity.nodes)[0]!.relevance = {
      expression: `IsAdult(1) and IsAdult(Tuple{ declared: true }) and IsAdult(null, false)`,
    }
    expect(rules(p)).toEqual([])
  })

  it('reports call problems: arity, unknown name, value twice, unknown function', () => {
    const base = (expr: string) => {
      const p = project('', expr)
      p.libraries['logic'] = ADULT.replace('AGE', nodeName(p))
      return rules(p)
    }
    expect(base('IsAdult(1, true, 3)')).toEqual(['E_CALL_ARITY'])
    expect(base('IsAdult(Tuple{ agee: 1 })')).toEqual(['E_CALL_ARG_UNKNOWN'])
    expect(base('IsAdult(1, Tuple{ age: 2 })')).toEqual(['E_CALL_ARG_TWICE'])
    expect(base('IsAdlt(Tuple{ age: 2 })')).toEqual(['E_FUNCTION_UNKNOWN'])
    // A catalogue function called without named arguments is not this rule's business.
    expect(base('Round(1.5) > 1')).toEqual([])
  })

  it('reports unknown fallbacks and retrievals', () => {
    expect(rules(project(ADULT.replace('#age_years', '#nope')))).toEqual([
      'E_PARAM_FALLBACK_UNKNOWN',
      'E_PARAM_RETRIEVAL_UNKNOWN',
    ])
  })

  it('checks a system|code fallback in the dictionary it names', () => {
    // Parsed libraries are kept per `libraries` record: each change gives a new one.
    const p = project('')
    const cs = Object.values(p.codeSystems)[0]!
    const code = cs.conceptOrder.find((c) => !c.startsWith('#'))!
    for (const system of [cs.url, cs.id, cs.name]) {
      p.libraries = { ...p.libraries, logic: ADULT.replace('AGE', `${system}|${code}`) }
      expect(rules(p)).toEqual([])
    }
    // The code exists, but not in the dictionary named.
    const retrieve = Object.values(p.codeSystems).find((c) => c.concepts['#age_years'])!
    p.libraries = { ...p.libraries, logic: ADULT.replace('AGE', `${retrieve.url}|${code}`) }
    expect(rules(p)).toEqual(['E_PARAM_FALLBACK_UNKNOWN'])
    p.libraries = { ...p.libraries, logic: ADULT.replace('AGE', `http://nowhere|${code}`) }
    expect(validateFunctions(p)[0]!.message).toMatch(/no dictionary has that url/)
  })

  it('reports a function defined twice and an unknown parameter tag', () => {
    const p = project('')
    p.libraries = {
      logic: ADULT.replace('fallback=AGE ', ''),
      other: `/* @param.x: fallback=a */\ndefine function IsAdult(age Integer, declared Boolean) returns Boolean: true\n`,
    }
    expect(rules(p)).toEqual(['E_FUNCTION_TWICE'])
    p.libraries = {
      logic: `/* @param.x: retrievals=#age_years */\ndefine function F(a Integer) returns Integer: a\n`,
    }
    expect(rules(p)).toEqual(['E_PARAM_TAG_UNKNOWN'])
  })

  it('warns when a function shares a name with a calculation', () => {
    const p = project('')
    p.libraries['logic'] = `define function ${nodeName(p)}() returns Integer: 1\n`
    expect(rules(p)).toEqual(['W_FUNCTION_NAME_SHARED'])
  })

  it('lets A > B > C pass and stops A > B > A with the path', () => {
    const lib = (body: string) => `define function A(x Integer) returns Integer: B(x)
define function B(x Integer) returns Integer: ${body}
define function C(x Integer) returns Integer: x
`
    expect(rules(project(lib('C(x)')))).toEqual([])
    const loop = validateFunctions(project(lib('A(x)')))
    expect(loop.map((i) => i.rule)).toEqual(['E_FUNCTION_RECURSIVE', 'E_FUNCTION_RECURSIVE'])
    expect(loop[0]!.message).toContain('A > B > A')
    expect(loop[0]!.location).toEqual({ functionCode: 'A', library: 'logic' })
  })

  it('checks calls inside function bodies', () => {
    expect(
      rules(
        project(`define function A(x Integer) returns Integer: B(x, 2)
define function B(x Integer) returns Integer: x
`),
      ),
    ).toEqual(['E_CALL_ARITY'])
  })

  it('reports a library that does not scan, and a define it cannot read', () => {
    expect(rules(project(`define "x": (1\n`))).toEqual(['E_CQL_SYNTAX'])
    expect(rules(project(`define function F(x Integer) Integer: x\n`))).toEqual(['E_CQL_SYNTAX'])
  })
})

describe('work per validation (#96)', () => {
  it('parses each library once per validateProject', () => {
    const p = project(ADULT, 'IsAdult(30, true)')
    p.libraries = { logic: ADULT, other: 'define "x": 1\n' }
    let reads = 0
    p.libraries = new Proxy(p.libraries, {
      get(target, key, receiver) {
        if (typeof key === 'string' && key in target) reads++
        return Reflect.get(target, key, receiver)
      },
    })
    // Each library is read once to be parsed, and once by the terminology check's scan of
    // `define` names (a regex, not a parse). A second run on the same project parses nothing.
    validateProject(p)
    expect(reads).toBe(4)
    reads = 0
    validateProject(p)
    expect(reads).toBe(2)
  })

  it('finds a cycle in a chain of 400 functions reading each body once', () => {
    let bodyReads = 0
    const fn = (i: number): ProjectFunction => {
      const body = i === 399 ? 'F200(1)' : `F${i + 1}(1)`
      return {
        code: `F${i}`,
        get body() {
          bodyReads++
          return body
        },
      } as unknown as ProjectFunction
    }
    const functions = Array.from({ length: 400 }, (_, i) => fn(i))
    const cycle = functionCycles(functions)
    expect(bodyReads).toBe(400)
    expect(cycle.size).toBe(200)
    expect(cycle.has('F200') && cycle.has('F399') && !cycle.has('F199')).toBe(true)
    expect(recursionPath(functions, 'F399')).toEqual([
      'F399',
      ...Array.from({ length: 200 }, (_, i) => `F${200 + i}`),
    ])
  })

  it('reports the same recursion as before, with its path', () => {
    const lib = `define function A(x Integer) returns Integer: B(x)
define function B(x Integer) returns Integer: A(x)
define function C(x Integer) returns Integer: C(x)
define function D(x Integer) returns Integer: A(x)
`
    const found = validateFunctions(project(lib)).filter((i) => i.rule === 'E_FUNCTION_RECURSIVE')
    expect(found.map((i) => i.message)).toEqual([
      expect.stringContaining('(A > B > A)'),
      expect.stringContaining('(B > A > B)'),
      expect.stringContaining('(C > C)'),
    ])
  })
})

describe('table input retrievals', () => {
  it('reports an unknown retrieval on an input column', () => {
    const p = project('', `DMN('t', 1)`)
    p.decisionTables = {
      t: {
        id: 't',
        hitPolicy: 'first',
        inputs: [{ name: 'x', type: 'integer', retrievals: ['#age_years', '#nope'] }],
        outputs: [{ name: 'y', type: 'string' }],
        rules: [['-', 'a']],
      },
    }
    expect(validateTables(p).map((i) => i.rule)).toEqual(['E_PARAM_RETRIEVAL_UNKNOWN'])
  })

  it('binds a trailing Tuple and null for a table call', () => {
    const p = project('', `DMN('t', Tuple{ x: null })`)
    p.decisionTables = {
      t: {
        id: 't',
        hitPolicy: 'first',
        inputs: [{ name: 'x', type: 'integer' }],
        outputs: [{ name: 'y', type: 'string' }],
        rules: [['-', 'a']],
      },
    }
    expect(validateTables(p).map((i) => i.rule)).toEqual([])
    Object.values(Object.values(p.activities)[0]!.nodes)[0]!.relevance = {
      expression: `DMN('t', 1, Tuple{ x: 2, z: 3 })`,
    }
    expect(validateTables(p).map((i) => i.rule)).toEqual(['E_CALL_ARG_TWICE', 'E_CALL_ARG_UNKNOWN'])
  })
})
