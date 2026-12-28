import { describe, expect, it } from 'vitest'
import { decodeTableFile, encodeTableFile } from '../decision-table/file.js'
import { tableFromY, tableToY } from '../document/codec.js'
import * as Y from 'yjs'
import { addDecisionTable, setDecisionTable } from '../document/mutations/tables.js'
import { createBlock, readProject, writeProject } from '../format/serialize/index.js'
import { bundledStatements, statementSet, withStatement } from '../capabilities/index.js'
import type { Statement } from '../capabilities/statement.js'
import { minimalActivity, sampleProject } from '../format/__fixtures__.js'
import { parseTableCell } from '../lang/table-cell.js'
import { effectiveParams } from '../params/effective.js'
import type { DecisionTable, Project } from '../model/types.js'
import { validateProject } from '../validate/project.js'
import {
  buildForOutput,
  dispatchTargets,
  foldStatic,
  isDispatchTable,
  dispatchProvides,
  expectedOf,
  outputContexts,
  resolveEntry,
  type OutputContext,
} from './dispatch.js'

/** The registration example of tricc#207 §1.1, its text cells quoted as FEEL needs them. */
const VARIANT = `id: registration_variant
hit_policy: first
runtime_abstract: null
on_no_match: error
inputs:
  - name: registry
    type: boolean
  - name: outputStrategy
    type: string
outputs:
  - name: target
    type: activity
rules:
  - [true,  '"cht", "cht_hf"', registration]
  - [true,  "-",               registration-fhir]
  - [false, "-",               registration-2]
`

const BINDINGS = { registry: "HasCapability('patient')", outputStrategy: 'OutputStrategy()' }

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

  it('drops runtime_abstract and on_no_match when the activity column changes type', () => {
    const doc = new Y.Doc()
    const table = decodeTableFile(VARIANT, 'tables/x.yaml')
    addDecisionTable(doc, table)
    setDecisionTable(doc, {
      ...table,
      outputs: [{ name: 'target', type: 'string' }],
    })
    const back = tableFromY(doc.getMap<Y.Map<unknown>>('decisionTables').get(table.id)!)
    expect(back).not.toHaveProperty('runtimeAbstract')
    expect(back).not.toHaveProperty('onNoMatch')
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

  it('E_DISPATCH_ARGS: a value for a parameter the row target does not declare (C12)', () => {
    const p = project()
    const t = p.decisionTables!['registration_variant']!
    t.outputs.push({ name: 'args.site', type: 'string' })
    t.rules = t.rules.map((r, i) => [...r, i === 1 ? 'axillary' : ''])
    const args = validateProject(p).filter((i) => i.rule === 'E_DISPATCH_ARGS')
    expect(args).toHaveLength(1)
    expect(args[0]!.message).toContain(
      "row 2 gives args.site, and 'registration-fhir' declares no parameter 'site'",
    )
    expect(args[0]!.location).toMatchObject({ row: 1, column: 3 })
    p.activities['registration-fhir']!.params = [{ name: 'site', type: 'string' }]
    expect(rules({ ...p })).not.toContain('E_DISPATCH_ARGS')
  })

  it('E_DISPATCH_ARGS reads the parameters the target declares, not the computed ones (C12)', () => {
    const p = project()
    const t = p.decisionTables!['registration_variant']!
    t.outputs.push({ name: 'args.site', type: 'string' })
    t.rules = t.rules.map((r, i) => [...r, i === 1 ? 'axillary' : ''])
    // registration-fhir uses a block that leaves `site` unset: `site` is computed on it.
    p.activities['site-block'] = minimalActivity('site-block')
    p.activities['site-block']!.params = [{ name: 'site', type: 'string' }]
    p.activities['registration-fhir']!.nodes['b'] = { id: 'b', type: 'block', link: 'site-block' }
    p.activities['registration-fhir']!.nodeOrder.push('b')
    expect(effectiveParams(p, 'registration-fhir').map((e) => [e.name, e.computed])).toEqual([
      ['site', true],
    ])
    expect(rules(p)).toContain('E_DISPATCH_ARGS')
  })

  it('E_DISPATCH_KIND: any runtime_abstract, as abstract blocks are not built (C10)', () => {
    const p = project()
    const t = p.decisionTables!['registration_variant']!
    t.runtimeAbstract = 'registration'
    const kinds = validateProject(p).filter((i) => i.rule === 'E_DISPATCH_KIND')
    expect(kinds).toHaveLength(1)
    expect(kinds[0]!.message).toContain("has runtime_abstract 'registration'")
    p.activities['abstract-reg'] = createBlock({ id: 'abstract-reg' })
    t.runtimeAbstract = 'abstract-reg'
    expect(rules(p)).toContain('E_DISPATCH_KIND')
    t.runtimeAbstract = null
    expect(rules(p)).not.toContain('E_DISPATCH_KIND')
  })

  it('E_DISPATCH_HIT_POLICY: collect, refused when the table is read (C13)', () => {
    const text = VARIANT.replace('hit_policy: first', 'hit_policy: collect')
    expect(() => decodeTableFile(text, 'tables/x.yaml')).toThrow(
      expect.objectContaining({ code: 'E_DISPATCH_HIT_POLICY' }),
    )
    expect(() => decodeTableFile(text, 'tables/x.yaml')).toThrow(
      "Table 'registration_variant' is a dispatch table: it chooses one target, so its hit policy is unique or first, not collect.",
    )
  })

  it('E_DISPATCH_INPUT_UNBOUND: an unbound input whose column has no concept (C7)', () => {
    const p = project()
    const entry = p.interventions[0]!.segments![0]!
    entry.inputs = { outputStrategy: 'OutputStrategy()' }
    const issue = validateProject(p).find((i) => i.rule === 'E_DISPATCH_INPUT_UNBOUND')
    expect(issue?.message).toBe(
      "intervention 'sick-child' segment 1: input 'registry' of table 'registration_variant' is not bound, and its column has no concept to read. Bind the input on the dispatch (null binds no value), or give the table's column a concept.",
    )
    entry.inputs = { outputStrategy: 'OutputStrategy()', registry: null }
    expect(rules(p)).not.toContain('E_DISPATCH_INPUT_UNBOUND')
    delete entry.inputs['registry']
    p.decisionTables!['registration_variant']!.inputs[0]!.concept = 'has_registry'
    expect(rules(p)).not.toContain('E_DISPATCH_INPUT_UNBOUND')
  })

  it('E_CALL_ARG_UNKNOWN: a segment row binding an input the table does not declare (2026-12-27)', () => {
    const p = project()
    p.interventions[0]!.segments![0]!.inputs = { ...BINDINGS, output: 'OutputStrategy()' }
    const issue = validateProject(p).find((i) => i.rule === 'E_CALL_ARG_UNKNOWN')
    expect(issue?.message).toBe(
      "intervention 'sick-child' segment 1: table 'registration_variant' has no input 'output' (inputs: registry, outputStrategy).",
    )
  })

  it('E_CALL_ARG_UNKNOWN: binding names are case-sensitive (C11)', () => {
    const p = project()
    p.interventions[0]!.segments![0]!.inputs = {
      Registry: 'true',
      outputStrategy: 'OutputStrategy()',
      registry: 'true',
    }
    expect(rules(p)).toContain('E_CALL_ARG_UNKNOWN')
  })

  it('reads an empty, null or - target as null, and writes YAML null (C9)', () => {
    const t: DecisionTable = {
      id: 'g',
      hitPolicy: 'first',
      inputs: [{ name: 'x', type: 'boolean' }],
      outputs: [{ name: 'target', type: 'activity' }],
      rules: [
        ['true', ''],
        ['false', '-'],
        ['-', 'null'],
        ['-', 'danger'],
      ],
    }
    expect(dispatchTargets(t)).toEqual([null, null, null, 'danger'])
    const text = encodeTableFile(t)
    expect(text).toContain('["true",  null]')
    expect(text).not.toContain('"-"]')
    expect(text).toContain('["-",     null]')
    expect(dispatchTargets(decodeTableFile(text, 'tables/g.yaml'))).toEqual([
      null,
      null,
      null,
      'danger',
    ])
    // A target is an id, not a name (C9).
    const p = project()
    p.activities['danger']!.name = 'danger_name'
    p.decisionTables!['registration_variant']!.rules[2]![2] = 'danger_name'
    expect(rules(p)).toContain('E_DISPATCH_TARGET_UNKNOWN')
  })
})

describe('static functions (vectors per statement)', () => {
  it('resolves HasCapability() for every known output from the bundled statements, without capabilities: (C14)', () => {
    const p = sampleProject()
    expect(p.capabilities).toBeUndefined()
    const contexts = outputContexts(p)
    expect(contexts.map((c) => c.key)).toEqual(expect.arrayContaining(['cht', 'fhir', 'xlsform']))
    for (const c of contexts)
      expect(typeof foldStatic("HasCapability('patient')", c)).toBe('boolean')
  })

  const p = sampleProject()
  it('OutputStrategy() is the statement key', () => {
    expect(foldStatic('OutputStrategy()', context(p, 'cht'))).toBe('cht')
    expect(foldStatic('OutputStrategy()', context(p, 'cht_hf'))).toBe('cht_hf')
    expect(foldStatic("OutputStrategy() = 'fhir'", context(p, 'fhir'))).toBe(true)
    // Output() was renamed OutputStrategy() with no alias (tricc#207, 2026-12-27): an unknown
    // function, which does not fold
    expect(foldStatic('Output()', context(p, 'cht'))).toBeUndefined()
    expect(foldStatic("Output() = 'fhir'", context(p, 'fhir'))).toBeUndefined()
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
    expect(foldStatic("not HasCapability('patient') or OutputStrategy() != 'cht'", cht)).toBe(false)
    expect(foldStatic('"danger_sign" and false', cht)).toBe(false)
    expect(foldStatic('"danger_sign" and true', cht)).toBeUndefined()
    expect(foldStatic('AgeInMonths() < 60', cht)).toBeUndefined()
  })
})

describe('the preview per output', () => {
  const resolveFor = (
    p: Project,
    table: DecisionTable,
    inputs: Record<string, string | null>,
    key: string,
  ) => expectedOf(resolveEntry(table, inputs, context(p, key), parseTableCell))

  it('picks the registration row per output', () => {
    const p = project()
    const table = p.decisionTables!['registration_variant']!
    expect(resolveFor(p, table, BINDINGS, 'cht')).toEqual({
      kind: 'static',
      target: 'registration',
    })
    expect(resolveFor(p, table, BINDINGS, 'cht_hf')).toEqual({
      kind: 'static',
      target: 'registration',
    })
    expect(resolveFor(p, table, BINDINGS, 'fhir')).toEqual({
      kind: 'static',
      target: 'registration-fhir',
    })
    expect(resolveFor(p, table, BINDINGS, 'xlsform')).toEqual({
      kind: 'static',
      target: 'registration-2',
    })
  })

  it('builds the chosen target and what it calls, and drops the others', () => {
    const p = project()
    const iv = p.interventions[0]!
    const cht = buildForOutput(p, iv, context(p, 'cht'), parseTableCell)
    expect([...cht.built].sort()).toEqual(['danger', 'hp-cough', 'registration'])
    expect(cht.dropped).toEqual(['registration-2', 'registration-fhir'])
    expect(cht.rows[0]).toMatchObject({
      number: 300,
      activities: ['registration'],
      conditional: false,
    })
    const fhir = buildForOutput(p, iv, context(p, 'fhir'), parseTableCell)
    expect(fhir.dropped).toEqual(['danger', 'registration', 'registration-2'])
  })

  it('a switch with runtime_segment_dispatch, every target inlined without (2026-12-27)', () => {
    const p = project()
    p.decisionTables!['registration_variant']!.hitPolicy = 'first'
    const iv = {
      id: 'sick-child',
      activities: [],
      segments: [
        {
          process: 'registration',
          dispatch: 'registration_variant',
          inputs: { registry: '"has_registry"', outputStrategy: 'OutputStrategy()' },
        },
      ],
    }
    const fhir = buildForOutput(p, iv, context(p, 'fhir'), parseTableCell)
    expect(fhir.rows[0]!.dispatch?.kind).toBe('switch')
    expect([...fhir.built].sort()).toEqual(['registration-2', 'registration-fhir'])
    // No runtime_segment_dispatch: inline, the same targets, each under its exclusive row condition.
    const xls = buildForOutput(p, iv, context(p, 'xlsform'), parseTableCell)
    expect(xls.rows[0]!.dispatch?.kind).toBe('inline')
    expect(xls.rows[0]!.activities).toEqual(fhir.rows[0]!.activities)
    expect(xls.rows[0]!.conditional).toBe(true)
    expect([...xls.built].sort()).toEqual(['registration-2', 'registration-fhir'])
    expect(xls.messages.map((m) => m.code)).not.toContain('W_DISPATCH_FIRST')
  })

  it('runtime_segment_dispatch comes from the statement pinned in tricc.yaml (C14)', () => {
    const p = project()
    p.decisionTables!['registration_variant']!.hitPolicy = 'first'
    const iv = {
      id: 'sick-child',
      activities: [],
      segments: [
        {
          process: 'registration',
          dispatch: 'registration_variant',
          inputs: { registry: '"has_registry"', outputStrategy: 'OutputStrategy()' },
        },
      ],
    }
    const pin = (statements: Statement[]) => {
      let set = statementSet(p)
      for (const s of statements) set = withStatement(set, s, { source: 'npm' }, true)
      p.capabilities = set.entries
      p.capabilityFiles = set.files
    }
    const bundled = (id: string) =>
      structuredClone(bundledStatements().find((s) => s.id === `@tricc/capabilities-${id}`)!)
    const kind = (key: string) =>
      buildForOutput(p, iv, context(p, key), parseTableCell).rows[0]!.dispatch?.kind
    const has = (key: string) =>
      foldStatic("HasCapability('runtime_segment_dispatch')", context(p, key))
    // Nothing pinned: the bundled statements, FHIR and OpenSRP declare it (fhir 1.2.0, opensrp
    // flattened in 1.3.0) and choose at run time.
    expect(bundled('fhir').features).toContain('runtime_segment_dispatch')
    expect(bundled('opensrp').features).toContain('runtime_segment_dispatch')
    expect([kind('fhir'), kind('opensrp'), kind('xlsform')]).toEqual(['switch', 'switch', 'inline'])
    // A pinned FHIR statement without the feature: inline, as the exporter builds it.
    const fhir = bundled('fhir')
    fhir.features = fhir.features!.filter((f) => f !== 'runtime_segment_dispatch')
    pin([fhir])
    expect(kind('fhir')).toBe('inline')
    expect(has('fhir')).toBe(false)
    // OpenSRP is not pinned: its bundled statement keeps the feature.
    expect(kind('opensrp')).toBe('switch')
    // A pinned statement that declares it: a switch, whatever the output.
    const xlsform = bundled('xlsform')
    xlsform.features = [...(xlsform.features ?? []), 'runtime_segment_dispatch']
    pin([fhir, xlsform])
    expect(kind('xlsform')).toBe('switch')
    expect(has('xlsform')).toBe(true)
    // An inactive entry is not pinned.
    p.capabilities = p.capabilities!.map((e) => ({ ...e, active: false }))
    expect([kind('fhir'), kind('xlsform')]).toEqual(['switch', 'inline'])
  })

  it('an on / off segment is conditional on every output (C1)', () => {
    const p = project()
    p.decisionTables!['gate'] = {
      id: 'gate',
      hitPolicy: 'first',
      onNoMatch: 'skip',
      inputs: [{ name: 'danger', type: 'boolean' }],
      outputs: [{ name: 'target', type: 'activity' }],
      rules: [['true', 'danger']],
    }
    const iv = {
      id: 'sick-child',
      activities: [],
      segments: [{ process: 'triage', dispatch: 'gate', inputs: { danger: '"danger_sign"' } }],
    }
    for (const key of ['cht', 'fhir', 'xlsform']) {
      const b = buildForOutput(p, iv, context(p, key), parseTableCell)
      expect(b.rows[0]).toMatchObject({ activities: ['danger'], conditional: true })
      expect(b.rows[0]!.dispatch?.kind).toBe('onoff')
      expect(b.messages).toEqual([])
    }
  })

  it('leaves out an activity whose applicability folds to false (dimmed)', () => {
    const p = project()
    p.activities['hp-cough']!.applicability = { expression: "OutputStrategy() != 'cht'" }
    const cht = buildForOutput(p, p.interventions[0]!, context(p, 'cht'), parseTableCell)
    expect(cht.rows[1]!.activities).toEqual([])
    expect(cht.dropped).toContain('hp-cough')
    const fhir = buildForOutput(p, p.interventions[0]!, context(p, 'fhir'), parseTableCell)
    expect(fhir.rows[1]!.activities).toEqual(['hp-cough'])
    // A target whose applicability is false counts as null.
    p.activities['registration']!.applicability = { expression: "HasCapability('nope')" }
    const r = buildForOutput(p, p.interventions[0]!, context(p, 'cht'), parseTableCell)
    expect(r.rows[0]!.activities).toEqual([])
    expect(r.dropped).toContain('registration')
  })

  it('W_DISPATCH_PROVIDES: the targets of a switch ask different concepts', () => {
    const p = project()
    p.activities['registration-fhir']!.nodes['q'] = { id: 'q', type: 'text', name: 'contact_name' }
    p.decisionTables!['registration_variant']!.hitPolicy = 'first'
    const iv = {
      id: 'sick-child',
      activities: [],
      segments: [
        {
          process: 'registration',
          dispatch: 'registration_variant',
          inputs: { registry: '"has_registry"', outputStrategy: 'OutputStrategy()' },
        },
      ],
    }
    const fhir = buildForOutput(p, iv, context(p, 'fhir'), parseTableCell)
    expect(fhir.messages.map((m) => m.code)).toEqual(['W_DISPATCH_PROVIDES'])
    expect(fhir.messages[0]!.message).toContain(
      'missing from the encounter when the target runs: registration-2: contact_name',
    )
    expect(dispatchProvides(p, ['registration-fhir', 'registration-2'])).toBe(
      'registration-2: contact_name',
    )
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
