import fs from 'node:fs'
import { createRequire } from 'node:module'
import { beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createProject,
  createTriccRuntime,
  type CapabilityRegistry,
  type CapabilityRegistryFactory,
  type OpenProject,
  type Statement,
} from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { ProjectOverview } from './Overview.js'

/** The statements tricc publishes (`@tricc/capabilities-*`, devDependencies), read fresh. */
const require = createRequire(import.meta.url)
const STATEMENTS = {
  xlsform: require.resolve('@tricc/capabilities-xlsform/statement.json'),
  'xlsform-cdss': require.resolve('@tricc/capabilities-xlsform-cdss/statement.json'),
  fhir: require.resolve('@tricc/capabilities-fhir/statement.json'),
}
const fixture = (name: keyof typeof STATEMENTS): Statement =>
  JSON.parse(fs.readFileSync(STATEMENTS[name], 'utf8'))
/** A FHIR version newer than the installed statement, whatever that is. */
const FHIR_NEXT = ((v: string) => {
  const [major, minor] = v.split('.').map(Number)
  return `${major}.${minor! + 1}.0`
})(fixture('fhir').version)

/** A registry in memory: the published statements, by package and version. Never the network. */
function mockRegistry(calls: string[]): CapabilityRegistryFactory {
  const xlsform = fixture('xlsform')
  const cdss = fixture('xlsform-cdss')
  const fhir = fixture('fhir')
  const fhirNext: Statement = {
    ...fhir,
    version: FHIR_NEXT,
    operators: { ...fhir.operators, MAX: ['inline', 'library'] },
  }
  const published: Record<string, Statement[]> = {
    [xlsform.id]: [xlsform],
    [cdss.id]: [cdss],
    [fhir.id]: [fhir, fhirNext],
  }
  return (source, token) => {
    calls.push(`${source}${token ? `:${token}` : ''}`)
    const registry: CapabilityRegistry = {
      source,
      url: source === 'github' ? 'https://npm.pkg.github.com' : 'https://registry.npmjs.org',
      list: async () =>
        Object.values(published).map((versions) => ({
          package: versions[0]!.id,
          version: versions[0]!.version,
        })),
      versions: async (pkg) => (published[pkg] ?? []).map((s) => s.version),
      fetchStatement: async (pkg, version) => {
        const s = published[pkg]?.find((v) => v.version === version)
        if (!s) throw new Error(`${pkg}@${version} not found`)
        return s
      },
    }
    return registry
  }
}

async function harness(
  calls: string[] | undefined,
): Promise<{ runtime: ReturnType<typeof createTriccRuntime>; open: OpenProject }> {
  const runtime = createTriccRuntime({
    ...memoryAdapters({
      persistence: new MemoryPersistence(),
      catalog: new MemoryCatalog(),
      identity: new MemoryIdentity(),
    }),
    // no registry (a deployment without one, dt-test) when calls is undefined
    ...(calls ? { capabilityRegistry: mockRegistry(calls) } : {}),
  })
  const project = createProject({ id: 'p', title: 'P' })
  const open = await runtime.create('P', project)
  return { runtime, open }
}

beforeEach(cleanup)

async function openOutputs(calls: string[] | undefined) {
  const user = userEvent.setup()
  const h = await harness(calls)
  render(
    <TriccRuntimeProvider runtime={h.runtime}>
      <OpenProjectProvider project={h.open}>
        <ProjectOverview />
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
  await user.click(screen.getByTestId('tab-outputs'))
  return { user, h, project: () => h.open.document.snapshot() }
}

const activeIds = (p: { capabilities?: { package: string; active: boolean }[] }) =>
  (p.capabilities ?? []).filter((c) => c.active).map((c) => c.package)

describe('Export to (feature/20261217-output-strategies.md)', () => {
  it('with no registry, lists the bundled outputs, none ticked', async () => {
    await openOutputs(undefined)
    const list = screen.getByTestId('export-targets')
    for (const strategy of [
      'FHIRStrategy',
      'OpenSRPStrategy',
      'XLSFormCHTStrategy',
      'XLSFormCHTHFStrategy',
    ])
      expect(within(list).getByTestId(`output-tick-${strategy}`)).not.toBeChecked()
    expect(within(list).getByText('CHT health facility')).toBeInTheDocument()
    expect(screen.getByTestId('capabilities-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('capability-list')).toBeNull()
  })

  it('ticking two outputs writes both and activates their statements; unticking deactivates', async () => {
    const { user, project } = await openOutputs(undefined)
    await user.click(screen.getByTestId('output-tick-OpenSRPStrategy'))
    await user.click(screen.getByTestId('output-tick-XLSFormCHTStrategy'))
    expect(project().outputStrategies).toEqual(['OpenSRPStrategy', 'XLSFormCHTStrategy'])
    expect(activeIds(project()).sort()).toEqual([
      '@tricc/capabilities-opensrp',
      '@tricc/capabilities-xlsform-cht',
    ])
    expect(screen.getByTestId('output-tick-OpenSRPStrategy')).toBeChecked()
    expect(screen.getByTestId('tab-outputs')).toHaveTextContent('2')

    await user.click(screen.getByTestId('output-tick-OpenSRPStrategy'))
    expect(project().outputStrategies).toEqual(['XLSFormCHTStrategy'])
    expect(activeIds(project())).toEqual(['@tricc/capabilities-xlsform-cht'])
    await user.click(screen.getByTestId('output-tick-XLSFormCHTStrategy'))
    expect(project().outputStrategies).toEqual([])
    expect(screen.getByTestId('capabilities-empty')).toHaveTextContent('needs an output (-O)')
  })
})

describe('the Outputs tab', () => {
  it('lists the published statements for a new project, adds one with its parent, activates it by ticking and removes', async () => {
    const user = userEvent.setup()
    const calls: string[] = []
    const h = await harness(calls)
    render(
      <TriccRuntimeProvider runtime={h.runtime}>
        <OpenProjectProvider project={h.open}>
          <ProjectOverview />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    await user.click(screen.getByTestId('tab-outputs'))
    expect(screen.getByTestId('capabilities-empty')).toBeInTheDocument()
    const published = await screen.findByTestId('capability-published')
    expect(within(published).getByText('@tricc/capabilities-fhir')).toBeInTheDocument()

    await user.click(screen.getByTestId('capability-add-@tricc/capabilities-xlsform-cdss'))
    await screen.findByTestId('capability-remove-@tricc/capabilities-xlsform-cdss')
    const project = () => h.open.document.snapshot()
    // not active: its output is not ticked
    expect(project().capabilities!.map((c) => [c.package, c.active, c.source])).toEqual([
      ['@tricc/capabilities-xlsform-cdss', false, 'npm'],
      ['@tricc/capabilities-xlsform', false, 'npm'],
    ])
    expect(Object.keys(project().capabilityFiles!)).toEqual([
      `capabilities/@tricc/capabilities-xlsform-cdss@${fixture('xlsform-cdss').version}.json`,
      `capabilities/@tricc/capabilities-xlsform@${fixture('xlsform').version}.json`,
    ])

    await user.click(screen.getByTestId('output-tick-XLSFormStrategy'))
    expect(
      project().capabilities!.find((c) => c.package === '@tricc/capabilities-xlsform')!.active,
    ).toBe(true)
    expect(project().outputStrategies).toEqual(['XLSFormStrategy'])

    await user.click(screen.getByTestId('capability-remove-@tricc/capabilities-xlsform-cdss'))
    expect(project().capabilities!.map((c) => c.package)).toEqual(['@tricc/capabilities-xlsform'])
    expect(calls.every((c) => c === 'npm')).toBe(true)
  })

  it('updates a statement after showing what changes', async () => {
    const user = userEvent.setup()
    const h = await harness([])
    render(
      <TriccRuntimeProvider runtime={h.runtime}>
        <OpenProjectProvider project={h.open}>
          <ProjectOverview />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    await user.click(screen.getByTestId('tab-outputs'))
    await user.click(screen.getByTestId('output-tick-FHIRStrategy'))
    await user.click(await screen.findByTestId('capability-update-@tricc/capabilities-fhir'))
    const changes = await screen.findByTestId('capability-changes')
    expect(changes).toHaveTextContent('added: MAX:inline')
    await user.click(screen.getByTestId('capability-apply'))
    await waitFor(() =>
      expect(h.open.document.snapshot().capabilities![0]).toMatchObject({
        version: FHIR_NEXT,
        active: true,
      }),
    )
  })

  it('uploads a statement file and asks for its parent when the editor does not ship it', async () => {
    const user = userEvent.setup()
    const h = await harness([])
    render(
      <TriccRuntimeProvider runtime={h.runtime}>
        <OpenProjectProvider project={h.open}>
          <ProjectOverview />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    await user.click(screen.getByTestId('tab-outputs'))
    const acme: Statement = {
      ...fixture('xlsform-cdss'),
      id: '@acme/capabilities-forms',
      extends: { package: '@acme/capabilities-base', version: '^1.0.0' },
    }
    const file = new File([JSON.stringify(acme)], 'statement.json', {
      type: 'application/json',
    })
    await user.upload(screen.getByTestId('capability-file'), file)
    expect(await screen.findByTestId('capability-message')).toHaveTextContent(
      'extends @acme/capabilities-base: load it too',
    )
    // not active: its output (CDSS) is not ticked
    expect(h.open.document.snapshot().capabilities![0]).toMatchObject({
      source: 'file',
      active: false,
    })

    const bad = new File(['{"id": "x"}'], 'bad.json', { type: 'application/json' })
    await user.upload(screen.getByTestId('capability-file'), bad)
    expect(await screen.findByTestId('capability-message')).toHaveTextContent(
      'bad.json is not a capability statement',
    )
  })

  it("shows a statement's own problems beside it, with tricc's messages (W_CAPABILITY_LANG, E_CAPABILITY_EXTENDS)", async () => {
    const user = userEvent.setup()
    const h = await harness([])
    render(
      <TriccRuntimeProvider runtime={h.runtime}>
        <OpenProjectProvider project={h.open}>
          <ProjectOverview />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    await user.click(screen.getByTestId('tab-outputs'))
    // CDSS's parent (plain XLSForm) is not loaded: it comes from the statement the editor ships
    const newer: Statement = { ...fixture('xlsform-cdss'), lang: '^99.0.0' }
    await user.upload(
      screen.getByTestId('capability-file'),
      new File([JSON.stringify(newer)], 'cdss.json', { type: 'application/json' }),
    )
    await user.click(await screen.findByTestId('output-tick-XLSFormCDSSStrategy'))
    const item = screen.getByTestId('capability-@tricc/capabilities-xlsform-cdss')
    const problems = within(item).getByTestId('capability-problems')
    expect(problems.querySelector('[data-rule="capability.lang"]')).toHaveTextContent(
      'names operators and functions of @tricc/lang ^99.0.0',
    )
    expect(problems.querySelector('[data-rule="capability.extends"]')).toBeNull()
  })
})
