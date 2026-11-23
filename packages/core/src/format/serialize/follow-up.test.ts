import { describe, expect, it } from 'vitest'
import { readProject, writeProject, createBlock } from './index.js'
import { fromYaml } from './yaml.js'
import { sampleProject } from '../__fixtures__.js'
import type { ProjectFiles } from './index.js'

// fix/20261123-follow-up-start-lost.md: `start: on: follow_up` survives open → save.

const ACTIVITY = [
  'id: weight',
  'title: Weight',
  'nodes:',
  '  - id: start',
  '    type: activity_start',
].join('\n')

const FOLLOW_UP_START = [
  '    start:',
  '      "on": follow_up',
  '      intervention: child',
  '      condition: \'"test_ordered" is true\'',
  '      due: 0 d',
  '      window:',
  '        before: 1 d',
  '        after: 0 d',
].join('\n')

function folder(start = FOLLOW_UP_START): ProjectFiles {
  return {
    'tricc.yaml': [
      'title: Follow-ups',
      'input_strategy: YamlStrategy',
      'interventions:',
      '  - id: child',
      '    title: Child',
      '    activity:',
      '      - activities/weight.activity.yaml',
      '    start:',
      '      "on": demand',
      '  - id: child_after_test',
      '    title: Child after tests',
      '    intent: A test was ordered in the first form',
      '    activity:',
      '      - activities/weight.activity.yaml',
      start,
    ].join('\n'),
    'activities/weight.activity.yaml': ACTIVITY,
  }
}

function startOf(files: ProjectFiles, id: string): unknown {
  const doc = fromYaml(files['tricc.yaml'] as string) as {
    interventions: Record<string, unknown>[]
  }
  return doc.interventions.find((iv) => iv['id'] === id)?.['start']
}

describe('follow-up start (tricc.yaml)', () => {
  it('reads on: follow_up into the model, not into the description', () => {
    const iv = readProject(folder()).project.interventions[1]!
    expect(iv.description).toBeUndefined()
    expect(iv.onDemand).toBe(false)
    expect(iv.followUps).toEqual([
      {
        intervention: 'child',
        condition: '"test_ordered" is true',
        due: '0 d',
        window: { before: '1 d', after: '0 d' },
      },
    ])
    // The follow-up condition is not the on-demand applicability.
    expect(iv.applicability?.expression).toBeUndefined()
    expect(iv.applicability?.intent).toEqual({ en: 'A test was ordered in the first form' })
  })

  it('writes the follow-up start back unchanged, byte for byte', () => {
    const files = writeProject(readProject(folder()).project)
    expect(files['tricc.yaml']).toContain(FOLLOW_UP_START)
    expect(startOf(files, 'child')).toEqual({ on: 'demand' })
    // Idempotent: a second open → save gives the same bytes.
    expect(writeProject(readProject(files).project)).toEqual(files)
  })

  it('keeps a list of starts (on demand and follow-up) with the demand condition', () => {
    const start = [
      '    start:',
      '      - "on": demand',
      '        condition: AgeInMonths() >= 2',
      '      - "on": follow_up',
      '        intervention: child',
      '        due: 3 d',
    ].join('\n')
    const { project } = readProject(folder(start))
    const iv = project.interventions[1]!
    expect(iv.onDemand).toBeUndefined()
    expect(iv.applicability?.expression).toBe('AgeInMonths() >= 2')
    expect(iv.followUps).toEqual([{ intervention: 'child', due: '3 d' }])
    const files = writeProject(project)
    expect(files['tricc.yaml']).toContain(start)
  })

  it('reads an integer due (seconds) as a UCUM duration', () => {
    const start = [
      '    start:',
      '      "on": follow_up',
      '      intervention: child',
      '      due: 86400',
    ].join('\n')
    expect(readProject(folder(start)).project.interventions[1]!.followUps).toEqual([
      { intervention: 'child', due: '86400 s' },
    ])
  })

  it('keeps follow-up starts on a draft intervention', () => {
    const project = sampleProject()
    project.interventions.push({
      id: 'later',
      activities: [],
      onDemand: false,
      followUps: [{ intervention: 'sick-child', due: '2 d' }],
    })
    const back = readProject(writeProject(project)).project.interventions.find(
      (iv) => iv.id === 'later',
    )
    expect(back?.onDemand).toBe(false)
    expect(back?.followUps).toEqual([{ intervention: 'sick-child', due: '2 d' }])
  })
})

describe('blocks on an intervention', () => {
  it('never lists a block under a non-existent activities/<id>.activity.yaml path', () => {
    const project = sampleProject()
    const block = createBlock({ id: 'order-test', title: 'Order test' })
    project.activities[block.id] = block
    project.interventions[0]!.activities.push({ ref: block.id })
    const files = writeProject(project)
    const yaml = files['tricc.yaml'] as string
    expect(yaml).not.toContain('activities/order-test.activity.yaml')
    expect(files['activities/order-test.activity.yaml']).toBeUndefined()
    // The folder opens again.
    expect(() => readProject(files)).not.toThrow()
  })
})
