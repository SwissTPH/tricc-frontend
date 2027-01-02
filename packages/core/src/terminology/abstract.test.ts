import { describe, expect, it } from 'vitest'
import type { CodeSystem, Concept, Project, TriccNode } from '../model/types.js'
import {
  createActivity,
  createBlock,
  createProcessActivity,
  createProject,
} from '../format/serialize/index.js'
import { decodeCodeSystem, encodeCodeSystem } from '../format/codec.js'
import { conceptFromY, conceptToY } from '../document/codec.js'
import { ProjectDocument } from '../document/doc.js'
import { validateAbstractConcepts } from '../validate/abstract.js'
import { asAbstractConcept, isAbstractConcept, isTemplateCode, offeredOn } from './abstract.js'
import * as Y from 'yjs'

/** feature/20261106-block-outputs-and-abstract-concepts.md §1.3 (phase 2). */

const URL = 'http://tricc.org/CodeSystem/demo'

function dictionary(concepts: Concept[]): CodeSystem {
  return {
    id: 'demo',
    url: URL,
    status: 'draft',
    content: 'complete',
    concepts: Object.fromEntries(concepts.map((c) => [c.code, c])),
    conceptOrder: concepts.map((c) => c.code),
  }
}

const ABSTRACT: Concept = asAbstractConcept(
  {
    system: URL,
    code: 'msg_test_ordered_{{test}}',
    display: 'Test ordered: {{test}}',
    designations: [{ language: 'fr', value: 'Test demandé : {{test}}' }],
  },
  'order-test',
)

function add(activity: { nodes: Record<string, TriccNode>; nodeOrder: string[] }, node: TriccNode) {
  activity.nodes[node.id] = node
  activity.nodeOrder.push(node.id)
}

/** Block `order-test` (test) with a note named by the setting, used by page `tests`. */
function sample(): Project {
  const project = createProject({ id: 'demo', title: 'Demo' })
  const block = createBlock({ id: 'order-test', title: 'Order test' })
  block.params = [{ name: 'test', type: 'choice', options: ['malaria', 'urine'], required: true }]
  add(block, { id: 'msg', type: 'note', name: 'msg_test_ordered_{{test}}' } as TriccNode)
  const tests = createActivity({ id: 'tests', title: 'Tests' })
  add(tests, {
    id: 'use',
    type: 'block',
    link: 'order-test',
    args: { test: 'malaria' },
    ui: { x: 0, y: 0 },
  } as TriccNode)
  const triage = createProcessActivity({ id: 'triage', process: 'triage', calls: ['tests'] })
  project.activities = { 'order-test': block, tests, triage }
  project.codeSystems = { [URL]: dictionary([structuredClone(ABSTRACT)]) }
  project.defaultCodeSystem = URL
  return project
}

describe('abstract concepts', () => {
  it('a template code holds a setting and is otherwise a name', () => {
    expect(isTemplateCode('msg_test_ordered_{{test}}')).toBe(true)
    expect(isTemplateCode('{{prefix}}_temp')).toBe(true)
    expect(isTemplateCode('msg_test_ordered')).toBe(false)
    expect(isTemplateCode('msg {{test}}')).toBe(false)
    expect(isTemplateCode('msg_{{Test}}')).toBe(false)
  })

  it('is template, not selectable, and owned by its block', () => {
    expect(ABSTRACT).toMatchObject({ kind: 'template', notSelectable: true, owner: 'order-test' })
    expect(isAbstractConcept(ABSTRACT)).toBe(true)
    expect(offeredOn(ABSTRACT, 'order-test')).toBe(true)
    expect(offeredOn(ABSTRACT, 'tests')).toBe(false)
    expect(offeredOn(ABSTRACT, undefined)).toBe(false)
    expect(offeredOn({ ...ABSTRACT, kind: undefined }, 'tests')).toBe(true)
  })

  it('round-trips through the CodeSystem file with the properties tricc_oo reads', () => {
    const file = encodeCodeSystem(dictionary([ABSTRACT]))
    const [written] = file['concept'] as { property: unknown[] }[]
    expect(written!.property).toEqual([
      { code: 'kind', valueCode: 'template' },
      { code: 'notSelectable', valueBoolean: true },
      { code: 'owner', valueCode: 'order-test' },
    ])
    expect(decodeCodeSystem(file).concepts['msg_test_ordered_{{test}}']).toEqual(ABSTRACT)
  })

  it('round-trips through the live document', () => {
    const doc = new Y.Doc()
    const m = doc.getMap<Y.Map<unknown>>('c')
    m.set('x', conceptToY(ABSTRACT))
    expect(conceptFromY(m.get('x')!)).toEqual(ABSTRACT)
  })

  it('renaming the setting renames the abstract concept, its texts and the node', () => {
    const doc = ProjectDocument.fromProject(sample())
    doc.transact((tx) =>
      tx.updateParam('order-test', 'test', {
        name: 'lab_test',
        type: 'choice',
        options: ['malaria', 'urine'],
        required: true,
      }),
    )
    const p = doc.snapshot()
    expect(p.activities['order-test']!.nodes['msg']!.name).toBe('msg_test_ordered_{{lab_test}}')
    const cs = p.codeSystems[URL]!
    expect(cs.concepts['msg_test_ordered_{{test}}']).toBeUndefined()
    const renamed = cs.concepts['msg_test_ordered_{{lab_test}}']!
    expect(renamed.display).toBe('Test ordered: {{lab_test}}')
    expect(renamed.designations[0]!.value).toBe('Test demandé : {{lab_test}}')
    expect(renamed.owner).toBe('order-test')
  })

  it('is valid in its block, and an error elsewhere or as an answer', () => {
    const project = sample()
    expect(validateAbstractConcepts(project)).toEqual([])
    add(project.activities['tests']!, {
      id: 'outside',
      type: 'note',
      concept: { system: URL, code: 'msg_test_ordered_{{test}}' },
    } as TriccNode)
    add(project.activities['tests']!, {
      id: 'ask',
      type: 'select_one',
      name: 'which',
      options: [
        { id: 'a', name: 'a', concept: { system: URL, code: 'msg_test_ordered_{{test}}' } },
      ],
    } as TriccNode)
    expect(
      validateAbstractConcepts(project).map((i) => [i.rule, i.location.nodeId, i.location.field]),
    ).toEqual([
      ['concept.abstract-selected', 'outside', 'concept'],
      ['concept.abstract-selected', 'ask', 'options.a'],
    ])
  })
})
