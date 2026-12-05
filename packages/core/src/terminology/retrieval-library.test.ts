import { describe, expect, it } from 'vitest'
import { triccTestJson } from '../__fixtures__/tricc-test-data.js'
import { sampleProject } from '../format/__fixtures__.js'
import { readProject, writeProject } from '../format/serialize/index.js'
import { ProjectDocument } from '../document/doc.js'
import type { Project, Retrieval } from '../model/types.js'
import { validateProject } from '../validate/project.js'
import { calculateCodeSystem, defaultCodeSystem } from './index.js'
import { LOGIC_LIBRARY, readLibrary } from './logic-library/index.js'
import {
  planRetrievalSave,
  projectRetrievals,
  retrievalCqlBody,
  retrievalEntryText,
} from './retrieval-library.js'
import { fixtureFiles } from './logic-library.test.js'

/** `@tricc/test-data` `data/retrieval_cql_vectors.json`. */
const vectors = triccTestJson<{
  cases: {
    code: string
    retrieval: Record<string, string>
    read: { dataType: string; conceptType?: string } | null
    cql: string
  }[]
}>('data/retrieval_cql_vectors.json')

/** The sample project with the concepts the vectors read (one case's, or every case's). */
function withReads(only?: (typeof vectors.cases)[number]): Project {
  const project = sampleProject()
  const cs = defaultCodeSystem(project)!
  for (const c of only ? [only] : vectors.cases) {
    const code = c.retrieval['reads']
    if (!code || !c.read) continue
    cs.concepts[code] = {
      system: cs.url,
      code,
      designations: [],
      dataType: c.read.dataType,
      ...(c.read.conceptType ? { conceptType: c.read.conceptType } : {}),
    }
    if (!cs.conceptOrder.includes(code)) cs.conceptOrder.push(code)
  }
  return project
}

function toRetrieval(project: Project, r: Record<string, string>): Retrieval {
  const out: Retrieval = { context: r['context'] as Retrieval['context'] }
  if (r['function']) out.function = r['function']
  if (r['reads']) out.reads = { system: defaultCodeSystem(project)!.url, code: r['reads'] }
  if (r['period']) out.period = r['period']
  if (r['cql']) out.expressions = [{ language: 'text/cql', expression: r['cql'] }]
  return out
}

describe('retrieval bodies', () => {
  it('match what the engine writes for FHIR (shared vectors)', () => {
    for (const c of vectors.cases) {
      const project = withReads(c)
      const r = toRetrieval(project, c.retrieval)
      expect([c.code, retrievalCqlBody(project, r)]).toEqual([c.code, c.cql])
    }
  })
})

describe('retrievals in the logic library', () => {
  it('writes tags and reads them back as the same retrieval', () => {
    const project = withReads()
    for (const c of vectors.cases) {
      const r = toRetrieval(project, c.retrieval)
      project.libraries[LOGIC_LIBRARY] =
        (project.libraries[LOGIC_LIBRARY] ?? "library Logic version '1.0.0'\n") +
        '\n' +
        retrievalEntryText(project, c.code, r) +
        '\n'
    }
    expect(readLibrary(LOGIC_LIBRARY, project.libraries[LOGIC_LIBRARY]!).error).toBeUndefined()
    const read = new Map(projectRetrievals(project).map((p) => [p.code, p]))
    for (const c of vectors.cases) {
      const expected = toRetrieval(project, c.retrieval)
      expect([c.code, read.get(c.code)?.retrieval]).toEqual([c.code, expected])
      expect(read.get(c.code)?.problems).toEqual([])
    }
  })

  it('writes a custom retrieval: filled CQL body, the template and the XLSForm in tags', () => {
    const project = withReads()
    const text = retrievalEntryText(project, '#last_weight', {
      context: 'custom',
      reads: { system: defaultCodeSystem(project)!.url, code: 'weight' },
      expressions: [
        {
          language: 'text/cql',
          expression: 'Helper.ValueAsDecimal(Helper.GetObservationValue({{code}}))',
        },
        { language: 'text/x-xlsform', expression: "''" },
      ],
    })
    expect(text).toBe(`/*
 * @retrieval.context: custom
 * @retrieval.reads: weight
 * @retrieval.cql: Helper.ValueAsDecimal(Helper.GetObservationValue({{code}}))
 * @retrieval.xlsform: ''
 */
define "#last_weight":
  Helper.ValueAsDecimal(Helper.GetObservationValue("weight"))`)
  })

  it('saves a retrieval with its label in the calculate dictionary', () => {
    const doc = ProjectDocument.fromProject(withReads())
    doc.transact((m) =>
      m.saveRetrieval(
        planRetrievalSave(doc.snapshot(), {
          code: '#age_years',
          label: 'Age in years',
          retrieval: { context: 'patient', function: 'AgeInYears' },
        }),
      ),
    )
    const project = doc.snapshot()
    expect(project.libraries[LOGIC_LIBRARY]).toContain(
      '/*\n * @retrieval.context: patient\n * @retrieval.function: AgeInYears\n */\ndefine "#age_years":\n  AgeInYears',
    )
    expect(calculateCodeSystem(project)!.concepts['#age_years']!.display).toBe('Age in years')
    expect(projectRetrievals(project)).toMatchObject([
      { code: '#age_years', label: 'Age in years', source: 'library' },
    ])
    // A label concept with a # code is not "a retrieval code outside the dictionary".
    expect(validateProject(project).filter((i) => i.rule.startsWith('retrieval.code'))).toEqual([])
    doc.transact((m) =>
      m.removeRetrieval(LOGIC_LIBRARY, '#age_years', calculateCodeSystem(project)!.url),
    )
    expect(projectRetrievals(doc.snapshot())).toEqual([])
    expect(calculateCodeSystem(doc.snapshot())!.concepts['#age_years']).toBeUndefined()
  })

  it('reports a retrieval defined in the library and the dictionary, and an unknown tag', () => {
    const project = withReads()
    project.libraries[LOGIC_LIBRARY] =
      `/*\n * @retrieval.context: patient\n * @retrieval.when: now\n */\ndefine "#x": AgeInYears\n`
    expect(projectRetrievals(project)[0]!.problems.map((p) => p.code)).toEqual(['E_RETRIEVAL_TAG'])
  })
})

describe('a retrieval dictionary', () => {
  it('is read as it is, with no move into the logic library', () => {
    const files = fixtureFiles()
    const { project } = readProject(files)
    const url = 'http://example.org/fhir/CodeSystem/demo-retrieve'
    expect(project.codeSystems[url]!.conceptOrder).toEqual([
      '#prev_weight',
      '#age_years',
      '#last_weight',
    ])
    expect(project.libraries[LOGIC_LIBRARY] ?? '').not.toContain('@retrieval.')
    expect(projectRetrievals(project).map((r) => [r.code, r.label, r.source])).toEqual([
      ['#prev_weight', 'Weight in the last 30 days', 'dictionary'],
      ['#age_years', 'Age in years', 'dictionary'],
      ['#last_weight', 'Last recorded weight', 'dictionary'],
    ])
    expect(validateProject(project).filter((i) => i.severity === 'error')).toEqual([])
    const written = writeProject(project)
    expect(written['terminology/demo-retrieve.codesystem.json']).toBeDefined()
    expect(written['tricc.yaml']).not.toContain('cql/logic.cql')
    const back = readProject(written).project
    expect(projectRetrievals(back)).toEqual(projectRetrievals(project))
  })
})

describe('system|code in @retrieval.reads', () => {
  const DEMO = 'http://example.org/fhir/CodeSystem/demo'

  it('writes the code alone in the default dictionary, else system|code', () => {
    const project = withReads()
    const reads = { system: defaultCodeSystem(project)!.url, code: 'weight' }
    expect(retrievalEntryText(project, '#w', { context: 'encounter', reads })).toContain(
      '@retrieval.reads: weight\n',
    )
    // The same code in a second dictionary: the code alone could name either one.
    const other = 'http://example.org/fhir/CodeSystem/other'
    project.codeSystems[other] = {
      ...structuredClone(defaultCodeSystem(project)!),
      url: other,
      id: 'other',
      name: 'other',
    }
    expect(retrievalEntryText(project, '#w', { context: 'encounter', reads })).toContain(
      `@retrieval.reads: ${reads.system}|weight\n`,
    )
  })

  it('reads system|code with the system as url, id or name', () => {
    const { project } = readProject(fixtureFiles())
    for (const system of [DEMO, 'demo']) {
      project.libraries[LOGIC_LIBRARY] =
        `/*\n * @retrieval.context: history\n * @retrieval.function: Latest\n * @retrieval.reads: ${system}|weight\n */\ndefine "#w": null\n`
      expect(projectRetrievals(project).find((r) => r.code === '#w')?.retrieval.reads).toEqual({
        system: DEMO,
        code: 'weight',
      })
    }
  })
})

describe('label concepts', () => {
  it('a #code label concept needs no data type', () => {
    const doc = ProjectDocument.fromProject(withReads())
    doc.transact((m) =>
      m.saveRetrieval(
        planRetrievalSave(doc.snapshot(), {
          code: '#age_years',
          label: 'Age in years',
          retrieval: { context: 'patient', function: 'AgeInYears' },
        }),
      ),
    )
    const issues = validateProject(doc.snapshot()).filter(
      (i) => i.location.conceptCode === '#age_years',
    )
    expect(issues.map((i) => i.rule)).toEqual(['retrieval.unused'])
  })
})
