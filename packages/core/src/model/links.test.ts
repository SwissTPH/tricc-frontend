import { describe, expect, it } from 'vitest'
import { linkInNames, linkOutTarget, migrateLinkReferences } from './links.js'
import type { Activity, Project } from './types.js'
import { createTaskPairs, createTaskSources } from './create-task.js'
import { sampleProject } from '../format/__fixtures__.js'
import { createBlock } from '../format/serialize/index.js'

function activity(nodes: Activity['nodes']): Activity {
  return { id: 'a', nodes, nodeOrder: Object.keys(nodes), edges: {}, edgeOrder: [] } as Activity
}

describe('links', () => {
  it('a link-out jumps to its reference, never its own name', () => {
    expect(linkOutTarget({ id: 'a', type: 'link_out', name: 'lk_', reference: 'x' })).toBe('x')
    expect(linkOutTarget({ id: 'a', type: 'link_out', name: 'jump' })).toBeUndefined()
    expect(linkOutTarget({ id: 'a', type: 'link_out', reference: '  ' })).toBeUndefined()
    expect(linkOutTarget({ id: 'a', type: 'link_in', name: 'x', reference: 'y' })).toBeUndefined()
  })

  it('lists the link-in names of the activity, sorted and once', () => {
    const a = activity({
      b: { id: 'b', type: 'link_in', name: 'beta' },
      a: { id: 'a', type: 'link_in', name: 'alpha' },
      c: { id: 'c', type: 'link_in', name: 'alpha' },
      d: { id: 'd', type: 'note', name: 'gamma' },
    })
    expect(linkInNames(a)).toEqual(['alpha', 'beta'])
  })

  it('migrates a link-out named like a link-in of its activity, and only that', () => {
    const a = activity({
      li: { id: 'li', type: 'link_in', name: 'jump' },
      lo: { id: 'lo', type: 'link_out', name: 'jump' },
      kept: { id: 'kept', type: 'link_out', name: 'jump', reference: 'other' },
      none: { id: 'none', type: 'link_out', name: 'nowhere' },
    })
    expect(migrateLinkReferences(a)).toEqual(['lo'])
    expect(a.nodes['lo']?.reference).toBe('jump')
    expect(a.nodes['kept']?.reference).toBe('other')
    expect(a.nodes['none']?.reference).toBeUndefined()
    expect(migrateLinkReferences(a)).toEqual([])
  })
})

describe('create task sources', () => {
  it('lists the Create task nodes aimed at an intervention, in activity order', () => {
    const project = {
      activities: {
        b: activity({ t: { id: 't', type: 'create_task', intervention: 'x' } }),
        a: activity({
          t1: { id: 't1', type: 'create_task', intervention: 'x' },
          t2: { id: 't2', type: 'create_task', intervention: 'y' },
        }),
      },
    } as unknown as Project
    expect(createTaskSources(project, 'x')).toEqual([
      { activityId: 'a', nodeId: 't1' },
      { activityId: 'b', nodeId: 't' },
    ])
  })

  it('follows a block parameter target to the pair each call path builds', () => {
    const p = sampleProject()
    const block = createBlock({ id: 'order', title: 'Order test' })
    block.params = [{ name: 'after_test', type: 'string' } as never]
    block.nodes['go'] = {
      id: 'go',
      type: 'create_task',
      intervention: '{{after_test}}',
      relevance: { expression: "'{{after_test}}' != 'skip'" },
    }
    block.nodeOrder.push('go')
    p.activities['order'] = block
    const host = p.activities['triage-danger-signs']!
    host.nodes['use'] = { id: 'use', type: 'block', link: 'order' }
    host.nodeOrder.push('use')
    p.interventions = [
      { id: 'a', activities: [{ ref: 'triage-danger-signs' }], args: { after_test: 'after-a' } },
      { id: 'b', activities: [{ ref: 'triage-danger-signs' }], args: { after_test: 'skip' } },
      { id: 'after-a', activities: [] },
    ]
    // b's path: the relevance compares two literals to false, so it does not reach the node.
    expect(createTaskPairs(p, 'order', block.nodes['go']!)).toEqual([
      { source: 'a', target: 'after-a' },
    ])
    expect(createTaskSources(p, 'after-a')).toEqual([{ activityId: 'order', nodeId: 'go' }])
    expect(createTaskSources(p, 'skip')).toEqual([])
  })
})
