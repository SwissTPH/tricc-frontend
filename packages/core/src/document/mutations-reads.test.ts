import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Activity, Project, TriccNode } from '../model/types.js'
import {
  createActivity,
  createBlock,
  createProcessActivity,
  createProject,
} from '../format/serialize/index.js'
import { applyParamSync } from '../params/sync.js'
import { ProjectDocument } from './doc.js'
import * as codec from './codec.js'

// Count full reads of the document: the parameter sync must not need one (#96, R2).
vi.mock('./codec.js', async (original) => {
  const actual = await original<typeof import('./codec.js')>()
  return { ...actual, projectFromDoc: vi.fn(actual.projectFromDoc) }
})
const reads = vi.mocked(codec.projectFromDoc)
/** Reads of the whole document: without a previous snapshot to start from. */
const fullReads = () => reads.mock.calls.filter(([, reuse]) => !reuse).length

function call(id: string, type: 'block' | 'goto', link: string, args?: TriccNode['args']) {
  return { id, type, link, ...(args ? { args } : {}), ui: { x: 0, y: 0 } } as TriccNode
}

function add(activity: Activity, node: TriccNode): void {
  activity.nodes[node.id] = node
  activity.nodeOrder.push(node.id)
}

/** A block `temp` (site, threshold) used by `danger`, under process `triage`. */
function sample(): Project {
  const project = createProject({ id: 'demo', title: 'Demo' })
  const block = createBlock({ id: 'temp', title: 'Measure temperature' })
  block.params = [
    { name: 'site', type: 'choice', options: ['axillary', 'rectal'], required: true },
    { name: 'threshold', type: 'number', default: 37.5 },
  ]
  add(block, { id: 'q', type: 'decimal', name: 'temp_{{site}}' } as TriccNode)
  const danger = createActivity({ id: 'danger', title: 'Danger signs' })
  add(danger, call('use', 'block', 'temp', { threshold: 38 }))
  add(danger, call('go', 'goto', 'temp'))
  const triage = createProcessActivity({ id: 'triage', process: 'triage', calls: ['danger'] })
  project.activities = { temp: block, danger, triage }
  applyParamSync(project)
  return project
}

describe('mutations read no full project (#96)', () => {
  let doc: ProjectDocument
  beforeEach(() => {
    doc = ProjectDocument.fromProject(sample())
    doc.snapshot()
    reads.mockClear()
  })

  it('a call-node edit', () => {
    doc.transact((tx) => tx.updateNode('danger', call('use', 'block', 'temp', { threshold: 39 })))
    doc.transact((tx) => tx.updateNode('danger', call('go', 'goto', 'temp', { threshold: 1 })))
    doc.transact((tx) => tx.removeNode('danger', 'go'))
    expect(fullReads()).toBe(0)
    expect(doc.snapshot().activities['danger']!.params?.map((p) => p.name)).toEqual(['site'])
  })

  it('renaming a parameter and renaming its page', () => {
    doc.transact((tx) =>
      tx.updateParam('temp', 'site', { name: 'location', type: 'choice', options: ['oral'] }),
    )
    doc.transact((tx) => tx.setActivityName('temp', 'measure'))
    doc.transact((tx) => tx.removeParam('temp', 'threshold'))
    expect(fullReads()).toBe(0)
    const p = doc.snapshot()
    expect(p.activities['danger']!.params?.map((r) => r.name)).toEqual(['location'])
    expect(Object.keys(p.codeSystems).length).toBeGreaterThan(0)
  })

  it('several mutations in one transaction give what separate transactions give', () => {
    type Tx = Parameters<Parameters<ProjectDocument['transact']>[0]>[0]
    // A first step that writes without reading: the second must not start from the snapshot.
    const removeFirst = [
      (tx: Tx) => tx.removeActivity('triage'),
      (tx: Tx) => tx.removeActivity('temp'),
      (tx: Tx) => tx.updateNode('danger', call('use', 'block', 'temp', { threshold: 40 })),
    ]
    const sep = ProjectDocument.fromProject(sample())
    for (const step of removeFirst) sep.transact(step)
    const one = ProjectDocument.fromProject(sample())
    one.transact((tx) => removeFirst.forEach((step) => step(tx)))
    expect(one.snapshot()).toEqual(sep.snapshot())

    const steps = [
      (tx: Parameters<Parameters<ProjectDocument['transact']>[0]>[0]) =>
        tx.updateNode('danger', call('use', 'block', 'temp')),
      (tx: Parameters<Parameters<ProjectDocument['transact']>[0]>[0]) =>
        tx.updateNode('danger', call('use', 'block', 'temp', { threshold: 39 })),
      (tx: Parameters<Parameters<ProjectDocument['transact']>[0]>[0]) =>
        tx.updateParam('temp', 'site', { name: 'where', type: 'choice', options: ['oral'] }),
      (tx: Parameters<Parameters<ProjectDocument['transact']>[0]>[0]) =>
        tx.setActivityName('temp', 'measure'),
    ]
    const apart = ProjectDocument.fromProject(sample())
    for (const step of steps) apart.transact(step)
    doc.transact((tx) => steps.forEach((step) => step(tx)))
    expect(doc.snapshot()).toEqual(apart.snapshot())
  })
})
