import { describe, expect, it } from 'vitest'
import { editableFields, withField } from './conflict-fields.js'

describe('the parts of a conflict edited in place (feature/20261226-merge-conflicts.md)', () => {
  it('finds texts, labels, expressions and options, with the guideline beside them', () => {
    const proposal = {
      id: 'n',
      type: 'select_one',
      name: 'cough',
      label: { en: 'Cough?', fr: 'Toux ?' },
      relevance: { expression: 'age > 2' },
      options: [
        { id: 'o1', name: 'yes', label: { en: 'Yes' } },
        { id: 'o2', name: 'no', label: { en: 'No' } },
      ],
      required: true,
    }
    const main = {
      ...proposal,
      label: { en: 'Coughing?' },
      options: [{ id: 'o1', label: { en: 'Y' } }],
    }
    const fields = editableFields(proposal, main, 'en')
    expect(fields.map((f) => [f.path.join('.'), f.label, f.value, f.main])).toEqual([
      ['name', 'Name', 'cough', 'cough'],
      ['label.en', 'Label', 'Cough?', 'Coughing?'],
      ['relevance.expression', 'Relevance (CQL)', 'age > 2', 'age > 2'],
      ['options.0.label.en', 'Option yes', 'Yes', 'Y'],
      ['options.1.label.en', 'Option no', 'No', ''],
    ])
  })

  it('a plain text (a library entry) is one field; a concept has its texts', () => {
    expect(editableFields('define X: 1', 'define X: 2', 'en')).toEqual([
      { path: [], label: 'Text', value: 'define X: 1', main: 'define X: 2' },
    ])
    const concept = {
      system: 's',
      code: 'c',
      display: 'Fever',
      designations: [{ language: 'fr', value: 'Fièvre' }],
    }
    expect(editableFields(concept, undefined, 'en').map((f) => f.path.join('.'))).toEqual([
      'display',
      'designations.0.value',
    ])
    expect(editableFields(42, 43, 'en')).toEqual([])
  })

  it('writes a text, and an empty one removes the part it leaves empty', () => {
    const value = { id: 'n', label: { en: 'Cough?' }, relevance: { expression: 'x' } }
    expect(withField(value, ['label', 'en'], 'Coughing?')).toEqual({
      id: 'n',
      label: { en: 'Coughing?' },
      relevance: { expression: 'x' },
    })
    expect(withField(value, ['relevance', 'expression'], '')).toEqual({
      id: 'n',
      label: { en: 'Cough?' },
    })
    expect(withField(value, ['hint', 'en'], 'Ask')).toMatchObject({ hint: { en: 'Ask' } })
    expect(withField('a', [], 'b')).toBe('b')
    // The value given is left as it was.
    expect(value.label.en).toBe('Cough?')
  })
})
