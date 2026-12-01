import { beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  calculateCodeSystem,
  createProject,
  createTriccRuntime,
  LOGIC_LIBRARY,
  projectFunctions,
  type OpenProject,
  type Project,
  type TriccRuntime,
} from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { TriccRuntimeProvider } from '../runtime/context.js'
import { ProjectWorkspace } from '../project/ProjectWorkspace.js'

/** The Logic tab and the function page (feature/20261201-calculate-functions.md §3, phase 2). */

const DD = 'https://tricc.org/CodeSystem/test-guideline'
const RET = `${DD}-retrieve`

export function seed(): Project {
  const project = createProject({ id: 'test-guideline', title: 'Test guideline' })
  project.codeSystems[DD] = {
    id: 'test-guideline',
    url: DD,
    status: 'draft',
    content: 'complete',
    conceptOrder: ['weight', 'age_years'],
    concepts: {
      weight: { system: DD, code: 'weight', display: 'Weight', designations: [] },
      age_years: { system: DD, code: 'age_years', display: 'Age (years)', designations: [] },
    },
  }
  project.codeSystems[RET] = {
    id: 'test-guideline-retrieve',
    url: RET,
    meta: {
      tag: [{ system: 'http://tricc.org/fhir/CodeSystem/codesystem-role', code: 'retrieve' }],
    },
    status: 'draft',
    content: 'complete',
    conceptOrder: ['#age_years'],
    concepts: {
      '#age_years': {
        system: RET,
        code: '#age_years',
        display: 'Age in years',
        designations: [],
        retrieval: { context: 'patient', function: 'AgeInYears' },
      },
    },
  }
  project.defaultCodeSystem = DD
  project.libraries = {
    helpers:
      "library Helpers version '1.0.0'\n\n// kept as written\ndefine function Twice(x Decimal) returns Decimal:\n  x * 2\n",
  }
  project.activities['triage'] = {
    id: 'triage',
    title: { en: 'Triage' },
    nodeOrder: ['s', 'w', 'c'],
    edgeOrder: ['e1', 'e2'],
    nodes: {
      s: { id: 's', type: 'activity_start', name: 'triage', ui: { x: 0, y: 0 } },
      w: { id: 'w', type: 'decimal', name: 'weight', ui: { x: 0, y: 100 } },
      c: {
        id: 'c',
        type: 'calculate',
        name: 'double_weight',
        calculate: { expression: 'Twice("weight")' },
        ui: { x: 0, y: 200 },
      },
    },
    edges: {
      e1: { id: 'e1', source: 's', target: 'w' },
      e2: { id: 'e2', source: 'w', target: 'c' },
    },
  }
  return project
}

export interface Harness {
  runtime: TriccRuntime
  open: OpenProject
}

export async function harness(project = seed()): Promise<Harness> {
  const runtime = createTriccRuntime(
    memoryAdapters({
      persistence: new MemoryPersistence(),
      catalog: new MemoryCatalog(),
      identity: new MemoryIdentity(),
    }),
  )
  const open = await runtime.create('Test guideline', project)
  return { runtime, open }
}

export function renderWorkspace(h: Harness) {
  return render(
    <TriccRuntimeProvider runtime={h.runtime}>
      <ProjectWorkspace
        project={h.open}
        frame={({ crumbs, body }) => (
          <div>
            <header>{crumbs}</header>
            <main>{body}</main>
          </div>
        )}
      />
    </TriccRuntimeProvider>,
  )
}

const snapshot = (h: Harness) => h.open.document.snapshot()

beforeEach(cleanup)

describe('the Logic tab', () => {
  it('lists functions and retrievals; the Dictionary tab no longer lists retrievals', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)

    await user.click(screen.getByTestId('tab-dictionary'))
    const dictionaries = screen.getByTestId('dictionary-list')
    expect(within(dictionaries).queryByTestId('nav-dictionary-test-guideline-retrieve')).toBeNull()
    expect(within(dictionaries).getByTestId('nav-dictionary-test-guideline')).toBeInTheDocument()

    await user.click(screen.getByTestId('tab-logic'))
    expect(screen.getByTestId('logic-view')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('Logic')
    expect(screen.getByTestId('tab-logic-count')).toHaveTextContent('2')
    expect(screen.getByTestId('nav-function-Twice')).toBeInTheDocument()
    expect(screen.getByTestId('nav-retrieval-#age_years')).toBeInTheDocument()
    expect(screen.getByTestId('function-row-Twice')).toHaveTextContent('helpers')
    expect(screen.getByTestId('function-row-Twice')).toHaveTextContent('1')
    expect(screen.getByTestId('retrieval-row-#age_years')).toHaveTextContent('Age in years')

    await user.type(screen.getByTestId('logic-function-filter'), 'zzz')
    expect(screen.queryByTestId('nav-function-Twice')).toBeNull()

    // A retrieval opens in the same form as before.
    await user.click(screen.getByTestId('nav-retrieval-#age_years'))
    expect(screen.getByTestId('concept-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('retrieval-context')).toBeInTheDocument()
  })

  it('opens a library as text', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await user.click(screen.getByTestId('tab-logic'))
    await user.click(screen.getByTestId('nav-library-helpers'))
    expect(screen.getByTestId('library-text-view')).toHaveTextContent('Library Helpers')
    expect(screen.getByTestId('crumb-logic')).toBeInTheDocument()
  })
})

describe('the function page', () => {
  it('creates a function with parameters, a fallback, retrievals and a body', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await user.click(screen.getByTestId('tab-logic'))
    await user.click(screen.getByTestId('function-add'))
    expect(screen.getByTestId('function-view')).toHaveTextContent('New function')

    await user.type(screen.getByTestId('function-code'), 'IsAdult')
    await user.type(screen.getByTestId('function-label'), 'is adult')
    await user.click(screen.getByTestId('function-param-add'))
    const name = screen.getByTestId('function-param-0-name')
    await user.clear(name)
    await user.type(name, 'age')
    await user.type(screen.getByTestId('function-param-0-fallback-pick'), 'age_y')
    await user.click(screen.getByTestId('function-param-0-fallback-pick-option-age_years'))
    expect(screen.getByTestId('function-param-0-fallback')).toHaveTextContent('age_years')
    await user.type(screen.getByTestId('function-param-0-retrieval-pick'), 'age')
    await user.click(screen.getByTestId('function-param-0-retrieval-pick-option-#age_years'))
    expect(screen.getByTestId('function-param-0-retrieval-#age_years')).toBeInTheDocument()

    // The body: a parameter and a call to another function. The parameter is offered.
    await user.click(screen.getByTestId('function-body-insert'))
    expect(screen.getByTestId('function-body-insert-parameter-age')).toBeInTheDocument()
    await user.click(screen.getByTestId('function-body-insert-parameter-age'))
    await user.type(screen.getByTestId('function-body'), ' >= Twice(9)')
    await user.click(screen.getByTestId('function-save'))

    const project = snapshot(h)
    expect(project.libraries[LOGIC_LIBRARY]).toBe(
      "library Logic version '1.0.0'\n\n/*\n * @param.age: fallback=age_years retrievals=#age_years\n */\ndefine function IsAdult(age Decimal) returns Boolean:\n  age >= Twice(9)\n",
    )
    expect(calculateCodeSystem(project)?.concepts['IsAdult']).toMatchObject({
      display: 'is adult',
      dataType: 'boolean',
    })
    expect(screen.getByTestId('function-view')).toHaveTextContent('Function IsAdult')
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('IsAdult')
    // The other library is unchanged.
    expect(project.libraries['helpers']).toBe(seed().libraries['helpers'])
  })

  it('edits a function of another library in place and lists where it is called', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await user.click(screen.getByTestId('tab-logic'))
    await user.click(screen.getByTestId('nav-function-Twice'))
    expect(screen.getByTestId('function-library')).toHaveTextContent('helpers')
    expect(screen.getByTestId('function-called-node-c')).toHaveTextContent('double_weight')

    await user.click(screen.getByTestId('function-body-edit'))
    const body = screen.getByTestId('function-body')
    await user.clear(body)
    await user.type(body, 'x + x')
    await user.click(screen.getByTestId('function-save'))

    const project = snapshot(h)
    expect(project.libraries['helpers']).toBe(
      "library Helpers version '1.0.0'\n\n// kept as written\ndefine function Twice(x Decimal) returns Decimal:\n  x + x\n",
    )
    expect(project.libraries[LOGIC_LIBRARY]).toBeUndefined()
    expect(projectFunctions(project).map((f) => f.code)).toEqual(['Twice'])
  })

  it('shows the problems of the draft and keeps Save off on a bad name', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await user.click(screen.getByTestId('tab-logic'))
    await user.click(screen.getByTestId('function-add'))
    await user.type(screen.getByTestId('function-code'), 'Twice')
    expect(screen.getByTestId('function-save')).toBeDisabled()
    expect(screen.getByTestId('function-body-lint')).toHaveTextContent('already a function Twice')
    await user.clear(screen.getByTestId('function-code'))
    await user.type(screen.getByTestId('function-code'), 'Loop')
    await user.type(screen.getByTestId('function-body'), 'Loop(1)')
    expect(screen.getByTestId('function-body-lint')).toHaveTextContent('calls itself (Loop > Loop)')
  })
})
