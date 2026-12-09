import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import { writeProject } from '../format/serialize/index.js'
import { ProjectDocument } from '../document/doc.js'
import type { Project, TriccNode } from '../model/types.js'
import {
  conceptCodeProblem,
  conceptCodeTaken,
  conceptReferences,
  cqlNames,
  planConceptCodeChange,
  referenceId,
  type ConceptReference,
} from './references.js'
import { projectRetrievals } from './retrieval-library.js'

const DEFAULT = 'http://tricc.org/CodeSystem/tricc'
const WEIGHT = { system: DEFAULT, code: 'weight' }
const ACT = 'triage-danger-signs'

/** The sample project with weight used by a question, CQL, a table input and a prefilled value. */
function project(): Project {
  const p = sampleProject()
  const activity = p.activities[ACT]!
  const populate: TriccNode = {
    id: 'n-prev',
    type: 'populate',
    name: 'prev_weight',
    source: 'weight',
    context: 'history',
    ui: { x: 0, y: 0 },
  }
  activity.nodes['n-prev'] = populate
  activity.nodeOrder.push('n-prev')
  // A string that spells "weight" is not a reference.
  activity.nodes['n-convulsions']!.relevance = {
    expression: `"weight" > 3 and 'say "weight"' = 'x'`,
  }
  activity.edges['e3'] = { ...activity.edges['e3']!, value: '"weight" < 2' }
  p.interventions[0]!.applicability = { expression: '"weight" > 1' }
  p.decisionTables = {
    dose: {
      id: 'dose',
      hitPolicy: 'first',
      inputs: [{ name: 'w', type: 'decimal', concept: 'weight' }],
      outputs: [{ name: 'dose', type: 'decimal' }],
      rules: [['>= 3', '10']],
    },
  }
  p.libraries = {
    ...p.libraries,
    logic:
      'library logic version \'1.0.0\'\n\n/*\n * @retrieval.context: history\n * @retrieval.function: Latest\n * @retrieval.reads: weight\n * @retrieval.period: P30D\n */\ndefine "#last_weight":\n  1\n',
  }
  return p
}

describe('cqlNames', () => {
  it('finds quoted names and skips strings', () => {
    expect(cqlNames(`"a" + 'it''s "b"' + "c"`)).toEqual([
      { name: 'a', from: 0, to: 3 },
      { name: 'c', from: 20, to: 23 },
    ])
  })
})

describe('conceptReferences', () => {
  it('lists each kind, in activity and node order', () => {
    const refs = conceptReferences(project(), WEIGHT)
    expect(refs.map((r) => r.kind)).toEqual([
      'node',
      'source',
      'cql',
      'cql',
      'cql',
      'cql',
      'table',
      'retrieval',
    ])
    expect(refs[0]).toEqual({ kind: 'node', activityId: ACT, nodeId: 'n-weight', via: 'concept' })
    expect(refs.find((r) => r.kind === 'table')).toEqual({
      kind: 'table',
      tableId: 'dose',
      column: 'w',
    })
    expect(refs.find((r) => r.kind === 'retrieval')).toEqual({
      kind: 'retrieval',
      code: '#last_weight',
    })
    const fields = refs.flatMap((r) => (r.kind === 'cql' ? [r.where.field] : []))
    expect(fields.sort()).toEqual(['applicability', 'calculate', 'relevance', 'value'])
  })

  it('does not match a name inside a string', () => {
    const relevance = conceptReferences(project(), WEIGHT).filter(
      (r) => r.kind === 'cql' && r.where.field === 'relevance',
    )
    expect(relevance).toHaveLength(1)
  })

  it('counts a name used both as node name and code once', () => {
    // n-convulsions has no concept: its name is the code.
    const refs = conceptReferences(project(), { system: DEFAULT, code: 'convulsions' })
    expect(refs).toEqual([
      { kind: 'node', activityId: ACT, nodeId: 'n-convulsions', via: 'name' },
      {
        kind: 'cql',
        where: { activityId: ACT, nodeId: 'n-score', field: 'calculate' },
        from: 0,
        to: 13,
      },
    ])
  })

  it('finds bound values: not-available concepts and call arguments', () => {
    const p = project()
    p.activities[ACT]!.nodes['n-convulsions']!.notAvailable = { concept: WEIGHT }
    p.interventions[0]!.args = { w: { ...WEIGHT } }
    const refs = conceptReferences(p, WEIGHT).filter((r) => r.kind === 'value')
    expect(refs).toEqual([
      { kind: 'value', activityId: ACT, nodeId: 'n-convulsions', field: 'notAvailable' },
      { kind: 'value', interventionId: 'sick-child', field: 'args.w' },
    ])
  })
})

describe('conceptCodeProblem', () => {
  it('checks the code rule and clashes', () => {
    const p = project()
    expect(conceptCodeProblem(p, WEIGHT, 'body_weight')).toBeUndefined()
    expect(conceptCodeProblem(p, WEIGHT, 'convulsions')).toMatch(/already has/)
    expect(conceptCodeProblem(p, WEIGHT, 'a b')).toMatch(/letters, digits/)
    expect(conceptCodeProblem(p, WEIGHT, 'weight')).toMatch(/same/)
    // With merge, an existing code is allowed.
    expect(conceptCodeProblem(p, WEIGHT, 'convulsions', true)).toBeUndefined()
    expect(conceptCodeTaken(p, WEIGHT, 'convulsions')).toMatchObject({ code: 'convulsions' })
    expect(conceptCodeTaken(p, WEIGHT, 'body_weight')).toBeUndefined()
  })
})

describe('changeConceptCode into an existing concept (merge)', () => {
  const FLAVOUR = 'https://tricc.org/StructureDefinition/designation-flavour'
  const Q = { system: 'https://tricc.org/CodeSystem/designation-use', code: 'q-display' }
  /** weight gets a flavour "again"; "mass" is an existing concept with its own texts. */
  function withMass(): Project {
    const p = project()
    const cs = p.codeSystems[DEFAULT]!
    cs.concepts['weight']!.designations = [
      { language: 'en', use: Q, value: 'Weigh the child' },
      {
        language: 'en',
        use: Q,
        value: 'Weigh again',
        extension: [{ url: FLAVOUR, valueCode: 'again' }],
      },
    ]
    cs.concepts['mass'] = {
      system: DEFAULT,
      code: 'mass',
      display: 'Mass',
      designations: [{ language: 'en', use: Q, value: 'Body mass' }],
    }
    cs.conceptOrder.push('mass')
    return p
  }
  const MASS_AT = (p: Project) => p.codeSystems[DEFAULT]!.conceptOrder.indexOf('mass')

  it('refuses an existing code without a merge choice', () => {
    const p = withMass()
    const refs = conceptReferences(p, WEIGHT)
    expect(() => planConceptCodeChange(p, { key: WEIGHT, to: 'mass', refs })).toThrow(/already has/)
  })

  it('migrate, every place: the uses move, mass keeps its details, weight is removed', () => {
    const p = withMass()
    const at = MASS_AT(p)
    const doc = ProjectDocument.fromProject(p)
    const refs = conceptReferences(p, WEIGHT)
    doc.transact((tx) =>
      tx.changeConceptCode({ key: WEIGHT, to: 'mass', refs, merge: 'migrate', keepSynonym: true }),
    )
    const after = doc.snapshot()
    const cs = after.codeSystems[DEFAULT]!
    expect(cs.concepts['weight']).toBeUndefined()
    expect(cs.conceptOrder).not.toContain('weight')
    expect(cs.conceptOrder.indexOf('mass')).toBe(at - 1)
    const mass = cs.concepts['mass']!
    expect(mass.display).toBe('Mass')
    // Its own text stays; the flavour it lacked is copied, so the questions keep it.
    expect(mass.designations.map((d) => d.value)).toEqual(['Body mass', 'Weigh again'])
    expect(mass.aliases).toEqual([{ relation: 'synonym', system: DEFAULT, code: 'weight' }])
    const a = after.activities[ACT]!
    expect(a.nodes['n-weight']!.concept).toEqual({ system: DEFAULT, code: 'mass' })
    expect(a.nodes['n-score']!.calculate!.expression).toBe('"convulsions" + "mass"')
    expect(after.decisionTables!['dose']!.inputs[0]!.concept).toBe('mass')
    expect(conceptReferences(after, WEIGHT)).toEqual([])
  })

  it('replace, some places: mass takes the details of weight, weight keeps the rest', () => {
    const p = withMass()
    const doc = ProjectDocument.fromProject(p)
    const all = conceptReferences(p, WEIGHT)
    const picked = all.filter((r) => r.kind === 'node')
    doc.transact((tx) =>
      tx.changeConceptCode({ key: WEIGHT, to: 'mass', refs: picked, merge: 'replace' }),
    )
    const after = doc.snapshot()
    const cs = after.codeSystems[DEFAULT]!
    expect(cs.concepts['weight']).toBeDefined()
    expect(cs.concepts['mass']).toMatchObject({ code: 'mass', display: 'Weight', unit: 'kg' })
    expect(cs.concepts['mass']!.designations.map((d) => d.value)).toEqual([
      'Weigh the child',
      'Weigh again',
    ])
    expect(after.activities[ACT]!.nodes['n-weight']!.concept!.code).toBe('mass')
    expect(after.activities[ACT]!.nodes['n-prev']!.source).toBe('weight')
  })

  it('is one undo step', () => {
    const p = withMass()
    const doc = ProjectDocument.fromProject(p)
    const before = doc.snapshot()
    doc.transact((tx) =>
      tx.changeConceptCode({
        key: WEIGHT,
        to: 'mass',
        refs: conceptReferences(p, WEIGHT),
        merge: 'replace',
      }),
    )
    doc.undo.undo()
    expect(doc.snapshot()).toEqual(before)
  })
})

describe('changeConceptCode', () => {
  it('renames everywhere when every reference is picked', () => {
    const p = project()
    const doc = ProjectDocument.fromProject(p)
    const refs = conceptReferences(p, WEIGHT)
    doc.transact((tx) => tx.changeConceptCode({ key: WEIGHT, to: 'body_weight', refs }))
    const after = doc.snapshot()
    const cs = after.codeSystems[DEFAULT]!
    expect(cs.concepts['weight']).toBeUndefined()
    expect(cs.concepts['body_weight']).toMatchObject({ code: 'body_weight', display: 'Weight' })
    // Its place in the dictionary stays.
    expect(cs.conceptOrder[0]).toBe('body_weight')
    const a = after.activities[ACT]!
    expect(a.nodes['n-weight']!.concept).toEqual({ system: DEFAULT, code: 'body_weight' })
    expect(a.nodes['n-weight']!.name).toBe('weight')
    expect(a.nodes['n-prev']!.source).toBe('body_weight')
    expect(a.nodes['n-score']!.calculate!.expression).toBe('"convulsions" + "body_weight"')
    expect(a.nodes['n-convulsions']!.relevance!.expression).toBe(
      `"body_weight" > 3 and 'say "weight"' = 'x'`,
    )
    expect(a.edges['e3']!.value).toBe('"body_weight" < 2')
    expect(after.interventions[0]!.applicability!.expression).toBe('"body_weight" > 1')
    expect(after.decisionTables!['dose']!.inputs[0]!.concept).toBe('body_weight')
    expect(after.libraries['logic']).toContain('@retrieval.reads: body_weight')
    expect(projectRetrievals(after)[0]!.retrieval.reads).toEqual({
      system: DEFAULT,
      code: 'body_weight',
    })
    expect(conceptReferences(after, WEIGHT)).toEqual([])
  })

  it('writes the CodeSystem and activity YAML with the new code', () => {
    const p = project()
    const doc = ProjectDocument.fromProject(p)
    doc.transact((tx) =>
      tx.changeConceptCode({
        key: WEIGHT,
        to: 'body_weight',
        refs: conceptReferences(p, WEIGHT),
      }),
    )
    const files = writeProject(doc.snapshot())
    const cs = Object.entries(files).find(([path]) =>
      path.endsWith('.codesystem.json'),
    )![1] as string
    const codes = (JSON.parse(cs) as { concept: { code: string }[] }).concept.map((c) => c.code)
    expect(codes[0]).toBe('body_weight')
    expect(codes).not.toContain('weight')
    const activity = Object.entries(files).find(([path]) => path.includes(ACT))![1] as string
    expect(activity).toContain('code: body_weight')
    expect(activity).toContain('"convulsions" + "body_weight"')
  })

  it('splits: a copy takes the picked references, the rest keep the old code', () => {
    const p = project()
    const doc = ProjectDocument.fromProject(p)
    const all = conceptReferences(p, WEIGHT)
    const picked: ConceptReference[] = all.filter((r) => r.kind === 'node' || r.kind === 'table')
    doc.transact((tx) => tx.changeConceptCode({ key: WEIGHT, to: 'weight_kg', refs: picked }))
    const after = doc.snapshot()
    const cs = after.codeSystems[DEFAULT]!
    expect(cs.concepts['weight']).toBeDefined()
    expect(cs.concepts['weight_kg']).toMatchObject({ display: 'Weight', unit: 'kg' })
    expect(cs.conceptOrder.slice(0, 2)).toEqual(['weight', 'weight_kg'])
    const a = after.activities[ACT]!
    expect(a.nodes['n-weight']!.concept!.code).toBe('weight_kg')
    expect(after.decisionTables!['dose']!.inputs[0]!.concept).toBe('weight_kg')
    // Not picked: unchanged.
    expect(a.nodes['n-prev']!.source).toBe('weight')
    expect(a.nodes['n-score']!.calculate!.expression).toBe('"convulsions" + "weight"')
    expect(after.interventions[0]!.applicability!.expression).toBe('"weight" > 1')
    expect(after.libraries['logic']).toContain('@retrieval.reads: weight')
    expect(conceptReferences(after, WEIGHT).map(referenceId)).toEqual(
      all.filter((r) => !picked.includes(r)).map(referenceId),
    )
  })

  it('renames a name-bound question: its name follows', () => {
    const p = project()
    const key = { system: DEFAULT, code: 'convulsions' }
    const doc = ProjectDocument.fromProject(p)
    doc.transact((tx) =>
      tx.changeConceptCode({ key, to: 'convulsing', refs: conceptReferences(p, key) }),
    )
    const a = doc.snapshot().activities[ACT]!
    expect(a.nodes['n-convulsions']!.name).toBe('convulsing')
    expect(a.nodes['n-score']!.calculate!.expression).toBe('"convulsing" + "weight"')
  })

  it('refuses a code clash and an unknown reference', () => {
    const p = project()
    const refs = conceptReferences(p, WEIGHT)
    expect(() => planConceptCodeChange(p, { key: WEIGHT, to: 'convulsions', refs })).toThrow(
      /already has/,
    )
    const bogus: ConceptReference = { kind: 'table', tableId: 'nope', column: 'x' }
    expect(() => planConceptCodeChange(p, { key: WEIGHT, to: 'w2', refs: [bogus] })).toThrow(
      /not a reference/,
    )
  })

  it('is one undo step', () => {
    const p = project()
    const doc = ProjectDocument.fromProject(p)
    const before = doc.snapshot()
    doc.transact((tx) =>
      tx.changeConceptCode({ key: WEIGHT, to: 'body_weight', refs: conceptReferences(p, WEIGHT) }),
    )
    doc.undo.undo()
    expect(doc.snapshot()).toEqual(before)
  })

  it('renames a retrieval code and its logic library entry in place', () => {
    const p = project()
    // The label concept of the retrieval, in the calculate dictionary.
    const calc = `${DEFAULT}-calculate`
    p.codeSystems[calc] = {
      id: 'tricc-calculate',
      url: calc,
      status: 'draft',
      content: 'complete',
      meta: {
        tag: [{ system: 'http://tricc.org/fhir/CodeSystem/codesystem-role', code: 'calculate' }],
      },
      concepts: {
        '#last_weight': {
          system: calc,
          code: '#last_weight',
          display: 'Last weight',
          designations: [],
        },
      },
      conceptOrder: ['#last_weight'],
    }
    p.activities[ACT]!.nodes['n-score']!.calculate = { expression: '"#last_weight" + 1' }
    const key = { system: calc, code: '#last_weight' }
    expect(conceptCodeProblem(p, key, 'previous_weight')).toMatch(/retrieval code/)
    const doc = ProjectDocument.fromProject(p)
    doc.transact((tx) =>
      tx.changeConceptCode({ key, to: '#previous_weight', refs: conceptReferences(p, key) }),
    )
    const after = doc.snapshot()
    expect(after.codeSystems[calc]!.conceptOrder).toEqual(['#previous_weight'])
    expect(after.libraries['logic']).toContain('define "#previous_weight":')
    expect(after.libraries['logic']).not.toContain('"#last_weight"')
    expect(after.activities[ACT]!.nodes['n-score']!.calculate!.expression).toBe(
      '"#previous_weight" + 1',
    )
  })
})
