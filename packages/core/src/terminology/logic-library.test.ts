import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readProject, writeProject, type ProjectFiles } from '../format/serialize/index.js'
import { ProjectDocument } from '../document/doc.js'
import { sampleProject } from '../format/__fixtures__.js'
import type { Concept, Project } from '../model/types.js'
import { validateProject } from '../validate/project.js'
import { calculateCodeSystem, emptyCodeSystem, projectDictionaries } from './dictionaries.js'
import {
  callersOf,
  dictionaryFunction,
  functionEntryText,
  LOGIC_LIBRARY,
  paramTagValue,
  parseTags,
  planFunctionSave,
  projectFunctions,
  readLibrary,
  recursionPath,
  removeEntry,
  replaceEntry,
  withoutDictionaryFunction,
} from './logic-library/index.js'
import { functionUsage } from './usage.js'

/**
 * A copy of `tricc/tests/data/projects/calculate_functions/` (SwissTPH/tricc#110), kept identical
 * to it: `diff -r` against the tricc folder shows nothing.
 */
const FIXTURE = fileURLToPath(new URL('./__fixtures__/calculate_functions', import.meta.url))

/** The tricc fixture `tests/data/projects/calculate_functions/`, as files. */
export function fixtureFiles(dir = FIXTURE): ProjectFiles {
  const files: ProjectFiles = {}
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const full = join(at, name)
      if (statSync(full).isDirectory()) walk(full)
      else files[relative(dir, full).split('\\').join('/')] = readFileSync(full, 'utf8')
    }
  }
  walk(dir)
  return files
}

const LIB = `library Logic version '1.0.0'

// a line comment between entries stays
define "Adult age": 18

/*
 * @description: Adult from a declared answer, else from the age
 * @retrieve: false
 * @param.age: fallback=age_years retrievals=#age_years
 */
define function IsAdult(age Integer, declared Boolean) returns Boolean:
  Coalesce(declared, age >= "Adult age")

define function Twice(x Decimal) returns Decimal:
  x * 2

define function Zscore(chart String, sex String, value Decimal) returns FHIR.decimal: external

/* a free comment at the end, not a doc comment */
`

describe('reading a library', () => {
  it('reads defines and functions with their range and tags', () => {
    const lib = readLibrary('logic', LIB)
    expect(lib.error).toBeUndefined()
    expect(lib.name).toBe('Logic')
    expect(lib.entries.map((e) => [e.kind, e.code])).toEqual([
      ['define', 'Adult age'],
      ['function', 'IsAdult'],
      ['function', 'Twice'],
      ['function', 'Zscore'],
    ])
    const adult = lib.entries[1]!
    expect(adult.text.startsWith('/*\n * @description')).toBe(true)
    expect(adult.text.endsWith('age >= "Adult age")')).toBe(true)
    expect(adult.params).toEqual([
      { name: 'age', type: 'Integer' },
      { name: 'declared', type: 'Boolean' },
    ])
    expect(adult.returns).toBe('Boolean')
    expect(adult.tags['param.age']).toBe('fallback=age_years retrievals=#age_years')
    expect(lib.entries[2]!.text.startsWith('define function Twice')).toBe(true)
    // A trailing comment belongs to no entry.
    expect(lib.entries[3]!.text.endsWith('external')).toBe(true)
    expect(lib.entries[3]!.body).toBe('external')
    expect(lib.entries[0]!.body).toBe('18')
  })

  it('reads @param tags like the engine', () => {
    const [fn, twice, z] = projectFunctions({ ...sampleProject(), libraries: { logic: LIB } })
    expect(fn).toMatchObject({
      code: 'IsAdult',
      returns: 'Boolean',
      library: 'logic',
      sources: ['library'],
      description: 'Adult from a declared answer, else from the age',
      pure: true,
      external: false,
      params: [
        { name: 'age', type: 'Integer', fallback: 'age_years', retrievals: ['#age_years'] },
        { name: 'declared', type: 'Boolean' },
      ],
      problems: [],
    })
    expect(twice!.pure).toBe(false)
    expect(z!.external).toBe(true)
  })

  it('reads and writes a system|code fallback', () => {
    const text = `/*\n * @param.age: fallback=http://example.org/fhir/CodeSystem/demo|age_years retrievals=#a\n * @param.declared: fallback=Demo."declared"\n */\ndefine function F(age Integer, declared Boolean) returns Boolean: true\n`
    const [fn] = projectFunctions({ ...sampleProject(), libraries: { logic: text } })
    expect(fn!.params).toEqual([
      {
        name: 'age',
        type: 'Integer',
        fallback: 'age_years',
        fallbackSystem: 'http://example.org/fhir/CodeSystem/demo',
        retrievals: ['#a'],
      },
      { name: 'declared', type: 'Boolean', fallback: 'declared' },
    ])
    expect(paramTagValue(fn!.params[0]!)).toBe(
      'fallback=http://example.org/fhir/CodeSystem/demo|age_years retrievals=#a',
    )
    expect(functionEntryText({ ...fn!, tags: {} })).toContain(
      ' * @param.age: fallback=http://example.org/fhir/CodeSystem/demo|age_years retrievals=#a\n',
    )
  })

  it('reports an unknown parameter tag and an unknown key', () => {
    const text = `/*\n@param.agee: fallback=x\n@param.declared: default=1\n*/\ndefine function F(age Integer, declared Boolean) returns Boolean: true\n`
    const [fn] = projectFunctions({ ...sampleProject(), libraries: { logic: text } })
    expect(fn!.problems.map((p) => p.code)).toEqual(['E_PARAM_TAG_UNKNOWN', 'E_PARAM_TAG_UNKNOWN'])
  })

  it('parses continued and lower-cased tags', () => {
    expect(parseTags('/*\n * @Description: one\n *   two\n * @param.Age: fallback=a\n */')).toEqual(
      {
        description: 'one two',
        'param.age': 'fallback=a',
      },
    )
  })

  it('marks a library that does not scan, and refuses to rewrite it', () => {
    const broken = `${LIB}\ndefine "x": ("unclosed"\n`
    expect(readLibrary('logic', broken).error).toMatch(/never closed/)
    expect(() =>
      replaceEntry('logic', broken, 'Twice', 'define function Twice(x Decimal) returns Decimal: x'),
    ).toThrow(/not readable/)
    expect(readLibrary('logic', '/* open').error).toMatch(/comment/)
  })

  it('marks a define it cannot read', () => {
    const lib = readLibrary('logic', `define function Bad(x Integer returns Integer: x\n`)
    expect(lib.entries[0]!.error).toBeTruthy()
  })
})

describe('writing an entry', () => {
  it('changes only that entry; comments and other defines are kept', () => {
    const next = replaceEntry(
      'logic',
      LIB,
      'Twice',
      functionEntryText({
        code: 'Twice',
        params: [{ name: 'x', type: 'Decimal', fallback: 'weight' }],
        returns: 'Decimal',
        body: 'x + x',
      }),
    )
    const before = readLibrary('logic', LIB)
    const after = readLibrary('logic', next)
    const twice = before.entries[2]!
    expect(next.slice(0, twice.range[0])).toBe(LIB.slice(0, twice.range[0]))
    expect(next.slice(after.entries[2]!.range[1])).toBe(LIB.slice(twice.range[1]))
    expect(after.entries[2]!.text).toBe(
      `/*\n * @param.x: fallback=weight\n */\ndefine function Twice(x Decimal) returns Decimal:\n  x + x`,
    )
    expect(next).toContain('/* a free comment at the end, not a doc comment */')
    expect(next).toContain('// a line comment between entries stays')
  })

  it('appends a new entry after a blank line', () => {
    const next = replaceEntry('logic', "library Logic version '1.0.0'\n", 'F', 'define "F": 1')
    expect(next).toBe('library Logic version \'1.0.0\'\n\ndefine "F": 1\n')
  })

  it('writes retrievals with commas, as the tag reads them back', () => {
    const text = functionEntryText({
      code: 'BMI',
      params: [
        { name: 'weight', type: 'Decimal', fallback: 'weight', retrievals: ['#a', '#b'] },
        { name: 'height', type: 'Decimal' },
      ],
      returns: 'Decimal',
      body: 'weight / (height * height)',
      tags: { description: 'Body mass index', retrieve: 'false' },
    })
    expect(text).toContain(' * @param.weight: fallback=weight retrievals=#a,#b')
    const [fn] = projectFunctions({ ...sampleProject(), libraries: { logic: text } })
    expect(fn!.params[0]).toEqual({
      name: 'weight',
      type: 'Decimal',
      fallback: 'weight',
      retrievals: ['#a', '#b'],
    })
    expect(fn!.description).toBe('Body mass index')
  })

  it('removes an entry and the blank line after it', () => {
    const next = removeEntry('logic', LIB, 'Twice')
    expect(next).not.toContain('Twice')
    expect(next).toContain('age >= "Adult age")\n\ndefine function Zscore')
  })

  it('writes through the document: only the entry changes, and two entries merge', () => {
    const a = ProjectDocument.fromProject({
      ...sampleProject(),
      libraries: { [LOGIC_LIBRARY]: LIB },
    })
    const b = ProjectDocument.fromDoc(new (a.doc.constructor as typeof import('yjs').Doc)())
    b.applyUpdate(a.encodeState())
    a.transact((m) =>
      m.setLibraryEntry(
        LOGIC_LIBRARY,
        'Twice',
        'define function Twice(x Decimal) returns Decimal:\n  x + x',
      ),
    )
    b.transact((m) => m.setLibraryEntry(LOGIC_LIBRARY, 'Adult age', 'define "Adult age": 21'))
    a.applyUpdate(b.encodeState())
    const text = a.snapshot().libraries[LOGIC_LIBRARY]!
    expect(text).toContain('define "Adult age": 21')
    expect(text).toContain('x + x')
    a.transact((m) => m.removeLibraryEntry(LOGIC_LIBRARY, 'Zscore'))
    expect(a.snapshot().libraries[LOGIC_LIBRARY]).not.toContain('Zscore')
  })

  it('creates the logic library with its first function', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    doc.transact((m) =>
      m.setLibraryEntry(LOGIC_LIBRARY, 'F', 'define function F() returns Integer: 1'),
    )
    expect(doc.snapshot().libraries[LOGIC_LIBRARY]).toBe(
      "library Logic version '1.0.0'\n\ndefine function F() returns Integer: 1\n",
    )
    expect(writeProject(doc.snapshot())['cql/logic.cql']).toBeDefined()
    expect(writeProject(doc.snapshot())['tricc.yaml']).toContain('cql/logic.cql')
  })
})

/** A calculate concept with dictionary function extensions (another tool wrote it). */
function dictionaryConcept(): Concept {
  return {
    system: 'x',
    code: 'BMI',
    display: 'Body mass index',
    designations: [],
    dataType: 'decimal',
    extra: {
      extension: [
        {
          url: 'http://tricc.org/fhir/StructureDefinition/function-parameter',
          extension: [
            { url: 'name', valueString: 'weight' },
            { url: 'type', valueCode: 'decimal' },
            { url: 'fallback', valueCoding: { system: 's', code: 'weight' } },
            { url: 'retrieval', valueCode: '#last_weight' },
          ],
        },
        {
          url: 'http://tricc.org/fhir/StructureDefinition/function-parameter',
          extension: [
            { url: 'name', valueString: 'height' },
            { url: 'type', valueCode: 'decimal' },
          ],
        },
        {
          url: 'http://tricc.org/fhir/StructureDefinition/function-body',
          valueExpression: { language: 'text/cql', expression: 'weight / (height * height)' },
        },
        { url: 'http://example.org/other', valueString: 'kept' },
      ],
    },
  }
}

function withCalculate(project: Project, concept: Concept): Project {
  const dictionary = projectDictionaries(project).find((d) => d.kind === 'calculate')!
  const cs = calculateCodeSystem(project) ?? emptyCodeSystem(dictionary)
  cs.concepts[concept.code] = { ...concept, system: cs.url }
  cs.conceptOrder.push(concept.code)
  project.codeSystems[cs.url] = cs
  return project
}

describe('dictionary functions', () => {
  it('reads the dictionary extensions as the engine does', () => {
    expect(dictionaryFunction(dictionaryConcept())).toMatchObject({
      code: 'BMI',
      returns: 'decimal',
      body: 'weight / (height * height)',
      sources: ['dictionary'],
      params: [
        { name: 'weight', type: 'decimal', fallback: 'weight', retrievals: ['#last_weight'] },
        { name: 'height', type: 'decimal' },
      ],
    })
  })

  it('removes only the function extensions when they move to the library', () => {
    const moved = withoutDictionaryFunction(dictionaryConcept())
    expect(moved.extra).toEqual({
      extension: [{ url: 'http://example.org/other', valueString: 'kept' }],
    })
  })

  it('links a library function and a dictionary concept with the same code', () => {
    const project = withCalculate(sampleProject(), {
      ...dictionaryConcept(),
      extra: {
        extension: (dictionaryConcept().extra!['extension'] as unknown[]).slice(0, 2),
      },
    })
    project.libraries = {
      logic:
        'define function BMI(weight Decimal, height Decimal) returns Decimal: weight / (height * height)\n',
    }
    const [fn] = projectFunctions(project)
    expect(fn).toMatchObject({
      sources: ['dictionary', 'library'],
      params: [
        { name: 'weight', type: 'Decimal', fallback: 'weight', retrievals: ['#last_weight'] },
        { name: 'height', type: 'Decimal' },
      ],
      problems: [],
    })
  })

  it('reports two bodies and different parameters', () => {
    const project = withCalculate(sampleProject(), dictionaryConcept())
    project.libraries = {
      logic: 'define function BMI(w Decimal, height Decimal) returns Decimal: 1\n',
    }
    expect(projectFunctions(project)[0]!.problems.map((p) => p.code)).toEqual([
      'E_FUNCTION_TWICE',
      'E_FUNCTION_SIGNATURE_MISMATCH',
    ])
  })
})

describe('calls between functions', () => {
  const lib = (body: string) => `define function A(x Integer) returns Integer: B(x)
define function B(x Integer) returns Integer: ${body}
define function C(x Integer) returns Integer: x
`
  it('lets a chain A > B > C pass and finds A > B > A', () => {
    const chain = projectFunctions({ ...sampleProject(), libraries: { logic: lib('C(x)') } })
    expect(recursionPath(chain, 'A')).toBeUndefined()
    const loop = projectFunctions({ ...sampleProject(), libraries: { logic: lib('A(x) + 1') } })
    expect(recursionPath(loop, 'A')).toEqual(['A', 'B', 'A'])
  })

  it('lists who calls a function, directly or not', () => {
    const chain = projectFunctions({ ...sampleProject(), libraries: { logic: lib('C(x)') } })
    expect(callersOf(chain, 'C').sort()).toEqual(['A', 'B'])
    expect(callersOf(chain, 'A')).toEqual([])
  })

  it('counts calls in expressions and in function bodies', () => {
    const project = sampleProject()
    project.libraries = { logic: lib('C(x)') }
    const activity = Object.values(project.activities)[0]!
    const node = Object.values(activity.nodes)[0]!
    node.relevance = { expression: 'C(1) > 0 and A(2) = C(3)' }
    expect(functionUsage(project, 'C').map((u) => u.inFunction ?? u.site?.nodeId)).toEqual([
      node.id,
      node.id,
      'B',
    ])
  })
})

describe('the tricc calculate_functions fixture', () => {
  it('loads, links IsAdult and BMI, and validates without errors', () => {
    const { project } = readProject(fixtureFiles())
    expect(project.libraries['functions']).toContain('define function IsAdult')
    expect(project.libraryPaths).toEqual({ functions: 'libraries/functions.cql' })
    const fns = projectFunctions(project)
    expect(fns.map((f) => [f.code, f.sources])).toEqual([
      ['IsAdult', ['dictionary', 'library']],
      ['BMI', ['dictionary']],
    ])
    expect(fns[0]!.params[0]).toMatchObject({ fallback: 'age_years', retrievals: ['#age_years'] })
    expect(project.decisionTables?.['t_weight']?.inputs[0]?.retrievals).toEqual(['#prev_weight'])
    const errors = validateProject(project).filter((i) => i.severity === 'error')
    expect(errors).toEqual([])
  })

  it('saves its library, tables and dictionaries unchanged', () => {
    const files = fixtureFiles()
    const { project } = readProject(files)
    const written = writeProject(ProjectDocument.fromProject(project).snapshot())
    for (const path of [
      'libraries/functions.cql',
      'tables/t_weight.yaml',
      'tables/t_age.yaml',
      'tables/t_free.yaml',
    ])
      expect(written[path]).toBe(files[path])
    expect(written['tricc.yaml']).toContain('libraries/functions.cql')
    const again = readProject(written).project
    expect(projectFunctions(again)).toEqual(projectFunctions(project))
  })
})

describe('saving a function', () => {
  it('writes the define, creates its calculate concept and keeps dataType = returns', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const plan = planFunctionSave(doc.snapshot(), {
      code: 'IsAdult',
      label: 'is adult',
      params: [{ name: 'age', type: 'Integer', fallback: 'age_years' }],
      returns: 'Boolean',
      body: 'age >= 18',
    })
    doc.transact((m) => m.saveFunction(plan))
    const project = doc.snapshot()
    expect(project.libraries[LOGIC_LIBRARY]).toContain(' * @param.age: fallback=age_years')
    const concept = calculateCodeSystem(project)!.concepts['IsAdult']!
    expect(concept).toMatchObject({ display: 'is adult', dataType: 'boolean' })
  })

  it('moves dictionary extensions into the library on the first edit', () => {
    const doc = ProjectDocument.fromProject(withCalculate(sampleProject(), dictionaryConcept()))
    const fn = projectFunctions(doc.snapshot())[0]!
    doc.transact((m) =>
      m.saveFunction(planFunctionSave(doc.snapshot(), { ...fn, body: 'weight / height / height' })),
    )
    const project = doc.snapshot()
    const concept = calculateCodeSystem(project)!.concepts['BMI']!
    expect(concept.extra).toEqual({
      extension: [{ url: 'http://example.org/other', valueString: 'kept' }],
    })
    expect(concept.display).toBe('Body mass index')
    expect(projectFunctions(project)).toMatchObject([
      {
        code: 'BMI',
        library: LOGIC_LIBRARY,
        sources: ['library'],
        body: 'weight / height / height',
        params: [
          { name: 'weight', fallback: 'weight', retrievals: ['#last_weight'] },
          { name: 'height' },
        ],
      },
    ])
  })

  it('renames a function: the old entry and concept go', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const draft = { code: 'F', params: [], returns: 'Integer', body: '1', label: 'f' }
    doc.transact((m) => m.saveFunction(planFunctionSave(doc.snapshot(), draft)))
    doc.transact((m) =>
      m.saveFunction(planFunctionSave(doc.snapshot(), { ...draft, code: 'G' }, { previous: 'F' })),
    )
    const project = doc.snapshot()
    expect(projectFunctions(project).map((f) => f.code)).toEqual(['G'])
    expect(calculateCodeSystem(project)!.concepts['F']).toBeUndefined()
    expect(calculateCodeSystem(project)!.concepts['G']!.display).toBe('f')
  })
})
