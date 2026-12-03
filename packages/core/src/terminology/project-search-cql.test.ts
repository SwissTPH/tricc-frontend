import { describe, expect, it } from 'vitest'
import { createActivity, createProject } from '../format/serialize/index.js'
import type { Project, TriccNode } from '../model/types.js'
import { searchProject } from './project-search.js'

/** A question, a node that uses it in its relevance, and a decision whose link uses it (#39). */
function project(): Project {
  const p = createProject({ id: 'p', title: 'P' })
  const a = createActivity({ id: 'triage', title: 'Triage' })
  const nodes: TriccNode[] = [
    { id: 'q', type: 'integer', name: 'age_in_days' },
    { id: 'old', type: 'note', name: 'older', relevance: { expression: '"age_in_days" >= 60' } },
    { id: 'rh', type: 'rhombus', name: 'young_check' } as TriccNode,
    { id: 'young', type: 'note', name: 'young' },
  ]
  for (const n of nodes) {
    a.nodes[n.id] = n
    a.nodeOrder.push(n.id)
  }
  a.edges['e1'] = { id: 'e1', source: 'rh', target: 'young', value: '"age_in_days" < 60' }
  a.edgeOrder.push('e1')
  p.activities = { triage: a }
  return p
}

describe('project search looks inside CQL (#39)', () => {
  it('lists the node whose relevance uses the variable', () => {
    const ids = searchProject(project(), 'age_in_days').nodes.map((n) => n.nodeId)
    expect(ids).toContain('q')
    expect(ids).toContain('old')
  })

  it('lists the decision link whose condition uses the variable', () => {
    const result = searchProject(project(), 'age_in_days') as ReturnType<typeof searchProject> & {
      links?: { activityId: string; edgeId: string }[]
    }
    expect(result.links?.map((l) => [l.activityId, l.edgeId])).toEqual([['triage', 'e1']])
  })
})

describe('CQL hits come after the others (#39)', () => {
  it('keeps label and name hits first, then CQL hits with their field', () => {
    const nodes = searchProject(project(), 'age_in_days').nodes
    expect(nodes.map((n) => [n.nodeId, n.field])).toEqual([
      ['q', undefined],
      ['old', 'relevance'],
    ])
    expect(nodes[1]!.text).toBe('"age_in_days" >= 60')
  })

  it('lists an activity whose applicability uses the variable', () => {
    const p = project()
    p.activities['triage']!.applicability = { expression: '"age_in_days" < 7' }
    expect(searchProject(p, 'age_in_days').activities.map((a) => a.activityId)).toEqual(['triage'])
  })
})
