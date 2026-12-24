import { describe, expect, it } from 'vitest'
import { decodeTableFile, encodeTableFile } from '../decision-table/file.js'
import { tableFromY, tableToY } from '../document/codec.js'
import * as Y from 'yjs'
import { createBlock, readProject, writeProject } from '../format/serialize/index.js'
import { minimalActivity, sampleProject } from '../format/__fixtures__.js'
import { parseTableCell } from '../lang/table-cell.js'
import type { DecisionTable, Project, SegmentEntry } from '../model/types.js'
import { validateProject } from '../validate/project.js'
import {
  buildForOutput,
  dispatchTargets,
  foldStatic,
  isDispatchTable,
  outputContexts,
  resolveDispatch,
  type OutputContext,
} from './dispatch.js'

/** The registration example of tricc#207 §1.1, its text cells quoted as FEEL needs them. */
const VARIANT = `id: registration_variant
hit_policy: unique
runtime_abstract: null
on_no_match: error
inputs:
  - name: registry
    type: boolean
  - name: output
    type: string
outputs:
  - name: target
    type: activity
rules:
  - [true,  '"cht", "cht_hf"', registration]
  - [true,  "-",               registration-fhir]
  - [false, "-",               registration-2]
`

const BINDINGS = { registry: "HasCapability('patient')", output: 'Output()' }

function project(): Project {
  const p = sampleProject()
  for (const id of ['registration', 'registration-fhir', 'registration-2', 'danger'])
    p.activities[id] = minimalActivity(id)
  p.activities['registration']!.nodes['g'] = { id: 'g', type: 'goto', link: 'danger' }
  p.activities['registration']!.nodeOrder.push('g')
  p.decisionTables = { registration_variant: decodeTableFile(VARIANT, 'tables/x.yaml') }
  p.interventions[0]!.activities = []
  p.interventions[0]!.segments = [
    { process: 'registration', dispatch: 'registration_variant', inputs: { ...BINDINGS } },
    { process: 'history-and-physical', activity: 'hp-cough' },
  ]
  return p
}

const rules = (p: Project) => validateProject(p).map((i) => i.rule)
const context = (p: Project, key: string): OutputContext =>
  outputContexts(p).find((c) => c.key === key)!

describe('dispatch tables', () => {
  it('reads an activity column, null targets, no inputs, runtime_abstract and on_no_match, and writes them back', () => {
    const table = decodeTableFile(VARIANT, 'tables/x.yaml')
    expect(table.runtimeAbstract).toBeNull()
    expect(table.onNoMatch).toBe('error')
    expect(isDispatchTable(table)).toBe(true)
    expect(dispatchTargets(table)).toEqual(['registration', 'registration-fhir', 'registration-2'])
    const back = decodeTableFile(encodeTableFile(table), 'tables/x.yaml')
    expect(back).toEqual(table)

    const gate: DecisionTable = {
      id: 'when_stabilised',
      hitPolicy: 'first',
      onNoMatch: 'skip',
      inputs: [],
      outputs: [{ name: 'target', type: 'activity' }],
      rules: [['symptoms-child'], ['null']],
    }
    const text = encodeTableFile(gate)
    expect(text).toContain('on_no_match: skip')
    expect(text).toContain('  - [null]')
    expect(text).not.toContain('runtime_abstract')
    expect(decodeTableFile(text, 'tables/g.yaml')).toEqual(gate)
    expect(dispatchTargets(gate)).toEqual(['symptoms-child', null])
  })

  it('keeps the new fields in the shared document', () => {
    const doc = new Y.Doc()
    const table = decodeTableFile(VARIANT, 'tables/x.yaml')
    doc.getMap('t').set('x', tableToY(table))
    expect(tableFromY(doc.getMap<Y.Map<unknown>>('t').get('x')!)).toEqual(table)
  })

  it('round-trips a project with a dispatch segment and its table', () => {
    const p = project()
    const back = readProject(writeProject(p)).project
    expect(back.interventions[0]!.segments).toEqual(p.interventions[0]!.segments)
    expect(back.decisionTables?.['registration_variant']).toMatchObject({
      runtimeAbstract: null,
      onNoMatch: 'error',
    })
  })
})

describe('dispatch rules', () => {
  it('accepts the registration example', () => {
    const issues = rules(project())
    expect(issues.filter((r) => r.startsWith('E_DISPATCH') || r.startsWith('E_SEGMENT'))).toEqual(
      [],
    )
    expect(issues).not.toContain('dmn.unused')
  })

  it('accepts a dispatch table with no inputs', () => {
    const p = project()
    p.decisionTables!['gate'] = {
      id: 'gate',
      hitPolicy: 'first',
      inputs: [],
      outputs: [{ name: 'target', type: 'activity' }],
      rules: [['danger']],
    }
    expect(validateProject(p).filter((i) => i.location.tableId === 'gate')).toEqual([])
  })

  it('E_DISPATCH_HIT_POLICY, E_DISPATCH_TARGET_UNKNOWN', () => {
    const p = project()
    const t = p.decisionTables!['registration_variant']!
    t.hitPolicy = 'rule_order'
    t.rules[2]![2] = 'registration-3'
    const issues = validateProject(p)
    expect(issues.map((i) => i.rule)).toContain('E_DISPATCH_HIT_POLICY')
    expect(issues.find((i) => i.rule === 'E_DISPATCH_TARGET_UNKNOWN')?.location).toMatchObject({
      tableId: 'registration_variant',
      row: 2,
      column: 2,
    })
  })

  it('E_DISPATCH_TABLE_IN_EXPRESSION: DMN() on a dispatch table', () => {
    const p = project()
    const a = p.activities['danger']!
    a.nodes['c'] = {
      id: 'c',
      type: 'calculate',
      name: 'c',
      expression: { expression: "DMN('registration_variant', true, 'cht')" },
    }
    a.nodeOrder.push('c')
    expect(rules(p)).toContain('E_DISPATCH_TABLE_IN_EXPRESSION')
  })

  it('E_DISPATCH_TABLE_UNKNOWN and E_CALL_ARG_UNKNOWN on a segment dispatch', () => {
    const p = project()
    const entry = p.interventions[0]!.segments![0]!
    entry.inputs = { ...BINDINGS, site: "'x'" }
    expect(rules(p)).toContain('E_CALL_ARG_UNKNOWN')
    entry.dispatch = 'nope'
    expect(rules(p)).toContain('E_DISPATCH_TABLE_UNKNOWN')
  })

  it('E_DISPATCH_KIND and E_DISPATCH_ARGS', () => {
    const p = project()
    const t = p.decisionTables!['registration_variant']!
    t.outputs.push({ name: 'args.site', type: 'string' })
    t.rules = t.rules.map((r) => [...r, 'axillary'])
    expect(rules(p)).toContain('E_DISPATCH_ARGS')
    t.runtimeAbstract = 'registration'
    expect(rules(p)).toContain('E_DISPATCH_KIND')
    p.activities['abstract-reg'] = createBlock({ id: 'abstract-reg' })
    t.runtimeAbstract = 'abstract-reg'
    const kinds = validateProject(p).filter((i) => i.rule === 'E_DISPATCH_KIND')
    expect(kinds).toHaveLength(1)
    expect(kinds[0]!.message).toContain('not a block')
  })
})

describe('static functions (vectors per statement)', () => {
  const p = sampleProject()
  it('Output() is the statement key', () => {
    expect(foldStatic('Output()', context(p, 'cht'))).toBe('cht')
    expect(foldStatic('Output()', context(p, 'cht_hf'))).toBe('cht_hf')
    expect(foldStatic("Output() = 'fhir'", context(p, 'fhir'))).toBe(true)
  })

  it('HasCapability() reads features and contexts, through extends', () => {
    expect(foldStatic("HasCapability('patient')", context(p, 'cht'))).toBe(true)
    expect(foldStatic("HasCapability('patient')", context(p, 'cht_hf'))).toBe(true)
    expect(foldStatic("HasCapability('patient')", context(p, 'xlsform'))).toBe(false)
    expect(foldStatic("HasCapability('runtime_segment_dispatch')", context(p, 'opensrp'))).toBe(
      true,
    )
  })

  it('OutputOption() reads outputs.<key> after the defaults, else null', () => {
    expect(foldStatic("OutputOption('app_id')", context(p, 'opensrp'))).toBe('cdss')
    p.outputs = { opensrp: { app_id: 'anc' } }
    expect(foldStatic("OutputOption('app_id')", context(p, 'opensrp'))).toBe('anc')
    expect(foldStatic("OutputOption('nope')", context(p, 'cht'))).toBeNull()
  })

  it('folds in an ordinary condition, and leaves patient data unknown', () => {
    const cht = context(p, 'cht')
    expect(foldStatic("not HasCapability('patient') or Output() != 'cht'", cht)).toBe(false)
    expect(foldStatic('"danger_sign" and false', cht)).toBe(false)
    expect(foldStatic('"danger_sign" and true', cht)).toBeUndefined()
    expect(foldStatic('AgeInMonths() < 60', cht)).toBeUndefined()
  })
})

describe('the preview per output', () => {
  it('picks the registration row per output', () => {
    const p = project()
    const table = p.decisionTables!['registration_variant']!
    const pick = (key: string) => resolveDispatch(table, BINDINGS, context(p, key), parseTableCell)
    expect(pick('cht')).toMatchObject({ chosen: 0, target: 'registration', runtime: false })
    expect(pick('cht_hf')).toMatchObject({ chosen: 0, target: 'registration' })
    expect(pick('fhir')).toMatchObject({ chosen: 1, target: 'registration-fhir' })
    expect(pick('xlsform')).toMatchObject({ chosen: 2, target: 'registration-2' })
  })

  it('takes the first row of a table with no inputs, and reports a null target', () => {
    const p = project()
    const gate: DecisionTable = {
      id: 'g',
      hitPolicy: 'first',
      inputs: [],
      outputs: [{ name: 'target', type: 'activity' }],
      rules: [['null'], ['danger']],
    }
    expect(resolveDispatch(gate, {}, context(p, 'cht'), parseTableCell)).toMatchObject({
      chosen: 0,
      target: null,
      noMatch: true,
    })
  })

  it('leaves the rows of a binding on patient data to run time', () => {
    const p = project()
    const table = p.decisionTables!['registration_variant']!
    const r = resolveDispatch(
      table,
      { registry: '"has_registry"', output: 'Output()' },
      context(p, 'fhir'),
      parseTableCell,
    )
    expect(r).toMatchObject({ candidates: [1, 2], runtime: true })
    expect(r.chosen).toBeUndefined()
  })

  it('builds the chosen target and what it calls, and drops the others', () => {
    const p = project()
    const segments = p.interventions[0]!.segments as SegmentEntry[]
    const cht = buildForOutput(p, segments, [], context(p, 'cht'), parseTableCell)
    expect([...cht.built].sort()).toEqual(['danger', 'hp-cough', 'registration'])
    expect(cht.dropped).toEqual(['registration-2', 'registration-fhir'])
    expect(cht.rows[0]).toMatchObject({ number: 30, activity: 'registration' })
    const fhir = buildForOutput(p, segments, [], context(p, 'fhir'), parseTableCell)
    expect(fhir.dropped).toEqual(['danger', 'registration', 'registration-2'])
  })

  it('builds every row left with runtime_segment_dispatch, the first one without', () => {
    const p = project()
    const segments: SegmentEntry[] = [
      {
        process: 'registration',
        dispatch: 'registration_variant',
        inputs: { registry: '"has_registry"', output: 'Output()' },
      },
    ]
    const fhir = buildForOutput(p, segments, [], context(p, 'fhir'), parseTableCell)
    expect([...fhir.built].sort()).toEqual(['registration-2', 'registration-fhir'])
    const cht = buildForOutput(p, segments, [], context(p, 'xlsform'), parseTableCell)
    expect([...cht.built]).toEqual(['registration-fhir'])
  })
})

describe('dispatch targets are used', () => {
  it('does not report a dispatch target as unassigned', () => {
    const unassigned = validateProject(project())
      .filter((i) => i.rule === 'activity.unassigned')
      .map((i) => i.location.activityId)
    expect(unassigned).not.toContain('registration-fhir')
    expect(unassigned).not.toContain('registration-2')
  })
})
