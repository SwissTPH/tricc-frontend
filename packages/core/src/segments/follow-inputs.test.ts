import { describe, expect, it } from 'vitest'
import { ProjectDocument } from '../document/doc.js'
import { minimalActivity, sampleProject } from '../format/__fixtures__.js'
import type { DecisionTable, Project, SegmentEntry } from '../model/types.js'
import { validateProject } from '../validate/project.js'
import { unknownBindingIssues } from '../validate/segments.js'
import { followTableInputs } from './segments.js'

/**
 * A dispatch table's input renamed or removed in the editor: the segments calling it follow
 * (fix/20261229-dispatch-input-rename.md).
 */

const TABLE: DecisionTable = {
  id: 'segment_dispatch',
  hitPolicy: 'first',
  inputs: [
    { name: 'outputStrategy', type: 'string' },
    { name: 'registry', type: 'boolean' },
  ],
  outputs: [{ name: 'activity', type: 'activity' }],
  rules: [['-', '-', 'reg']],
}

function project(segments: SegmentEntry[]): Project {
  const p = sampleProject()
  p.activities['reg'] = { ...minimalActivity('reg'), labels: ['registration'] }
  p.decisionTables = { segment_dispatch: structuredClone(TABLE) }
  p.interventions[0]!.activities = []
  p.interventions[0]!.segments = segments
  return p
}

const BOUND: SegmentEntry = {
  process: 'registration',
  dispatch: 'segment_dispatch',
  inputs: { outputStrategy: 'OutputStrategy()', registry: "HasCapability('patient')" },
}

const BEFORE = ['outputStrategy', 'registry']

describe('followTableInputs', () => {
  it('moves the binding of a renamed input to its new name, in place', () => {
    const next = followTableInputs([BOUND], 'segment_dispatch', BEFORE, ['strategy', 'registry'], {
      outputStrategy: 'strategy',
    })
    expect(next).toEqual([
      { ...BOUND, inputs: { strategy: 'OutputStrategy()', registry: "HasCapability('patient')" } },
    ])
    expect(Object.keys(next![0]!.inputs!)).toEqual(['strategy', 'registry'])
  })

  it('drops the binding of a removed input, and the inputs when none is left', () => {
    expect(followTableInputs([BOUND], 'segment_dispatch', BEFORE, ['registry'])).toEqual([
      { ...BOUND, inputs: { registry: "HasCapability('patient')" } },
    ])
    const one: SegmentEntry = { ...BOUND, inputs: { outputStrategy: null } }
    expect(followTableInputs([one], 'segment_dispatch', BEFORE, ['registry'])).toEqual([
      { process: 'registration', dispatch: 'segment_dispatch' },
    ])
  })

  it('keeps a key the table did not have (already stale), and rows of other tables', () => {
    const stale: SegmentEntry = { ...BOUND, inputs: { ...BOUND.inputs, output: 'Output()' } }
    const other: SegmentEntry = { dispatch: 'other', inputs: { outputStrategy: 'x' } }
    const next = followTableInputs([stale, other], 'segment_dispatch', BEFORE, ['registry'])
    expect(next![0]!.inputs).toEqual({ registry: "HasCapability('patient')", output: 'Output()' })
    expect(next![1]).toBe(other)
  })

  it('does not overwrite a binding the new name already has', () => {
    const taken: SegmentEntry = { ...BOUND, inputs: { outputStrategy: 'a', strategy: 'b' } }
    const next = followTableInputs([taken], 'segment_dispatch', BEFORE, ['strategy', 'registry'], {
      outputStrategy: 'strategy',
    })
    // Nothing is lost: the old key stays, shown as E_CALL_ARG_UNKNOWN.
    expect(next).toBeUndefined()
  })

  it('is undefined when nothing changes', () => {
    expect(followTableInputs([BOUND], 'segment_dispatch', BEFORE, BEFORE)).toBeUndefined()
    expect(followTableInputs([BOUND], 'segment_dispatch', BEFORE, [...BEFORE].reverse())).toBe(
      undefined,
    )
  })
})

describe('setDecisionTable with the inputs followed', () => {
  const renamed = (t: DecisionTable): DecisionTable => ({
    ...t,
    inputs: [{ name: 'HasPatientRecord', type: 'boolean' }, t.inputs[1]!],
  })

  it('renames the binding in every segment calling the table, in one undo step', () => {
    const doc = ProjectDocument.fromProject(project([BOUND]))
    doc.undo.breakGesture()
    doc.transact((tx) =>
      tx.setDecisionTable(renamed(TABLE), { renamed: { outputStrategy: 'HasPatientRecord' } }),
    )
    const after = doc.snapshot()
    expect(after.interventions[0]!.segments![0]!.inputs).toEqual({
      HasPatientRecord: 'OutputStrategy()',
      registry: "HasCapability('patient')",
    })
    expect(validateProject(after).map((i) => i.rule)).not.toContain('E_CALL_ARG_UNKNOWN')

    doc.undo.undo()
    const undone = doc.snapshot()
    expect(undone.decisionTables!['segment_dispatch']!.inputs[0]!.name).toBe('outputStrategy')
    expect(undone.interventions[0]!.segments![0]!.inputs).toEqual(BOUND.inputs)
  })

  it('drops the binding of a removed input', () => {
    const doc = ProjectDocument.fromProject(project([BOUND]))
    doc.transact((tx) =>
      tx.setDecisionTable(
        { ...TABLE, inputs: [TABLE.inputs[1]!], rules: [['-', 'reg']] },
        { renamed: {} },
      ),
    )
    expect(doc.snapshot().interventions[0]!.segments![0]!.inputs).toEqual({
      registry: "HasCapability('patient')",
    })
  })

  it('leaves the segments alone without the option (a merged proposal writes them itself)', () => {
    const doc = ProjectDocument.fromProject(project([BOUND]))
    doc.transact((tx) => tx.setDecisionTable(renamed(TABLE)))
    expect(doc.snapshot().interventions[0]!.segments![0]!.inputs).toEqual(BOUND.inputs)
  })
})

describe('unknownBindingIssues', () => {
  it('gives the E_CALL_ARG_UNKNOWN issues of a row, as the validation list does', () => {
    const p = project([{ ...BOUND, inputs: { ...BOUND.inputs, output: 'Output()' } }])
    const iv = p.interventions[0]!
    const row = unknownBindingIssues(p, iv.id, iv.segments![0]!, 0)
    expect(row.map((i) => [i.rule, i.location.field])).toEqual([
      ['E_CALL_ARG_UNKNOWN', 'inputs.output'],
    ])
    expect(row[0]!.message).toBe(
      `intervention '${iv.id}' segment 1: table 'segment_dispatch' has no input 'output' (inputs: outputStrategy, registry).`,
    )
    expect(validateProject(p).filter((i) => i.rule === 'E_CALL_ARG_UNKNOWN')).toEqual(row)
    expect(unknownBindingIssues(p, iv.id, BOUND, 0)).toEqual([])
  })
})
