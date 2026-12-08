import { describe, expect, it } from 'vitest'
import { createActivity, createProject } from '../format/serialize/index.js'
import type { Project } from '../model/types.js'
import { searchProject } from './project-search.js'

/** A question `age_in_days` and two interventions whose applicability reads it. */
function project(): Project {
  const p = createProject({ id: 'p', title: 'P' })
  const lang = p.languages.default
  const a = createActivity({ id: 'triage', title: 'Triage' })
  a.nodes['q'] = { id: 'q', type: 'integer', name: 'age_in_days' }
  a.nodeOrder.push('q')
  p.activities = { triage: a }
  p.interventions = [
    {
      id: 'iv-young',
      title: { [lang]: 'Young infant' },
      labels: ['imci'],
      applicability: { expression: '"age_in_days" < 60' },
      activities: [{ ref: 'triage' }],
    },
    {
      id: 'iv-child',
      title: { [lang]: 'Sick child' },
      applicability: {
        intent: { [lang]: 'Children over two months' },
        expression: '"age_in_days" >= 60',
      },
      activities: [{ ref: 'triage' }],
    },
  ]
  return p
}

const hits = (p: Project, q: string, limit?: number) =>
  searchProject(p, q, limit === undefined ? {} : { limit }).interventions.map((h) => [
    h.interventionId,
    h.field,
  ])

describe('project search lists interventions', () => {
  it('finds an intervention by its title', () => {
    expect(hits(project(), 'young')).toEqual([['iv-young', undefined]])
  })

  it('finds an intervention by its label', () => {
    expect(hits(project(), 'IMCI')).toEqual([['iv-young', undefined]])
  })

  it('finds interventions through their applicability CQL, and still lists the node', () => {
    const result = searchProject(project(), 'age_in_days')
    expect(result.interventions).toEqual([
      {
        interventionId: 'iv-young',
        title: 'Young infant',
        text: '"age_in_days" < 60',
        field: 'applicability',
      },
      {
        interventionId: 'iv-child',
        title: 'Sick child',
        text: '"age_in_days" >= 60',
        field: 'applicability',
      },
    ])
    expect(result.nodes.map((n) => n.nodeId)).toEqual(['q'])
  })

  it('finds an intervention through its applicability intent', () => {
    const result = searchProject(project(), 'two months')
    expect(result.interventions.map((h) => [h.interventionId, h.field, h.text])).toEqual([
      ['iv-child', 'applicability', 'Children over two months'],
    ])
  })

  it('lists hits by title before hits through the condition, and caps the group', () => {
    const p = project()
    p.interventions[1]!.name = 'age_in_days_child'
    expect(hits(p, 'age_in_days')).toEqual([
      ['iv-child', undefined],
      ['iv-young', 'applicability'],
    ])
    expect(hits(p, 'age_in_days', 1)).toEqual([['iv-child', undefined]])
  })

  it('lists an intervention without a title by its id', () => {
    const p = project()
    delete p.interventions[0]!.title
    expect(searchProject(p, 'iv-young').interventions[0]?.title).toBe('iv-young')
  })

  it('returns no interventions for an empty query', () => {
    expect(searchProject(project(), '').interventions).toEqual([])
  })
})
