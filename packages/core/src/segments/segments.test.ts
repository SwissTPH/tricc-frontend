import { describe, expect, it } from 'vitest'
import { fileText } from '../format/serialize/files.js'
import { readProject, writeProject } from '../format/serialize/index.js'
import { decodeActivity, encodeActivity } from '../format/codec.js'
import { minimalActivity, sampleProject } from '../format/__fixtures__.js'
import type { Activity, Project, SegmentEntry } from '../model/types.js'
import { processOf } from '../model/activity-kind.js'
import { validateProject } from '../validate/project.js'
import {
  insertSegment,
  isProcessLabel,
  ordinaryActivityPlan,
  numberSegments,
  processLabels,
  processOrder,
  segmentUses,
  withoutProcessLabels,
} from './segments.js'
import { PROCESS_ORDER, pendingMessage } from './pending-lang.js'

const rules = (p: Project) => validateProject(p).map((i) => i.rule)

function startPage(id: string, labels?: string[]): Activity {
  const a: Activity = {
    id,
    title: { en: id },
    nodeOrder: ['s', 'g', 'e'],
    edgeOrder: ['e1', 'e2'],
    nodes: {
      s: { id: 's', type: 'start', ui: { x: 0, y: 0 } },
      g: { id: 'g', type: 'goto', link: 'hp-cough', ui: { x: 0, y: 100 } },
      e: { id: 'e', type: 'end', ui: { x: 0, y: 200 } },
    },
    edges: {
      e1: { id: 'e1', source: 's', target: 'g' },
      e2: { id: 'e2', source: 'g', target: 'e' },
    },
  }
  if (labels) a.labels = labels
  return a
}

/** The sample project with a `segments:` intervention over three activities. */
function withSegments(segments: SegmentEntry[]): Project {
  const p = sampleProject()
  p.activities['reg'] = { ...minimalActivity('reg'), labels: ['registration', 'child'] }
  p.activities['follow'] = { ...minimalActivity('follow'), labels: ['registration'] }
  p.interventions[0]!.activities = []
  p.interventions[0]!.segments = segments
  return p
}

describe('process numbers (vectors shared with tricc_oo PROCESS_ORDER)', () => {
  it('numbers the CPG processes in tens, in CPG order', () => {
    expect(PROCESS_ORDER).toMatchObject({
      triage: 10,
      'emergency-care': 20,
      registration: 30,
      'history-and-physical': 40,
      'local-urgent-care': 50,
      'acute-tertiary-care': 60,
      'diagnostic-testing': 70,
      'determine-diagnosis': 80,
      'provide-counseling': 90,
      'dispense-medications': 100,
      'monitor-and-follow-up-of-patient': 110,
      'alerts-reminders-education': 120,
      'discharge-referral-of-patient': 130,
      'charge-for-service': 140,
      'record-and-report': 150,
    })
  })

  it('gives a process that is not a CPG one the next free ten, in the order first met', () => {
    const assigned = new Map<string, number>()
    expect(processOrder('main', assigned)).toBe(160)
    expect(processOrder('other', assigned)).toBe(170)
    expect(processOrder('main', assigned)).toBe(160)
  })

  it('adds one per repeat of a process, in list order', () => {
    const entries: SegmentEntry[] = [
      { process: 'registration', activity: 'reg' },
      { process: 'triage', activity: 'triage-danger-signs' },
      { process: 'registration', activity: 'follow' },
      { process: 'history-and-physical', activity: 'hp-cough' },
      { process: 'registration', activity: 'danger' },
    ]
    expect(numberSegments(entries, {}).map((s) => s.number)).toEqual([30, 10, 31, 40, 32])
  })

  it('takes the process of an entry without one from its activity label', () => {
    const p = withSegments([{ activity: 'follow' }, { activity: 'reg' }])
    expect(
      numberSegments(p.interventions[0]!.segments!, p.activities).map((s) => s.number),
    ).toEqual([30, 31])
  })
})

describe('process labels', () => {
  it('is a CPG process name, exact match', () => {
    expect(isProcessLabel('registration')).toBe(true)
    expect(isProcessLabel('Registration')).toBe(false)
    expect(isProcessLabel('registraton')).toBe(false)
    expect(processLabels({ labels: ['child', 'triage', 'registration'] })).toEqual([
      'triage',
      'registration',
    ])
    expect(withoutProcessLabels(['child', 'triage', 'adult'])).toEqual(['child', 'adult'])
  })

  it('reads an old process as the first label and saves it as labels', () => {
    const activity = decodeActivity(
      { id: 'a', process: 'triage', labels: ['child'], nodes: [{ id: 's', type: 'start' }] },
      'en',
    )
    expect(activity.labels).toEqual(['triage', 'child'])
    const out = encodeActivity(activity, 'en', '1.0.0')
    expect(out['labels']).toEqual(['triage', 'child'])
    expect(out).not.toHaveProperty('process')
    expect(processOf(activity)).toBe('triage')
  })

  it('keeps an old process that is not a CPG name as the process of a drawn page', () => {
    const activity = decodeActivity(
      { id: 'a', process: 'main', nodes: [{ id: 's', type: 'start' }] },
      'en',
    )
    expect(activity.labels).toEqual(['main'])
    expect(processOf(activity)).toBe('main')
  })
})

describe('segments in tricc.yaml', () => {
  it('reads and writes segments, keys in order, with no activity list needed', () => {
    const p = withSegments([
      { process: 'registration', activity: 'reg', args: { site: 'axillary' } },
      { process: 'registration', activity: 'follow' },
      {
        process: 'history-and-physical',
        dispatch: 'when_stabilised',
        inputs: { stabilised: 'not "danger_sign"' },
      },
    ])
    const files = writeProject(p)
    const yaml = fileText(files['tricc.yaml'])!
    expect(yaml).toContain(
      [
        '    segments:',
        '      - process: registration',
        '        activity: reg',
        '        args:',
        '          site: axillary',
        '      - process: registration',
        '        activity: follow',
        '      - process: history-and-physical',
        '        dispatch: when_stabilised',
        '        inputs:',
        '          stabilised: not "danger_sign"',
      ].join('\n'),
    )
    expect(yaml).not.toContain('draft_interventions')
    const back = readProject(files).project
    expect(back.interventions[0]!.segments).toEqual(p.interventions[0]!.segments)
    expect(writeProject(back)['tricc.yaml']).toEqual(files['tricc.yaml'])
  })

  it('keeps a field outside the entry, and reports it', () => {
    const files = writeProject(withSegments([{ activity: 'reg' }]))
    const text = fileText(files['tricc.yaml'])!.replace(
      '      - activity: reg',
      '      - activity: reg\n        applicability: AgeInMonths() < 60',
    )
    const back = readProject({ ...files, 'tricc.yaml': text }).project
    expect(back.interventions[0]!.segments![0]!.unknown).toEqual({
      applicability: 'AgeInMonths() < 60',
    })
    expect(fileText(writeProject(back)['tricc.yaml'])).toContain(
      'applicability: AgeInMonths() < 60',
    )
    expect(rules(back)).toContain('E_SEGMENT_ENTRY')
  })

  it('loads and saves a project without segments unchanged', () => {
    const files = writeProject(sampleProject())
    const back = readProject(files)
    expect(back.project.interventions[0]).not.toHaveProperty('segments')
    expect(writeProject(back.project)).toEqual(files)
  })

  it('reads a start page as activity_start in a project with segments, unless an intervention lists it', () => {
    const p = withSegments([{ process: 'registration', activity: 'drawn' }])
    p.activities['drawn'] = startPage('drawn', ['registration'])
    p.activities['listed'] = startPage('listed', ['triage'])
    p.interventions.push({ id: 'old', activities: [{ ref: 'listed' }] })
    const back = readProject(writeProject(p)).project
    expect(back.activities['drawn']!.nodes['s']!.type).toBe('activity_start')
    expect(back.activities['listed']!.nodes['s']!.type).toBe('start')
  })

  it('leaves start pages alone in a project without segments', () => {
    const p = sampleProject()
    p.activities['drawn'] = startPage('drawn', ['registration'])
    const back = readProject(writeProject(p)).project
    expect(back.activities['drawn']!.nodes['s']!.type).toBe('start')
  })
})

describe('segment rules', () => {
  it('accepts well-formed entries', () => {
    const p = withSegments([{ process: 'registration', activity: 'reg' }, { activity: 'follow' }])
    expect(rules(p).filter((r) => r.startsWith('E_SEGMENT'))).toEqual([])
    expect(rules(p)).not.toContain('intervention.empty')
  })

  it('E_SEGMENT_ENTRY: both or neither of activity and dispatch', () => {
    expect(rules(withSegments([{ process: 'triage', activity: 'reg', dispatch: 't' }]))).toContain(
      'E_SEGMENT_ENTRY',
    )
    expect(rules(withSegments([{ process: 'triage' }]))).toContain('E_SEGMENT_ENTRY')
  })

  it('E_SEGMENT_PROCESS: no process and not exactly one process label', () => {
    const p = withSegments([{ activity: 'hp-cough' }])
    expect(rules(p)).toContain('E_SEGMENT_PROCESS')
    p.activities['hp-cough']!.labels = ['triage', 'registration']
    expect(rules(p)).toContain('E_SEGMENT_PROCESS')
    p.activities['hp-cough']!.labels = ['triage', 'child']
    expect(rules(p)).not.toContain('E_SEGMENT_PROCESS')
  })

  it('E_SEGMENT_PROCESS: a dispatch entry names its process', () => {
    expect(rules(withSegments([{ dispatch: 't' }]))).toContain('E_SEGMENT_PROCESS')
  })

  it('E_SEGMENT_PROCESS: a drawn start page with no process label', () => {
    const p = sampleProject()
    p.activities['drawn'] = startPage('drawn')
    p.interventions[0]!.activities.push({ ref: 'drawn' })
    expect(rules(p)).toContain('E_SEGMENT_PROCESS')
  })

  it('E_SEGMENT_PROCESS_FULL: more than nine entries of one process', () => {
    const nine = Array.from({ length: 9 }, () => ({ process: 'triage', activity: 'reg' }))
    expect(rules(withSegments(nine))).not.toContain('E_SEGMENT_PROCESS_FULL')
    expect(rules(withSegments([...nine, { process: 'triage', activity: 'reg' }]))).toContain(
      'E_SEGMENT_PROCESS_FULL',
    )
  })

  it('E_SEGMENT_MIXED: segments and a listed start page', () => {
    const p = withSegments([{ process: 'registration', activity: 'reg' }])
    p.activities['drawn'] = startPage('drawn', ['triage'])
    p.interventions[0]!.activities = [{ ref: 'drawn' }]
    const issue = validateProject(p).find((i) => i.rule === 'E_SEGMENT_MIXED')
    expect(issue?.message).toBe(
      pendingMessage('E_SEGMENT_MIXED', { intervention: 'sick-child', activity: 'drawn' }),
    )
  })

  it('reports a segment naming no activity of the project', () => {
    expect(rules(withSegments([{ process: 'triage', activity: 'nope' }]))).toContain(
      'intervention.dangling-activity',
    )
  })

  it('does not report a segment activity as unassigned', () => {
    const p = withSegments([{ process: 'registration', activity: 'reg' }])
    const unassigned = validateProject(p)
      .filter((i) => i.rule === 'activity.unassigned')
      .map((i) => i.location.activityId)
    expect(unassigned).not.toContain('reg')
    expect(unassigned).toContain('follow')
  })
})

describe('segment helpers', () => {
  it('inserts a row after the last row of the same or an earlier process', () => {
    const entries: SegmentEntry[] = [
      { process: 'triage', activity: 'a' },
      { process: 'registration', activity: 'b' },
      { process: 'history-and-physical', activity: 'c' },
    ]
    expect(insertSegment(entries, { process: 'registration', activity: 'd' }, {})).toEqual([
      entries[0],
      entries[1],
      { process: 'registration', activity: 'd' },
      entries[2],
    ])
    expect(insertSegment(entries, { activity: 'x' }, {})).toEqual([...entries, { activity: 'x' }])
  })

  it('lists where an activity runs as a segment', () => {
    const p = withSegments([
      { process: 'registration', activity: 'reg' },
      { process: 'registration', dispatch: 'variant' },
    ])
    expect(segmentUses(p, 'reg', (t) => (t === 'variant' ? ['reg', null] : []))).toEqual([
      { interventionId: 'sick-child', process: 'registration', number: 30, via: 'activity' },
      {
        interventionId: 'sick-child',
        process: 'registration',
        number: 31,
        via: 'dispatch',
        table: 'variant',
      },
    ])
  })

  it('makes a drawn segment page ordinary when its process labels are cleared', () => {
    const p = sampleProject()
    p.activities['drawn'] = startPage('drawn', ['registration', 'child'])
    p.interventions[0]!.activities.push({ ref: 'drawn' })
    expect(ordinaryActivityPlan(p, 'drawn', ['registration', 'child', 'adult'])).toBeUndefined()
    const plan = ordinaryActivityPlan(p, 'drawn', ['child'])!
    expect(plan.root).toEqual({ id: 's', type: 'activity_start', ui: { x: 0, y: 0 } })
    expect(plan.interventions).toHaveLength(1)
    expect(plan.interventions[0]!.activities.map((r) => r.ref)).toEqual([
      'triage-danger-signs',
      'hp-cough',
    ])
    expect(plan.interventions[0]!.segments).toEqual([
      { process: 'registration', activity: 'drawn' },
    ])
    expect(ordinaryActivityPlan(p, 'hp-cough', [])).toBeUndefined()
  })
})
