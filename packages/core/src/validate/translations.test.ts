import { describe, expect, it } from 'vitest'
import { createProject } from '../format/serialize/index.js'
import { flavourScopeExtension, scopeExtension } from '../terminology/designation.js'
import type { Concept, Designation, Project } from '../model/types.js'
import { validateTranslations } from './translations.js'
import { validateProject } from './project.js'
import { decodeCodeSystem } from '../format/codec.js'

const use = (code: string) => ({
  system:
    code === 'display'
      ? 'http://terminology.hl7.org/CodeSystem/designation-usage'
      : 'https://tricc.org/CodeSystem/designation-use',
  code,
})
const q = (language: string, value: string, extra: Partial<Designation> = {}): Designation => ({
  language,
  use: use('q-display'),
  value,
  ...extra,
})

function projectWith(concept: Partial<Concept>, available = ['en', 'fr']): Project {
  const project = createProject({ id: 'p', title: 'P' })
  project.languages = { default: 'en', available }
  project.codeSystems['http://x'] = {
    id: 'x',
    url: 'http://x',
    status: 'draft',
    content: 'complete',
    concepts: {
      fever: { system: 'http://x', code: 'fever', designations: [], ...concept } as Concept,
    },
    conceptOrder: ['fever'],
  }
  return project
}

const rules = (p: Project) => validateTranslations(p).map((i) => `${i.rule}:${i.location.language}`)

describe('concept translations (feature/20261207-concept-language-tabs.md §2)', () => {
  it('flags the default texts with no translation, one issue per language, naming the fields', () => {
    const p = projectWith(
      { display: 'Fever', designations: [q('en', 'Does the child have fever?')] },
      ['en', 'fr', 'sw'],
    )
    expect(rules(p)).toEqual(['text.untranslated:fr', 'text.untranslated:sw'])
    expect(validateTranslations(p)[0]!.message).toContain('display name and questionnaire text')
  })

  it('is silent in a project with one language, and once every text is translated', () => {
    expect(rules(projectWith({ display: 'Fever' }, ['en']))).toEqual([])
    const done = projectWith({
      display: 'Fever',
      designations: [
        q('en', 'Fever?'),
        q('fr', 'Fièvre ?'),
        { language: 'fr', use: use('display'), value: 'Fièvre' },
      ],
    })
    expect(rules(done)).toEqual([])
  })

  it('flags a translation equal to the original, whitespace aside', () => {
    const p = projectWith({
      display: 'SpO2',
      designations: [
        { language: 'fr', use: use('display'), value: ' SpO2 ' },
        q('en', 'Measure  the SpO2'),
        q('fr', 'Measure the SpO2'),
      ],
    })
    expect(rules(p)).toEqual(['text.same-as-default:fr'])
  })

  it('checks a flavour text against the same flavour in the default language', () => {
    const second = { extension: flavourScopeExtension('second') }
    const p = projectWith({
      display: 'Fever',
      designations: [
        { language: 'fr', use: use('display'), value: 'Fièvre' },
        q('en', 'Fever?'),
        q('fr', 'Fièvre ?'),
        q('en', 'Fever again?', second),
      ],
    })
    const [i] = validateTranslations(p)
    expect(i?.rule).toBe('text.untranslated')
    expect(i?.message).toContain('questionnaire text (flavour second)')
  })

  it('flags texts in a language the project lacks, with a fix adding it', () => {
    const p = projectWith({ designations: [q('pt', 'Febre?')] }, ['en'])
    const [i] = validateTranslations(p)
    expect(i?.rule).toBe('concept.language-not-in-project')
    expect(i?.location.language).toBe('pt')
    expect(i?.fix?.kind).toBe('project.add-language')
  })

  it('drops texts for one intervention when a dictionary is read, and never flags them', () => {
    const cs = decodeCodeSystem({
      resourceType: 'CodeSystem',
      id: 'x',
      url: 'http://x',
      status: 'draft',
      content: 'complete',
      concept: [
        {
          code: 'fever',
          display: 'Fever',
          designation: [
            q('en', 'Fever?'),
            q('en', 'Fever? (community)', { extension: scopeExtension(['community']) }),
          ],
        },
      ],
    })
    expect(cs.concepts['fever']!.designations).toEqual([q('en', 'Fever?')])
    const p = projectWith(
      { designations: [q('en', 'Fever?', { extension: scopeExtension(['community']) })] },
      ['en'],
    )
    const found = validateProject(p).map((i) => i.rule)
    expect(found).not.toContain('concept.unknown-intervention')
  })
})
