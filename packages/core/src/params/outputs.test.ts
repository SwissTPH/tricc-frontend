import { describe, expect, it } from 'vitest'
import type { Activity, CodeSystem, Concept, Project, TriccNode } from '../model/types.js'
import {
  createActivity,
  createBlock,
  createProcessActivity,
  createProject,
} from '../format/serialize/index.js'
import { decodeActivity, encodeActivity } from '../format/codec.js'
import { ProjectDocument } from '../document/doc.js'
import { asAbstractConcept } from '../terminology/abstract.js'
import { validateOutputs } from '../validate/outputs.js'
import { blockFields, blockOutputs, isBlockOutput, outputFields, privateFields } from './outputs.js'

/** feature/20261106-block-outputs-and-abstract-concepts.md §1.2, §2 (phase 4). */

const URL = 'http://tricc.org/CodeSystem/demo'

function add(activity: Activity, node: Partial<TriccNode> & { id: string; type: string }) {
  activity.nodes[node.id] = { ui: { x: 0, y: 0 }, ...node } as TriccNode
  activity.nodeOrder.push(node.id)
}

function use(
  id: string,
  args?: TriccNode['args'],
): Partial<TriccNode> & { id: string; type: string } {
  return { id, type: 'block', link: 'order-test', ...(args ? { args } : {}) }
}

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

/**
 * Block `order-test` (setting `test`): a calculate `test_ordered_{{test}}`, a decimal `score`,
 * a note. Page `tests` uses it with `malaria`, with nothing (inherits `test` from the
 * intervention, `urine`), and bound to its own setting `lab`.
 */
function sample(): Project {
  const project = createProject({ id: 'demo', title: 'Demo' })
  const block = createBlock({ id: 'order-test', title: 'Order test' })
  block.params = [{ name: 'test', type: 'choice', options: ['malaria', 'urine'], required: true }]
  add(block, { id: 'ordered', type: 'calculate', name: 'test_ordered_{{test}}' })
  add(block, { id: 'score', type: 'decimal', name: 'score', label: { en: 'Score for {{test}}' } })
  add(block, { id: 'msg', type: 'note', name: 'msg_{{test}}' })
  const tests = createActivity({ id: 'tests', title: 'Tests' })
  add(tests, use('use-malaria', { test: 'malaria' }))
  add(tests, use('use-inherited'))
  const triage = createProcessActivity({ id: 'triage', process: 'triage', calls: ['tests'] })
  project.activities = { 'order-test': block, tests, triage }
  project.interventions = [
    { id: 'child', activities: [{ ref: 'triage' }], args: { test: 'urine' } },
  ]
  project.codeSystems = {
    [URL]: dictionary([
      asAbstractConcept(
        {
          system: URL,
          code: 'test_ordered_{{test}}',
          display: 'Ordered: {{test}}',
          designations: [],
        },
        'order-test',
      ),
    ]),
  }
  project.defaultCodeSystem = URL
  return project
}

const call = (p: Project, id: string) => p.activities['tests']!.nodes[id]!

describe('block outputs', () => {
  it('fields are the inputs and calculations, in canvas order', () => {
    const block = sample().activities['order-test']!
    expect(blockFields(block).map((f) => [f.name, f.kind])).toEqual([
      ['test_ordered_{{test}}', 'calculation'],
      ['score', 'input'],
    ])
  })

  it('no list means all, a list means those, [] means none', () => {
    const block = sample().activities['order-test']!
    expect(outputFields(block)).toHaveLength(2)
    block.outputs = ['test_ordered_{{test}}']
    expect(isBlockOutput(block, 'score')).toBe(false)
    expect(privateFields(block).map((f) => f.name)).toEqual(['score'])
    block.outputs = []
    expect(outputFields(block)).toEqual([])
  })

  it('renders names with literal, inherited and bound values, labels from the abstract concept', () => {
    const p = sample()
    expect(blockOutputs(p, 'tests', call(p, 'use-malaria')).map((o) => [o.name, o.label])).toEqual([
      ['test_ordered_malaria', 'Ordered: malaria'],
      ['score', 'Score for malaria'],
    ])
    expect(blockOutputs(p, 'tests', call(p, 'use-inherited'))[0]!.name).toBe('test_ordered_urine')
    // Bound to a setting of the calling page, which the intervention sets.
    const bound = sample()
    bound.activities['tests']!.nodes['use-malaria']!.args = { test: '{{lab}}' }
    bound.activities['tests']!.params = [{ name: 'lab', type: 'string' }]
    bound.interventions[0]!.args = { test: 'urine', lab: 'malaria' }
    expect(blockOutputs(bound, 'tests', call(bound, 'use-malaria'))[0]!.name).toBe(
      'test_ordered_malaria',
    )
  })

  it('a concrete concept in the dictionary wins over the abstract one', () => {
    const p = sample()
    const cs = p.codeSystems[URL]!
    cs.concepts['test_ordered_malaria'] = {
      system: URL,
      code: 'test_ordered_malaria',
      display: 'Malaria RDT ordered',
      designations: [],
    }
    cs.conceptOrder.push('test_ordered_malaria')
    expect(blockOutputs(p, 'tests', call(p, 'use-malaria'))[0]!.label).toBe('Malaria RDT ordered')
  })

  it('a name with no single value at a use is unresolved', () => {
    const p = sample()
    p.interventions.push({ id: 'yi', activities: [{ ref: 'triage' }], args: { test: 'malaria' } })
    const [out] = blockOutputs(p, 'tests', call(p, 'use-inherited'))
    expect(out!.name).toBeUndefined()
    expect(validateOutputs(p).map((i) => [i.rule, i.severity, i.location.nodeId])).toContainEqual([
      'block.output-unresolved',
      'warning',
      'use-inherited',
    ])
  })

  it('outputs round-trip through the activity file and the live document, [] included', () => {
    for (const outputs of [undefined, [], ['score']]) {
      const block = sample().activities['order-test']!
      if (outputs) block.outputs = outputs
      const file = encodeActivity(block, 'en', '1.0.0')
      expect(file['outputs']).toEqual(outputs)
      expect(decodeActivity(file, 'en').outputs).toEqual(outputs)
      const p = sample()
      if (outputs) p.activities['order-test']!.outputs = outputs
      expect(ProjectDocument.fromProject(p).snapshot().activities['order-test']!.outputs).toEqual(
        outputs,
      )
    }
  })

  it('the list follows a renamed field and drops a removed one', () => {
    const p = sample()
    p.activities['order-test']!.outputs = ['score', 'test_ordered_{{test}}']
    const doc = ProjectDocument.fromProject(p)
    const node = p.activities['order-test']!.nodes['score']!
    doc.transact((tx) => tx.updateNode('order-test', { ...node, name: 'score_{{test}}' }))
    expect(doc.snapshot().activities['order-test']!.outputs).toEqual([
      'score_{{test}}',
      'test_ordered_{{test}}',
    ])
    doc.transact((tx) => tx.removeNode('order-test', 'ordered'))
    expect(doc.snapshot().activities['order-test']!.outputs).toEqual(['score_{{test}}'])
    doc.transact((tx) => tx.setBlockOutputs('order-test', undefined))
    expect(doc.snapshot().activities['order-test']!.outputs).toBeUndefined()
  })

  it('flags an unknown output, outputs on a page that is not a block, and a private read', () => {
    const p = sample()
    p.activities['order-test']!.outputs = ['test_ordered_{{test}}', 'gone']
    p.activities['tests']!.outputs = []
    add(p.activities['tests']!, {
      id: 'reads',
      type: 'calculate',
      name: 'uses_score',
      expression: { expression: '"score" > 1 and "test_ordered_malaria"' },
    })
    expect(
      validateOutputs(p).map((i) => [i.rule, i.location.activityId, i.location.nodeId]),
    ).toEqual([
      ['block.output-unknown', 'order-test', undefined],
      ['block.output-unknown', 'tests', undefined],
      ['block.private', 'tests', 'reads'],
    ])
  })

  it('flags two uses giving back one name for different kinds of value', () => {
    const p = sample()
    const other = createBlock({ id: 'other', title: 'Other' })
    add(other, { id: 'q', type: 'diagnosis', name: 'test_ordered_malaria' })
    p.activities['other'] = other
    add(p.activities['tests']!, { id: 'use-other', type: 'block', link: 'other' })
    expect(
      validateOutputs(p)
        .filter((i) => i.rule === 'block.output-clash')
        .map((i) => i.location.nodeId),
    ).toEqual(['use-malaria', 'use-other'])
  })
})
