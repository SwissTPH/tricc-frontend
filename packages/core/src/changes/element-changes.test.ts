import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import type { Project } from '../model/types.js'
import { elementsOf } from './elements.js'
import { canonicalJson, elementChanges, hashValue, withoutLayout } from './element-changes.js'
import { elementKey, entryOf, kindOf, elementOf, isLayoutKey } from './keys.js'
import { elementKindName, elementLabel } from './labels.js'

const URL = 'http://tricc.org/CodeSystem/tricc'
const A = 'triage-danger-signs'

function diff(before: Project, after: Project) {
  return elementChanges(elementsOf(before), elementsOf(after))
}

describe('element keys', () => {
  it('names kinds, entries and layout', () => {
    const node = elementKey.node(A, 'n-weight')
    expect(node).toBe('activity:triage-danger-signs/node:n-weight')
    expect(kindOf(node)).toBe('node')
    expect(kindOf(elementKey.layout(node))).toBe('node')
    expect(isLayoutKey(elementKey.layout(node))).toBe(true)
    expect(elementOf(elementKey.layout(node))).toBe(node)
    expect(entryOf(node)).toBe(`activities/${A}`)
    expect(entryOf(elementKey.concept(URL, 'weight'))).toBe(`codeSystems/${URL}`)
    expect(entryOf(elementKey.libraryEntry('Shared', 'Age'))).toBe('libraries/Shared')
    expect(entryOf(elementKey.project('title'))).toBe('title')
    expect(entryOf(elementKey.project('version'))).toBe('meta')
    expect(kindOf(elementKey.table('dose'))).toBe('table')
  })
})

describe('elementsOf', () => {
  it('splits an activity into its header, nodes, edges and layout', () => {
    const els = elementsOf(sampleProject())
    const header = els.get(elementKey.activity(A)) as Record<string, unknown>
    expect(header).toMatchObject({ id: A, labels: ['triage'] })
    expect(header).not.toHaveProperty('nodes')
    expect(header).not.toHaveProperty('ui')
    expect(els.get(elementKey.layout(elementKey.activity(A)))).toEqual({ x: 0, y: 0, zoom: 1 })
    const node = els.get(elementKey.node(A, 'n-weight')) as Record<string, unknown>
    expect(node).toMatchObject({ id: 'n-weight' })
    expect(node).not.toHaveProperty('ui')
    expect(els.has(elementKey.layout(elementKey.node(A, 'n-weight')))).toBe(true)
    expect(els.get(elementKey.concept(URL, 'weight'))).toMatchObject({ code: 'weight' })
    expect(els.get(elementKey.codeSystem(URL))).not.toHaveProperty('concepts')
  })

  it('splits a library into its entries and the text around them', () => {
    const p = sampleProject()
    p.libraries['Shared'] =
      'library Shared version \'1.0.0\'\n\n/** Age */\ndefine "Age": 3\n\ndefine "Old": Age > 5\n'
    const els = elementsOf(p)
    expect(els.get(elementKey.libraryEntry('Shared', 'Age'))).toBe('/** Age */\ndefine "Age": 3')
    expect(els.get(elementKey.libraryEntry('Shared', 'Old'))).toBe('define "Old": Age > 5')
    expect(els.get(elementKey.library('Shared'))).toEqual({
      text: "library Shared version '1.0.0'",
    })
  })

  it('keeps an image as its hash and size, not its bytes', () => {
    const p = sampleProject()
    p.images = { logo: { id: 'logo', contentType: 'image/png', data: new Uint8Array([1, 2, 3]) } }
    const value = elementsOf(p).get(elementKey.image('logo')) as Record<string, unknown>
    expect(value).toMatchObject({ contentType: 'image/png', size: 3 })
    expect(typeof value['sha256']).toBe('string')
  })
})

describe('elementChanges', () => {
  it('is empty for the same project', () => {
    expect(diff(sampleProject(), sampleProject())).toEqual([])
  })

  it('gives an added node, a changed concept and a removed table', () => {
    const before = sampleProject()
    before.decisionTables = {
      dose: { id: 'dose', hitPolicy: 'first', inputs: [], outputs: [], rules: [] },
    }
    const after = sampleProject()
    after.activities[A]!.nodes['n-new'] = { id: 'n-new', type: 'note', name: 'n_new' }
    after.activities[A]!.nodeOrder.push('n-new')
    after.codeSystems[URL]!.concepts['weight']!.display = 'Body weight'

    const changes = diff(before, after)
    expect(changes.map((c) => [c.key, c.status])).toEqual([
      [elementKey.node(A, 'n-new'), 'added'],
      [elementKey.concept(URL, 'weight'), 'changed'],
      [elementKey.table('dose'), 'removed'],
    ])
    const concept = changes.find((c) => c.key === elementKey.concept(URL, 'weight'))!
    expect(concept.before).toMatchObject({ code: 'weight' })
    expect(concept.after).toMatchObject({ display: 'Body weight' })
  })

  it('marks a move as a layout change only', () => {
    const after = sampleProject()
    after.activities[A]!.nodes['n-weight']!.ui = { x: 999, y: 1 }
    const changes = diff(sampleProject(), after)
    expect(changes).toEqual([
      expect.objectContaining({
        key: elementKey.layout(elementKey.node(A, 'n-weight')),
        status: 'changed',
        layout: true,
      }),
    ])
    expect(withoutLayout(changes)).toEqual([])
  })

  it('pairs a concept code change into one change with renamedFrom', () => {
    const after = sampleProject()
    const concepts = after.codeSystems[URL]!.concepts
    concepts['body_weight'] = { ...concepts['weight']!, code: 'body_weight' }
    delete concepts['weight']
    const changes = diff(sampleProject(), after)
    expect(changes).toEqual([
      expect.objectContaining({
        key: elementKey.concept(URL, 'body_weight'),
        status: 'changed',
        renamedFrom: elementKey.concept(URL, 'weight'),
      }),
    ])
  })

  it('compares only the keys asked for', () => {
    const after = sampleProject()
    after.version = '9'
    after.codeSystems[URL]!.concepts['weight']!.display = 'x'
    const only = elementChanges(elementsOf(sampleProject()), elementsOf(after), [
      elementKey.project('version'),
    ])
    expect(only.map((c) => c.key)).toEqual([elementKey.project('version')])
  })
})

describe('canonicalJson', () => {
  it('ignores key order and undefined members', () => {
    expect(canonicalJson({ b: 1, a: { d: undefined, c: 2 } })).toBe('{"a":{"c":2},"b":1}')
    expect(hashValue({ a: 1, b: 2 })).toBe(hashValue({ b: 2, a: 1 }))
  })
})

describe('elementLabel', () => {
  it('names elements from the project, a removed one from its recorded value', () => {
    const p = sampleProject()
    expect(elementLabel(p, elementKey.activity(A), 'en')).toBe('Triage — danger signs')
    expect(elementKindName(elementKey.node(A, 'n-weight'))).toBe('Node')
    expect(elementLabel(p, elementKey.concept(URL, 'weight'), 'en')).toMatch(/\(weight\)/)
    expect(elementLabel(p, elementKey.layout(elementKey.activity(A)), 'en')).toMatch(/\(layout\)$/)
    expect(elementLabel(p, elementKey.table('gone'), 'en', { title: 'Old doses' })).toBe(
      'Old doses',
    )
    expect(elementLabel(p, elementKey.libraryEntry('Shared', 'Age'), 'en')).toBe('Age — Shared')
  })
})
