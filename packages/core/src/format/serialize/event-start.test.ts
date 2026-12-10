import { describe, expect, it } from 'vitest'
import { readProject, writeProject, createBlock } from './index.js'
import { fromYaml } from './yaml.js'
import { sampleProject } from '../__fixtures__.js'
import type { ProjectFiles } from './files.js'

// fix/20261207-follow-up-start-lost.md: `start: on: event` survives open → save.

const ACTIVITY = [
  'id: weight',
  'title: Weight',
  'nodes:',
  '  - id: start',
  '    type: activity_start',
].join('\n')

const EVENT_START = [
  '    start:',
  '      "on": event',
  '      intervention: child',
  '      condition: \'"test_ordered" is true\'',
  '      due: 0 d',
  '      window:',
  '        before: 1 d',
  '        after: 0 d',
].join('\n')

function folder(start = EVENT_START): ProjectFiles {
  return {
    'tricc.yaml': [
      'title: Event starts',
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

describe('event start (tricc.yaml)', () => {
  it('reads on: event into the model, not into the description', () => {
    const iv = readProject(folder()).project.interventions[1]!
    expect(iv.description).toBeUndefined()
    expect(iv.onDemand).toBe(false)
    expect(iv.eventStarts).toEqual([
      {
        intervention: 'child',
        condition: '"test_ordered" is true',
        due: '0 d',
        window: { before: '1 d', after: '0 d' },
      },
    ])
    // The event start condition is not the on-demand applicability.
    expect(iv.applicability?.expression).toBeUndefined()
    expect(iv.applicability?.intent).toEqual({ en: 'A test was ordered in the first form' })
  })

  it('writes the event start back unchanged, byte for byte', () => {
    const files = writeProject(readProject(folder()).project)
    expect(files['tricc.yaml']).toContain(EVENT_START)
    expect(startOf(files, 'child')).toEqual({ on: 'demand' })
    // Idempotent: a second open → save gives the same bytes.
    expect(writeProject(readProject(files).project)).toEqual(files)
  })

  it('keeps a list of starts (on demand and event) with the demand condition', () => {
    const start = [
      '    start:',
      '      - "on": demand',
      '        condition: AgeInMonths() >= 2',
      '      - "on": event',
      '        intervention: child',
      '        due: 3 d',
    ].join('\n')
    const { project } = readProject(folder(start))
    const iv = project.interventions[1]!
    expect(iv.onDemand).toBeUndefined()
    expect(iv.applicability?.expression).toBe('AgeInMonths() >= 2')
    expect(iv.eventStarts).toEqual([{ intervention: 'child', due: '3 d' }])
    const files = writeProject(project)
    expect(files['tricc.yaml']).toContain(start)
  })

  it('reads an integer due (seconds) as a UCUM duration', () => {
    const start = [
      '    start:',
      '      "on": event',
      '      intervention: child',
      '      due: 86400',
    ].join('\n')
    expect(readProject(folder(start)).project.interventions[1]!.eventStarts).toEqual([
      { intervention: 'child', due: '86400 s' },
    ])
  })

  it('keeps event starts on a draft intervention', () => {
    const project = sampleProject()
    project.interventions.push({
      id: 'later',
      activities: [],
      onDemand: false,
      eventStarts: [{ intervention: 'sick-child', due: '2 d' }],
    })
    const back = readProject(writeProject(project)).project.interventions.find(
      (iv) => iv.id === 'later',
    )
    expect(back?.onDemand).toBe(false)
    expect(back?.eventStarts).toEqual([{ intervention: 'sick-child', due: '2 d' }])
  })
})

describe('on: follow_up, the earlier name of on: event', () => {
  it('is read as an event start, with a warning, and the next save writes on: event', () => {
    const old = EVENT_START.replace('"on": event', '"on": follow_up')
    const read = readProject(folder(old))
    expect(read.project.interventions[1]!.eventStarts).toEqual([
      {
        intervention: 'child',
        condition: '"test_ordered" is true',
        due: '0 d',
        window: { before: '1 d', after: '0 d' },
      },
    ])
    expect(read.migratedFrom).toBe('event-start')
    expect(read.warnings).toEqual([
      expect.stringMatching(/^start\.deprecated-follow-up: intervention "child_after_test"/),
    ])
    const files = writeProject(read.project)
    expect(files['tricc.yaml']).toContain(EVENT_START)
    expect(files['tricc.yaml']).not.toContain('follow_up')
    // Saved once: no more migration.
    const again = readProject(files)
    expect(again.migratedFrom).toBeUndefined()
    expect(again.warnings).toBeUndefined()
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
