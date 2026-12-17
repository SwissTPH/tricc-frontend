import { describe, expect, it } from 'vitest'
import { createProject } from '../format/serialize/index.js'
import type { Project } from '../model/types.js'
import {
  NPM_REGISTRY,
  TRICC_CAPABILITY_PACKAGES,
  bundledStatements,
  exportTargets,
  projectStatements,
  statementSet,
  tickOutput,
  withStatement,
  type Statement,
} from './index.js'

/** feature/20261217-output-strategies.md §1.2, §1.3. */
const apply = (project: Project, strategy: string, ticked: boolean): Project => {
  const { set, outputStrategies } = tickOutput(project, strategy, ticked)
  return { ...project, capabilities: set.entries, capabilityFiles: set.files, outputStrategies }
}
const activeIds = (p: Project) =>
  (p.capabilities ?? []).filter((e) => e.active).map((e) => e.package)

describe('bundled statements', () => {
  it('ship every tricc statement, each valid', () => {
    const bundled = bundledStatements()
    expect(bundled.map((s) => s.id).sort()).toEqual([...TRICC_CAPABILITY_PACKAGES].sort())
    const p = createProject({ id: 'p', title: 'P' })
    let set = statementSet(p)
    for (const s of bundled) set = withStatement(set, s, { source: 'npm' }, true)
    const { active, issues } = projectStatements({
      ...p,
      capabilities: set.entries,
      capabilityFiles: set.files,
    })
    expect(issues).toEqual([])
    expect(active).toHaveLength(bundled.length)
  })

  it('are fresh copies', () => {
    const a = bundledStatements()[0]!
    a.id = 'changed'
    expect(bundledStatements()[0]!.id).not.toBe('changed')
  })
})

describe('Export to', () => {
  it('lists the bundled outputs without a registry, none ticked in a new project', () => {
    const targets = exportTargets(createProject({ id: 'p', title: 'P' }))
    expect(targets.map((t) => t.strategy).sort()).toEqual(
      [
        'DHIS2Strategy',
        'FHIRStrategy',
        'HTMLStrategy',
        'OpenMRSStrategy',
        'OpenSRPStrategy',
        'XLSFormCDSSStrategy',
        'XLSFormCHTHFStrategy',
        'XLSFormCHTStrategy',
        'XLSFormStrategy',
      ].sort(),
    )
    expect(targets.every((t) => !t.ticked && t.statements.every((s) => !s.inProject))).toBe(true)
    expect(targets.find((t) => t.strategy === 'XLSFormCHTStrategy')?.description).toBe(
      'CHT app forms.',
    )
  })

  it('adds a project statement of another output, a registry version, and a ticked unknown name', () => {
    const acme = {
      ...bundledStatements().find((s) => s.id === '@tricc/capabilities-fhir')!,
      id: '@acme/capabilities-fhir-strict',
      strategy: 'AcmeStrategy',
    } as Statement
    const p = createProject({ id: 'p', title: 'P' })
    const set = withStatement(statementSet(p), acme, { source: 'file' }, true)
    const newer = { ...bundledStatements()[0]!, version: '9.0.0' }
    const targets = exportTargets(
      {
        ...p,
        capabilities: set.entries,
        capabilityFiles: set.files,
        outputStrategies: ['AcmeStrategy', 'GoneStrategy'],
      },
      [newer],
    )
    const acmeTarget = targets.find((t) => t.strategy === 'AcmeStrategy')!
    expect(acmeTarget.ticked).toBe(true)
    expect(acmeTarget.statements).toEqual([
      expect.objectContaining({ package: acme.id, inProject: true, active: true }),
    ])
    expect(targets.find((t) => t.strategy === 'GoneStrategy')).toEqual({
      strategy: 'GoneStrategy',
      ticked: true,
      statements: [],
    })
    expect(targets.find((t) => t.strategy === newer.strategy)?.statements[0]?.version).toBe('9.0.0')
  })
})

describe('ticking an output', () => {
  it('ticking two outputs writes both and activates their statements; parents come in inactive', () => {
    let p = createProject({ id: 'p', title: 'P' })
    p = apply(p, 'OpenSRPStrategy', true)
    p = apply(p, 'XLSFormCHTStrategy', true)
    expect(p.outputStrategies).toEqual(['OpenSRPStrategy', 'XLSFormCHTStrategy'])
    expect(activeIds(p).sort()).toEqual([
      '@tricc/capabilities-opensrp',
      '@tricc/capabilities-xlsform-cht',
    ])
    expect((p.capabilities ?? []).map((e) => e.package).sort()).toEqual([
      '@tricc/capabilities-fhir',
      '@tricc/capabilities-opensrp',
      '@tricc/capabilities-xlsform',
      '@tricc/capabilities-xlsform-cdss',
      '@tricc/capabilities-xlsform-cht',
    ])
    expect(p.capabilities?.every((e) => e.source === 'npm' && e.registry === NPM_REGISTRY)).toBe(
      true,
    )
    const { active, issues } = projectStatements(p)
    expect(issues).toEqual([])
    expect(active.map((s) => s.strategy).sort()).toEqual(['OpenSRPStrategy', 'XLSFormCHTStrategy'])
  })

  it('ticking a parent output activates the copy already loaded with its child', () => {
    let p = apply(createProject({ id: 'p', title: 'P' }), 'OpenSRPStrategy', true)
    p = apply(p, 'FHIRStrategy', true)
    expect(activeIds(p).sort()).toEqual(['@tricc/capabilities-fhir', '@tricc/capabilities-opensrp'])
    expect(p.capabilities).toHaveLength(2)
  })

  it('unticking deactivates the statements and keeps the copies; unticking all writes []', () => {
    let p = apply(createProject({ id: 'p', title: 'P' }), 'FHIRStrategy', true)
    p = apply(p, 'FHIRStrategy', false)
    expect(p.outputStrategies).toEqual([])
    expect(activeIds(p)).toEqual([])
    expect(p.capabilities).toHaveLength(1)
  })

  it('both statements of a strategy follow the tick (in-house and tricc)', () => {
    const fhir = bundledStatements().find((s) => s.id === '@tricc/capabilities-fhir')!
    const strict = { ...fhir, id: '@acme/capabilities-fhir-strict' } as Statement
    const p0 = createProject({ id: 'p', title: 'P' })
    let set = withStatement(statementSet(p0), fhir, { source: 'npm' }, false)
    set = withStatement(set, strict, { source: 'file' }, false)
    let p: Project = { ...p0, capabilities: set.entries, capabilityFiles: set.files }
    p = apply(p, 'FHIRStrategy', true)
    expect(activeIds(p).sort()).toEqual([
      '@acme/capabilities-fhir-strict',
      '@tricc/capabilities-fhir',
    ])
    p = apply(p, 'FHIRStrategy', false)
    expect(activeIds(p)).toEqual([])
  })

  it('keeps names it does not know and the order of the others', () => {
    const p = {
      ...createProject({ id: 'p', title: 'P' }),
      outputStrategies: ['AcmeStrategy', 'XLSFormCHTStrategy'],
    }
    expect(tickOutput(p, 'FHIRStrategy', true).outputStrategies).toEqual([
      'AcmeStrategy',
      'XLSFormCHTStrategy',
      'FHIRStrategy',
    ])
    expect(tickOutput(p, 'XLSFormCHTStrategy', false).outputStrategies).toEqual(['AcmeStrategy'])
  })
})
