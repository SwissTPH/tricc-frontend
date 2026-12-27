import { describe, expect, it } from 'vitest'
import { fileText } from '../format/serialize/files.js'
import { readProject, writeProject } from '../format/serialize/index.js'
import { decodeActivity, encodeActivity } from '../format/codec.js'
import { minimalActivity, sampleProject } from '../format/__fixtures__.js'
import type { Activity, Project, SegmentEntry } from '../model/types.js'
import { processOf } from '../model/activity-kind.js'
import { validateProject } from '../validate/project.js'
import { incompleteSegmentIssue } from '../validate/segments.js'
import {
  customProcessNumbers,
  insertSegment,
  activityProcesses,
  isProcessLabel,
  legacyProcess,
  mixedDrawnPages,
  ordinaryActivityPlan,
  numberSegments,
  processChoices,
  processLabels,
  segmentUses,
  withSegmentsOn,
  withoutProcessLabels,
} from './segments.js'
import { PROCESS_ORDER } from './pending-lang.js'
import { segmentInputText } from './dispatch.js'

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

describe('process numbers (contract C2)', () => {
  it('numbers the CPG processes in hundreds, in CPG order', () => {
    expect(PROCESS_ORDER).toMatchObject({
      triage: 100,
      'emergency-care': 200,
      registration: 300,
      'history-and-physical': 400,
      'local-urgent-care': 500,
      'acute-tertiary-care': 600,
      'diagnostic-testing': 700,
      'determine-diagnosis': 800,
      'provide-counseling': 900,
      'dispense-medications': 1000,
      'monitor-and-follow-up-of-patient': 1100,
      'alerts-reminders-education': 1200,
      'discharge-referral-of-patient': 1300,
      'charge-for-service': 1400,
      'record-and-report': 1500,
    })
  })

  it('numbers custom processes after a CPG process, or from 0 without after', () => {
    const { numbers, problems } = customProcessNumbers([
      { id: 'pre-check' },
      { id: 'follow-up-visit', after: 'registration' },
      { id: 'recall', after: 'registration' },
      { id: 'pre-check-2' },
    ])
    expect(problems).toEqual([])
    expect(numbers).toEqual({
      'pre-check': 0,
      'follow-up-visit': 310,
      recall: 320,
      'pre-check-2': 10,
    })
    expect(processChoices([{ id: 'follow-up-visit', after: 'registration' }]).slice(2, 5)).toEqual([
      'registration',
      'follow-up-visit',
      'history-and-physical',
    ])
  })

  it('refuses main, a CPG name, a duplicate and an after that is no CPG process', () => {
    const { numbers, problems } = customProcessNumbers([
      { id: 'main' },
      { id: 'triage' },
      { id: 'x', after: 'follow-up' },
      { id: 'y' },
      { id: 'y' },
      { id: '' },
    ])
    expect(numbers).toEqual({ y: 0 })
    expect(problems.map((p) => p.index)).toEqual([0, 1, 2, 4, 5])
  })

  it('adds one per repeat of a process, in list order', () => {
    const entries: SegmentEntry[] = [
      { process: 'registration', activity: 'reg' },
      { process: 'triage', activity: 'triage-danger-signs' },
      { process: 'registration', activity: 'follow' },
      { process: 'history-and-physical', activity: 'hp-cough' },
      { process: 'registration', activity: 'danger' },
    ]
    expect(numberSegments(entries, { activities: {} }).map((s) => s.number)).toEqual([
      300, 100, 301, 400, 302,
    ])
  })

  it('takes the process of an entry without one from its activity label', () => {
    const p = withSegments([{ activity: 'follow' }, { activity: 'reg' }])
    expect(numberSegments(p.interventions[0]!.segments!, p).map((s) => s.number)).toEqual([
      300, 301,
    ])
  })

  it('numbers an entry of a custom process, and refuses main and an unknown process', () => {
    const p = withSegments([
      { process: 'follow-up-visit', activity: 'reg' },
      { process: 'main', activity: 'reg' },
      { process: 'nope', activity: 'reg' },
    ])
    p.processes = [{ id: 'follow-up-visit', after: 'registration' }]
    const numbered = numberSegments(p.interventions[0]!.segments!, p)
    expect(numbered.map((s) => s.number)).toEqual([310, undefined, undefined])
    expect(numbered[1]!.problem).toContain('main is the root of the process chain')
    expect(numbered[2]!.problem).toContain("'nope' is neither a CPG process")
    expect(rules(p).filter((r) => r === 'E_SEGMENT_PROCESS')).toHaveLength(2)
  })

  it('takes the process of a dispatch without one from its targets (C6)', () => {
    const p = withSegments([{ dispatch: 'variant' }])
    p.decisionTables = {
      variant: {
        id: 'variant',
        hitPolicy: 'first',
        inputs: [],
        outputs: [{ name: 'target', type: 'activity' }],
        rules: [['reg'], ['follow'], ['null']],
      },
    }
    expect(numberSegments(p.interventions[0]!.segments!, p)[0]).toMatchObject({
      process: 'registration',
      number: 300,
    })
    expect(rules(p)).not.toContain('E_SEGMENT_PROCESS')
    p.activities['follow']!.labels = ['triage']
    const numbered = numberSegments(p.interventions[0]!.segments!, p)[0]!
    expect(numbered.problem).toBe(
      'the entry gives no process, and its targets share the process labels registration, triage',
    )
    expect(rules(p)).toContain('E_SEGMENT_PROCESS')
  })
})

describe('process labels', () => {
  it('reads the process: of a page not rooted by start as a process label (tricc_oo activity_labels)', () => {
    const old = decodeActivity(
      {
        id: 'reg-old',
        process: 'registration',
        labels: ['child', 'triage'],
        nodes: [{ id: 's', type: 'activity_start' }],
      },
      'en',
    )
    expect(old.process).toBe('registration')
    expect(processLabels(old)).toEqual(['triage', 'registration'])
    expect(legacyProcess(old)).toBe('registration')
    // A segment row without a process takes it when it is the one process label.
    old.labels = ['child']
    expect(activityProcesses(old)).toEqual(['registration'])
    // main and unknown names are no process; a start page's process is its page process.
    expect(processLabels({ ...old, process: 'main' })).toEqual([])
    expect(processLabels({ ...old, process: 'nope' })).toEqual([])
    const drawn = startPage('drawn', [])
    drawn.process = 'triage'
    expect(processLabels(drawn)).toEqual([])
    expect(activityProcesses(drawn)).toEqual(['triage'])
  })

  it('is a CPG or custom process name, exact match, never main', () => {
    expect(isProcessLabel('registration')).toBe(true)
    expect(isProcessLabel('Registration')).toBe(false)
    expect(isProcessLabel('registraton')).toBe(false)
    expect(isProcessLabel('main', [{ id: 'main' }])).toBe(false)
    expect(isProcessLabel('follow-up-visit')).toBe(false)
    expect(isProcessLabel('follow-up-visit', [{ id: 'follow-up-visit' }])).toBe(true)
    expect(processLabels({ labels: ['child', 'triage', 'registration'] })).toEqual([
      'triage',
      'registration',
    ])
    expect(withoutProcessLabels(['child', 'triage', 'adult'])).toEqual(['child', 'adult'])
  })

  it('keeps the process of a start page as written, not as a label (C3)', () => {
    for (const process of ['triage', 'main', 'follow-up-visit']) {
      const activity = decodeActivity(
        { id: 'a', process, labels: ['child'], nodes: [{ id: 's', type: 'start' }] },
        'en',
      )
      expect(activity.process).toBe(process)
      expect(activity.labels).toEqual(['child'])
      const out = encodeActivity(activity, 'en', '1.0.0')
      expect(out['process']).toBe(process)
      expect(out['labels']).toEqual(['child'])
      expect(processOf(activity)).toBe(process)
    }
  })

  it('round-trips a legacy project with process: (a CPG name and a custom name) byte for byte', () => {
    const p = sampleProject()
    p.activities['reg-page'] = { ...startPage('reg-page'), process: 'registration' }
    p.activities['visit-page'] = { ...startPage('visit-page'), process: 'follow-up-visit' }
    p.interventions[0]!.activities.push({ ref: 'reg-page' }, { ref: 'visit-page' })
    const files = writeProject(p)
    const reg = fileText(files['activities/reg-page.activity.yaml'])!
    const visit = fileText(files['activities/visit-page.activity.yaml'])!
    expect(reg).toContain('process: registration\n')
    expect(visit).toContain('process: follow-up-visit\n')
    expect(reg).not.toContain('labels')
    expect(visit).not.toContain('labels')
    const back = readProject(files).project
    expect(back.activities['reg-page']!.process).toBe('registration')
    expect(back.activities['visit-page']!.process).toBe('follow-up-visit')
    expect(back.activities['visit-page']!.nodes['s']!.type).toBe('start')
    expect(writeProject(back)).toEqual(files)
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

  it('keeps a start page as written in a project with segments (C3)', () => {
    const p = withSegments([{ activity: 'drawn' }])
    p.activities['drawn'] = { ...startPage('drawn'), process: 'registration' }
    const files = writeProject(p)
    const back = readProject(files).project
    expect(back.activities['drawn']!.nodes['s']!.type).toBe('start')
    expect(back.activities['drawn']!.process).toBe('registration')
    // The entry takes the page's process (tricc_oo page_process).
    expect(numberSegments(back.interventions[0]!.segments!, back)[0]!.number).toBe(300)
    expect(writeProject(back)).toEqual(files)
  })

  it('reads, writes and checks tricc.yaml processes (C2)', () => {
    const p = withSegments([{ process: 'follow-up-visit', activity: 'reg' }])
    p.processes = [{ id: 'follow-up-visit', after: 'registration' }, { id: 'pre-check' }]
    const files = writeProject(p)
    const yaml = fileText(files['tricc.yaml'])!
    expect(yaml).toContain(
      [
        'processes:',
        '  - id: follow-up-visit',
        '    after: registration',
        '  - id: pre-check',
      ].join('\n'),
    )
    const back = readProject(files).project
    expect(back.processes).toEqual(p.processes)
    expect(writeProject(back)).toEqual(files)
    expect(rules(back)).not.toContain('E_SEGMENT_PROCESS')
    back.processes = [{ id: 'x', after: 'follow-up' }]
    const issue = validateProject(back).find(
      (i) => i.rule === 'E_SEGMENT_PROCESS' && i.location.field === 'processes',
    )
    expect(issue?.message).toContain(
      "tricc.yaml processes 'x': after 'follow-up' is not a CPG process",
    )
  })

  it('round-trips an explicit null binding (C7)', () => {
    const p = withSegments([
      { process: 'triage', dispatch: 't', inputs: { danger: null, b: 'true' } },
    ])
    const files = writeProject(p)
    expect(fileText(files['tricc.yaml'])).toContain('          danger: null\n')
    const back = readProject(files).project
    expect(back.interventions[0]!.segments![0]!.inputs).toEqual({ danger: null, b: 'true' })
  })

  it('keeps the YAML type of a binding on round trip: a boolean or number is not made a text', () => {
    const p = withSegments([
      {
        process: 'triage',
        dispatch: 't',
        inputs: { flag: true, count: 2, s: 'true', x: 'OutputStrategy()' },
      },
    ])
    const files = writeProject(p)
    const text = fileText(files['tricc.yaml'])
    expect(text).toContain('          flag: true\n')
    expect(text).toContain('          count: 2\n')
    expect(text).not.toContain("flag: 'true'")
    expect(text).not.toContain('flag: "true"')
    const back = readProject(files).project
    expect(back.interventions[0]!.segments![0]!.inputs).toEqual({
      flag: true,
      count: 2,
      s: 'true',
      x: 'OutputStrategy()',
    })
    expect(writeProject(back)).toEqual(files)
    // It binds its CQL literal.
    expect(segmentInputText(true)).toBe('true')
    expect(segmentInputText(2)).toBe('2')
    expect(segmentInputText(null)).toBe('null')
  })

  it('never writes segments: [] (C5)', () => {
    const p = withSegments([])
    p.interventions[0]!.activities = [{ ref: 'hp-cough' }]
    expect(fileText(writeProject(p)['tricc.yaml'])).not.toContain('segments')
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

  it('E_SEGMENT_ENTRY: the issue of a row that runs nothing, as its table row shows it', () => {
    const p = withSegments([{ process: 'triage', activity: 'reg' }, { process: 'registration' }])
    const iv = p.interventions[0]!
    expect(incompleteSegmentIssue(iv.id, iv.segments![0]!, 0)).toBeUndefined()
    expect(incompleteSegmentIssue(iv.id, { dispatch: 't' }, 0)).toBeUndefined()
    const found = incompleteSegmentIssue(iv.id, iv.segments![1]!, 1)
    expect(found).toMatchObject({
      rule: 'E_SEGMENT_ENTRY',
      severity: 'error',
      location: { interventionId: iv.id, field: 'segments', row: 1 },
    })
    expect(found!.message).toContain(`intervention '${iv.id}' segment 2`)
    expect(found!.message).toContain('it names no activity and no dispatch')
    // The validation list has the same issue, once.
    const listed = validateProject(p).filter((i) => i.rule === 'E_SEGMENT_ENTRY')
    expect(listed).toEqual([found])
  })

  it('E_SEGMENT_PROCESS: no process and not exactly one process label', () => {
    const p = withSegments([{ activity: 'hp-cough' }])
    expect(rules(p)).toContain('E_SEGMENT_PROCESS')
    p.activities['hp-cough']!.labels = ['triage', 'registration']
    expect(rules(p)).toContain('E_SEGMENT_PROCESS')
    p.activities['hp-cough']!.labels = ['triage', 'child']
    expect(rules(p)).not.toContain('E_SEGMENT_PROCESS')
  })

  it('E_SEGMENT_PROCESS: a dispatch with no process and no table to take it from', () => {
    expect(rules(withSegments([{ dispatch: 't' }]))).toContain('E_SEGMENT_PROCESS')
  })

  it('E_SEGMENT_PROCESS_FULL: more than nine entries of one process', () => {
    const nine = Array.from({ length: 9 }, () => ({ process: 'triage', activity: 'reg' }))
    expect(rules(withSegments(nine))).not.toContain('E_SEGMENT_PROCESS_FULL')
    expect(rules(withSegments([...nine, { process: 'triage', activity: 'reg' }]))).toContain(
      'E_SEGMENT_PROCESS_FULL',
    )
  })

  it('E_SEGMENT_MIXED: segments and a listed start page that no entry runs (C4)', () => {
    const p = withSegments([{ process: 'registration', activity: 'reg' }])
    p.activities['drawn'] = { ...startPage('drawn'), process: 'triage' }
    p.interventions[0]!.activities = [{ ref: 'drawn' }]
    const issue = validateProject(p).find((i) => i.rule === 'E_SEGMENT_MIXED')
    expect(issue?.message).toBe(
      "Intervention 'sick-child' lists its segments and also 'drawn', a page rooted by start. Add a segment row for it, or clear its process labels to make it an ordinary activity.",
    )
  })

  it('accepts a listed start page that an entry runs, directly or through a dispatch (C4)', () => {
    const p = withSegments([{ process: 'registration', activity: 'reg' }, { activity: 'drawn' }])
    p.activities['drawn'] = { ...startPage('drawn'), process: 'triage' }
    p.interventions[0]!.activities = [{ ref: 'drawn' }]
    expect(rules(p)).not.toContain('E_SEGMENT_MIXED')
    expect(mixedDrawnPages(p.interventions[0]!, p)).toEqual([])
    p.interventions[0]!.segments = [{ process: 'triage', dispatch: 'pick' }]
    p.decisionTables = {
      pick: {
        id: 'pick',
        hitPolicy: 'first',
        inputs: [],
        outputs: [{ name: 'target', type: 'activity' }],
        rules: [['drawn']],
      },
    }
    expect(rules(p)).not.toContain('E_SEGMENT_MIXED')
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
    const ctx = { activities: {} }
    expect(insertSegment(entries, { process: 'registration', activity: 'd' }, ctx)).toEqual([
      entries[0],
      entries[1],
      { process: 'registration', activity: 'd' },
      entries[2],
    ])
    expect(insertSegment(entries, { activity: 'x' }, ctx)).toEqual([...entries, { activity: 'x' }])
  })

  it('lists where an activity runs as a segment', () => {
    const p = withSegments([
      { process: 'registration', activity: 'reg' },
      { process: 'registration', dispatch: 'variant' },
    ])
    p.decisionTables = {
      variant: {
        id: 'variant',
        hitPolicy: 'first',
        inputs: [],
        outputs: [{ name: 'target', type: 'activity' }],
        rules: [['reg'], ['null']],
      },
    }
    expect(segmentUses(p, 'reg')).toEqual([
      { interventionId: 'sick-child', process: 'registration', number: 300, via: 'activity' },
      {
        interventionId: 'sick-child',
        process: 'registration',
        number: 301,
        via: 'dispatch',
        table: 'variant',
      },
    ])
  })

  /** A legacy intervention listing three drawn pages and an ordinary activity. */
  function legacy(): Project {
    const p = sampleProject()
    p.activities['reg-page'] = { ...startPage('reg-page'), process: 'registration' }
    p.activities['tri-page'] = { ...startPage('tri-page'), process: 'triage' }
    p.activities['hp-page'] = { ...startPage('hp-page'), process: 'history-and-physical' }
    p.interventions[0]!.activities = [
      { ref: 'hp-page' },
      { ref: 'hp-cough' },
      { ref: 'reg-page' },
      { ref: 'tri-page' },
    ]
    return p
  }

  it('turns segments on with every drawn page as a row, in run order (C5)', () => {
    const p = legacy()
    const iv = withSegmentsOn(p.interventions[0]!, p, [{ process: 'registration' }])
    expect(iv.activities).toEqual([{ ref: 'hp-cough' }])
    expect(iv.segments).toEqual([
      { process: 'triage', activity: 'tri-page' },
      { process: 'registration', activity: 'reg-page' },
      { process: 'registration' },
      { process: 'history-and-physical', activity: 'hp-page' },
    ])
    // The pages do not change (C3), and no page is left E_SEGMENT_MIXED.
    expect(p.activities['reg-page']!.nodes['s']!.type).toBe('start')
    p.interventions[0] = iv
    expect(rules(p)).not.toContain('E_SEGMENT_MIXED')
  })

  it('makes a drawn segment page ordinary, and its interventions get every drawn page as a row (C5)', () => {
    const p = legacy()
    expect(ordinaryActivityPlan(p, 'hp-cough')).toBeUndefined()
    const plan = ordinaryActivityPlan(p, 'reg-page')!
    expect(plan.root).toEqual({ id: 's', type: 'activity_start', ui: { x: 0, y: 0 } })
    expect(plan.interventions).toHaveLength(1)
    expect(plan.interventions[0]!.activities).toEqual([{ ref: 'hp-cough' }])
    expect(plan.interventions[0]!.segments).toEqual([
      { process: 'triage', activity: 'tri-page' },
      { process: 'registration', activity: 'reg-page' },
      { process: 'history-and-physical', activity: 'hp-page' },
    ])
  })
})
