import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import { decodeCodeSystem, encodeCodeSystem } from '../format/codec.js'
import { ProjectDocument } from '../document/doc.js'
import type { CodeSystem, ConceptAlias, Project } from '../model/types.js'
import { validateProject } from '../validate/project.js'
import { aliasDirection, aliasText, conceptAliases, findByAlias } from './aliases.js'
import { ConceptIndex } from './index-search.js'
import { conceptReferences } from './references.js'

const DM = 'https://tricc.org/CodeSystem/dm'
const SNOMED = 'http://snomed.info/sct'

/** A CodeSystem file with aliases, another property, and a property TRICC models. */
const FILE = {
  resourceType: 'CodeSystem',
  id: 'dm',
  url: DM,
  status: 'draft',
  content: 'complete',
  property: [
    { code: 'synonym', uri: 'http://hl7.org/fhir/concept-properties#synonym', type: 'Coding' },
  ],
  concept: [
    {
      code: 'fever_high',
      display: 'High fever',
      property: [
        { code: 'dataType', valueCode: 'boolean' },
        { code: 'synonym', valueCoding: { system: DM, code: 'temp_high' } },
        {
          code: 'broader',
          valueCoding: { system: SNOMED, code: '386661006', display: 'Fever' },
        },
        { code: 'synonym', valueCoding: { system: 'http://loinc.org', code: 'X-1' } },
      ],
    },
    { code: 'fever', display: 'Fever' },
  ],
}

describe('aliases in the CodeSystem file', () => {
  it('decodes the three properties in file order', () => {
    const cs = decodeCodeSystem(FILE)
    const c = cs.concepts['fever_high']!
    expect(c.dataType).toBe('boolean')
    expect(c.aliases).toEqual<ConceptAlias[]>([
      { relation: 'synonym', system: DM, code: 'temp_high' },
      { relation: 'broader', system: SNOMED, code: '386661006', display: 'Fever' },
      { relation: 'synonym', system: 'http://loinc.org', code: 'X-1' },
    ])
    expect(cs.concepts['fever']!.aliases).toBeUndefined()
  })

  it('round trips: order kept, declarations added once, other properties untouched', () => {
    const encoded = encodeCodeSystem(decodeCodeSystem(FILE)) as {
      property: { code: string; uri: string; type: string }[]
      concept: { code: string; property?: unknown[] }[]
    }
    expect(encoded.property).toEqual([
      expect.objectContaining({
        code: 'synonym',
        uri: 'http://hl7.org/fhir/concept-properties#synonym',
        type: 'Coding',
      }),
      expect.objectContaining({
        code: 'broader',
        uri: 'http://www.w3.org/2004/02/skos/core#broader',
        type: 'Coding',
      }),
    ])
    expect(encoded.concept[0]!.property).toEqual([
      { code: 'dataType', valueCode: 'boolean' },
      { code: 'synonym', valueCoding: { system: DM, code: 'temp_high' } },
      { code: 'broader', valueCoding: { system: SNOMED, code: '386661006', display: 'Fever' } },
      { code: 'synonym', valueCoding: { system: 'http://loinc.org', code: 'X-1' } },
    ])
    expect(encoded.concept[1]!.property).toBeUndefined()
    // Read again, written again: the same.
    expect(encodeCodeSystem(decodeCodeSystem(encoded))).toEqual(encoded)
  })

  it('declares nothing when no concept has an alias', () => {
    const { property: _, ...plain } = FILE
    const cs = decodeCodeSystem({ ...plain, concept: [{ code: 'fever' }] })
    expect(encodeCodeSystem(cs)['property']).toBeUndefined()
  })

  it('keeps aliases in the shared document', () => {
    const project = withDictionary(decodeCodeSystem(FILE))
    const doc = ProjectDocument.fromProject(project)
    expect(doc.snapshot().codeSystems[DM]!.concepts['fever_high']!.aliases).toHaveLength(3)
  })
})

function withDictionary(cs: CodeSystem): Project {
  const project = sampleProject()
  project.codeSystems[DM] = cs
  return project
}

describe('alias helpers', () => {
  it('resolves aliases against the project dictionaries', () => {
    const project = withDictionary(decodeCodeSystem(FILE))
    const resolved = conceptAliases(project, { system: DM, code: 'fever_high' })
    expect(resolved.map((r) => [r.alias.code, r.dictionary?.id, r.target?.code])).toEqual([
      ['temp_high', 'dm', undefined],
      ['386661006', undefined, undefined],
      ['X-1', undefined, undefined],
    ])
  })

  it('finds a concept by an alias, a project system named by id too', () => {
    const project = withDictionary(decodeCodeSystem(FILE))
    expect(findByAlias(project, SNOMED, '386661006')).toEqual([{ system: DM, code: 'fever_high' }])
    expect(findByAlias(project, 'dm', 'temp_high')).toEqual([{ system: DM, code: 'fever_high' }])
    expect(findByAlias(project, SNOMED, 'nope')).toEqual([])
  })

  it('says the direction in full', () => {
    expect(aliasDirection('broader', 'Fever', 'High fever')).toBe(
      'Fever is broader than High fever',
    )
  })
})

describe('alias validation', () => {
  const rules = (project: Project) =>
    validateProject(project)
      .filter((i) => i.rule.startsWith('concept.alias'))
      .map((i) => [i.rule, i.severity, i.location.conceptCode])

  it('is quiet for valid aliases', () => {
    expect(rules(withDictionary(decodeCodeSystem(FILE)))).toEqual([])
  })

  it('reports a missing target, a clash, an ambiguous synonym and a self alias', () => {
    const cs = decodeCodeSystem(FILE)
    const tricc = 'http://tricc.org/CodeSystem/tricc'
    cs.concepts['fever']!.aliases = [
      // Another project dictionary without that code.
      { relation: 'narrower', system: tricc, code: 'no_such_code' },
      // The same old code as fever_high.
      { relation: 'synonym', system: DM, code: 'temp_high' },
      { relation: 'broader', system: DM, code: 'fever' },
    ]
    cs.concepts['fever_high']!.aliases!.push({ relation: 'synonym', system: DM, code: 'fever' })
    expect(rules(withDictionary(cs))).toEqual([
      ['concept.alias-clash', 'error', 'fever_high'],
      ['concept.alias-target', 'warning', 'fever'],
      ['concept.alias-self', 'warning', 'fever'],
      ['concept.alias-ambiguous', 'error', 'fever_high'],
      ['concept.alias-ambiguous', 'error', 'fever'],
    ])
  })
})

describe('aliases in search and text', () => {
  it('finds a concept by an alias code', () => {
    const project = withDictionary(decodeCodeSystem(FILE))
    const hits = ConceptIndex.fromProject(project).search('386661006')
    expect(hits.map((h) => [h.concept.code, h.matchedOn])).toEqual([['fever_high', 'alias']])
    expect(ConceptIndex.fromProject(project).search('temp_h')[0]!.concept.code).toBe('fever_high')
  })

  it('writes an alias in one line', () => {
    const project = withDictionary(decodeCodeSystem(FILE))
    const [same, broader] = project.codeSystems[DM]!.concepts['fever_high']!.aliases!
    expect(aliasText(project, same!, DM)).toBe('Same as temp_high')
    expect(aliasText(project, broader!, DM)).toBe('Broader SNOMED CT 386661006 (Fever)')
  })
})

describe('keep the old code as a synonym', () => {
  const TRICC = 'http://tricc.org/CodeSystem/tricc'
  const WEIGHT = { system: TRICC, code: 'weight' }

  it('adds a same-dictionary synonym on a rename, and the checks stay quiet', () => {
    const project = sampleProject()
    const doc = ProjectDocument.fromProject(project)
    const refs = conceptReferences(project, WEIGHT)
    doc.transact((tx) =>
      tx.changeConceptCode({ key: WEIGHT, to: 'body_weight', refs, keepSynonym: true }),
    )
    const after = doc.snapshot()
    expect(after.codeSystems[TRICC]!.concepts['body_weight']!.aliases).toEqual([
      { relation: 'synonym', system: TRICC, code: 'weight' },
    ])
    expect(findByAlias(after, TRICC, 'weight')).toEqual([{ system: TRICC, code: 'body_weight' }])
    expect(validateProject(after).filter((i) => i.rule.startsWith('concept.alias'))).toEqual([])
  })

  it('adds nothing on a split', () => {
    const project = sampleProject()
    const doc = ProjectDocument.fromProject(project)
    const refs = conceptReferences(project, WEIGHT).slice(0, 1)
    doc.transact((tx) =>
      tx.changeConceptCode({ key: WEIGHT, to: 'weight_kg', refs, keepSynonym: true }),
    )
    expect(doc.snapshot().codeSystems[TRICC]!.concepts['weight_kg']!.aliases).toBeUndefined()
  })
})
