import { describe, expect, it } from 'vitest'
import { createActivity, createProject } from '../format/serialize/index.js'
import { outputLimits, statementSet, withStatement, type Statement } from '../capabilities/index.js'
import { validateProject } from '../validate/project.js'
import type { Project, TriccNode } from '../model/types.js'
import { checkCapabilities, langValidation } from './index.js'
import { fhirStrictStatement, triccStatement } from '../__fixtures__/tricc-test-data.js'

/** tricc's statements (`@tricc/capabilities-<name>`), and an in-house one (`fhir-strict`). */
const fixture = (name: string): Statement =>
  name === 'fhir-strict' ? fhirStrictStatement<Statement>() : triccStatement<Statement>(name)
/** `id@version` of tricc's installed statement. */
const v = (name: string) => `${fixture(name).id}@${fixture(name).version}`
const ALL = ['xlsform', 'xlsform-cdss', 'xlsform-cht', 'fhir', 'fhir-strict'].map(fixture)

/**
 * tricc's fixture tests/data/projects/capabilities, drawn in the editor. `ticked` (Export to)
 * defaults to the strategies of the active statements.
 */
function project(active: string[], ticked?: string[]): Project {
  const p = createProject({ id: 'p', title: 'P' })
  const check = createActivity({ id: 'check', title: 'Check' })
  const nodes: TriccNode[] = [
    { id: 'weight', type: 'decimal', name: 'weight' },
    {
      id: 'heavy',
      type: 'calculate',
      name: 'heavy',
      calculate: { expression: 'Max("weight", 20)' },
    },
    {
      id: 'young',
      type: 'note',
      name: 'young_note',
      relevance: { expression: 'Max("weight", 20) > 30 and "#age_months" < 6' },
    },
    {
      id: 'dose',
      type: 'calculate',
      name: 'dose',
      calculate: { expression: `DMN('diazepam', "weight")` },
    },
    { id: 'prev', type: 'populate', name: 'prev_weight', context: 'history' },
  ]
  for (const n of nodes) {
    check.nodes[n.id] = n
    check.nodeOrder.push(n.id)
  }
  p.activities = { check }
  p.codeSystems['http://example.org/retrieve'] = {
    resourceType: 'CodeSystem',
    url: 'http://example.org/retrieve',
    id: 'demo-retrieve',
    status: 'draft',
    content: 'complete',
    meta: {
      tag: [{ system: 'http://tricc.org/fhir/CodeSystem/codesystem-role', code: 'retrieve' }],
    },
    concepts: {
      '#age_months': {
        code: '#age_months',
        designations: [],
        retrieval: { context: 'patient', function: 'AgeInMonths' },
      },
    },
    conceptOrder: ['#age_months'],
  } as unknown as Project['codeSystems'][string]
  let set = statementSet(p)
  for (const s of ALL) set = withStatement(set, s, { source: 'npm' }, active.includes(s.id))
  p.capabilities = set.entries
  p.capabilityFiles = set.files
  p.outputStrategies = ticked ?? [
    ...new Set(ALL.filter((s) => active.includes(s.id)).map((s) => s.strategy)),
  ]
  return p
}

const by = (issues: ReturnType<typeof checkCapabilities>, rule: string) =>
  issues.filter((i) => i.rule === rule).map((i) => i.message)

describe('the drawing checked against its active statements', () => {
  it('FHIR: Max in a condition (inline), once per active statement; the calculation is fine; FHIR reads tables (decision_table_calls), so no table limit', () => {
    const issues = checkCapabilities(
      project(
        ['@tricc/capabilities-fhir', '@acme/capabilities-fhir-strict'],
        ['FHIRStrategy', 'XLSFormCHTStrategy'],
      ),
    )
    expect(by(issues, 'output.unsupported')).toEqual([
      `'young_note' (check) uses Max in inline expressions, which the FHIRStrategy output cannot write (${v('fhir')}). Write it another way, or untick FHIRStrategy under Export to in the Outputs tab.`,
      "'young_note' (check) uses Max in inline expressions, which the FHIRStrategy output cannot write (@acme/capabilities-fhir-strict@1.0.0). Write it another way, or untick FHIRStrategy under Export to in the Outputs tab.",
    ])
    expect(by(issues, 'output.limit')).toEqual([])
    expect(by(issues, 'output.no-statement')).toEqual([
      'XLSFormCHTStrategy is ticked but has no active capability statement: it is built unchecked.',
    ])
    expect(issues.find((i) => i.rule === 'output.no-statement')?.severity).toBe('warning')
  })

  it('plain XLSForm: the patient retrieval and the history prefill', () => {
    const messages = by(
      checkCapabilities(project(['@tricc/capabilities-xlsform'])),
      'output.unsupported',
    )
    expect(messages).toEqual([
      `'young_note' (check) uses #age_months, a retrieval from the patient context, which the XLSFormStrategy output cannot write (${v('xlsform')}). Write it another way, or untick XLSFormStrategy under Export to in the Outputs tab.`,
      `'prev_weight' (check) uses a prefilled value from the history context, which the XLSFormStrategy output cannot write (${v('xlsform')}). Write it another way, or untick XLSFormStrategy under Export to in the Outputs tab.`,
    ])
  })

  it('W_OUTPUT_LIMIT: a called table over the inline limit of an output without decision_table_calls', () => {
    const p = project(['@tricc/capabilities-xlsform-cht'])
    const limited: Statement = {
      ...fixture('xlsform'),
      id: '@acme/capabilities-small',
      strategy: 'AcmeStrategy',
      features: [],
      limits: { inline_decision_table_rows: 5 },
    }
    const set = withStatement(statementSet(p), limited, { source: 'file' }, true)
    p.capabilities = set.entries
    p.capabilityFiles = set.files
    p.outputStrategies = [...(p.outputStrategies ?? []), 'AcmeStrategy']
    const table = (rows: number) => ({
      id: 'diazepam',
      hitPolicy: 'first' as const,
      inputs: [{ name: 'weight', type: 'number' as const }],
      outputs: [{ name: 'dose', type: 'number' as const }],
      rules: Array.from({ length: rows }, (_, i) => [`< ${i + 1}`, String(i)]),
    })
    p.decisionTables = { diazepam: table(9) } as unknown as Project['decisionTables']
    const issues = checkCapabilities(p).filter((i) => i.rule === 'output.limit')
    expect(issues.map((i) => [i.severity, i.message, i.location.nodeId])).toEqual([
      [
        'warning',
        `'dose' (check) calls decision table 'diazepam' (9 rows): the AcmeStrategy output writes it inline, over its limit of 5 rows (@acme/capabilities-small@${fixture('xlsform').version}). The form still works but grows with the table: split the table in the Tables view if the form gets too large.`,
        'dose',
      ],
    ])
    expect(outputLimits(p).map((l) => l.table)).toEqual(['diazepam'])
    p.decisionTables = { diazepam: table(5) } as unknown as Project['decisionTables']
    expect(outputLimits(p)).toEqual([])
  })

  it('CHT writes all of it; loaded but inactive statements are not checked', () => {
    expect(checkCapabilities(project(['@tricc/capabilities-xlsform-cht']))).toEqual([])
  })

  it('no active statement, no check', () => {
    expect(checkCapabilities(project([]))).toEqual([])
  })

  it('only the ticked outputs are checked (feature/20261217-output-strategies.md §1.5)', () => {
    // FHIR's statement is active but FHIR is not ticked: not built, not checked
    const issues = checkCapabilities(
      project(
        ['@tricc/capabilities-fhir', '@tricc/capabilities-xlsform-cht'],
        ['XLSFormCHTStrategy'],
      ),
    )
    expect(issues).toEqual([])
  })

  it('a ticked output with no active statement is a warning, its name kept as written', () => {
    const issues = checkCapabilities(project([], ['XLSFormCHTStrategy', 'AcmeStrategy']))
    expect(issues.map((i) => [i.rule, i.severity, i.message])).toEqual([
      [
        'output.no-statement',
        'warning',
        'XLSFormCHTStrategy is ticked but has no active capability statement: it is built unchecked.',
      ],
      [
        'output.no-statement',
        'warning',
        'AcmeStrategy is ticked but has no active capability statement: it is built unchecked.',
      ],
    ])
  })

  it('nothing ticked (output_strategies absent or empty): nothing checked', () => {
    const p = project(['@tricc/capabilities-fhir'])
    delete p.outputStrategies
    expect(checkCapabilities(p)).toEqual([])
    expect(checkCapabilities({ ...p, outputStrategies: [] })).toEqual([])
  })

  it('reaches the problems list through validateProject', () => {
    const issues = validateProject(project(['@tricc/capabilities-fhir']), { lang: langValidation })
    expect(
      issues.some((i) => i.rule === 'output.unsupported' && i.location.nodeId === 'young'),
    ).toBe(true)
  })
})
