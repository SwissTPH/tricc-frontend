import { beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
  validateProject,
} from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { TriccRuntimeProvider } from '../runtime/context.js'
import { ProjectWorkspace } from '../project/ProjectWorkspace.js'
import { retrievalReads } from '../terminology/DictionaryView.js'
import { clearCql, cqlText, selectCql, typeCql } from '../cql/testing.js'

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

/** The Logic tab, then one of its three lists. */
async function openLogicList(
  user: ReturnType<typeof userEvent.setup>,
  list: 'tables' | 'functions' | 'retrievals',
) {
  await user.click(screen.getByTestId('tab-logic'))
  await user.click(screen.getByTestId(`nav-logic-${list}`))
}

describe('the Logic tab', () => {
  it('lists Tables, Functions and Retrievals with counts, each opening its list; no Tables tab', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.decisionTables = {
      t: {
        id: 't',
        hitPolicy: 'first',
        inputs: [{ name: 'age', type: 'integer', concept: 'age_years' }],
        outputs: [{ name: 'band', type: 'string' }],
        rules: [['>= 18', 'adult']],
      },
    }
    const h = await harness(project)
    renderWorkspace(h)
    expect(screen.queryByTestId('tab-tables')).toBeNull()

    await user.click(screen.getByTestId('tab-dictionary'))
    const dictionaries = screen.getByTestId('dictionary-list')
    expect(within(dictionaries).queryByTestId('nav-dictionary-test-guideline-retrieve')).toBeNull()
    expect(within(dictionaries).getByTestId('nav-dictionary-test-guideline')).toBeInTheDocument()

    await user.click(screen.getByTestId('tab-logic'))
    expect(screen.getByTestId('tab-logic-count')).toHaveTextContent('3')
    const entries = within(screen.getByTestId('logic-list')).getAllByRole('button')
    expect(entries.map((e) => e.getAttribute('data-testid'))).toEqual([
      'nav-logic-tables',
      'nav-logic-functions',
      'nav-logic-retrievals',
    ])
    expect(screen.getByTestId('nav-logic-tables-count')).toHaveTextContent('1')
    expect(screen.getByTestId('nav-logic-functions-count')).toHaveTextContent('1')
    expect(screen.getByTestId('nav-logic-retrievals-count')).toHaveTextContent('1')
    // The tab opens the first list.
    expect(screen.getByTestId('tables-list')).toBeInTheDocument()
    expect(screen.getByTestId('nav-logic-tables')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('Tables')

    await user.click(screen.getByTestId('nav-logic-functions'))
    expect(screen.getByTestId('logic-view')).toHaveAttribute('data-list', 'functions')
    expect(screen.getByTestId('nav-logic-functions')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('nav-logic-tables')).toHaveAttribute('aria-current', 'false')
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('Functions')
    const twice = screen.getByTestId('function-row-Twice')
    expect(twice).toHaveTextContent('x')
    expect(twice).toHaveTextContent('Decimal')
    expect(twice).toHaveTextContent('1')
    expect(screen.getByTestId('logic-library-helpers')).toBeInTheDocument()
    await user.type(screen.getByTestId('function-search'), 'zzz')
    expect(screen.queryByTestId('function-row-Twice')).toBeNull()
    expect(screen.getByTestId('no-functions')).toHaveTextContent('No function matches')

    await user.click(screen.getByTestId('nav-logic-retrievals'))
    expect(screen.getByTestId('logic-view')).toHaveAttribute('data-list', 'retrievals')
    const row = screen.getByTestId('retrieval-row-#age_years')
    // Code, label, what it reads (the dictionary's one-liner), uses.
    expect([...row.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      '#age_years',
      'Age in years',
      retrievalReads({ context: 'patient', function: 'AgeInYears' }),
      '—',
    ])
    expect(screen.getByTestId('logic-library-helpers')).toBeInTheDocument()

    // A retrieval opens in the same form as before, with the keyboard too.
    screen.getByTestId('retrieval-row-#age_years').focus()
    await user.keyboard('{Enter}')
    expect(screen.getByTestId('concept-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('retrieval-context')).toBeInTheDocument()
  })

  it('opens a library as text from the Functions list', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await openLogicList(user, 'functions')
    await user.click(screen.getByTestId('logic-library-helpers'))
    expect(screen.getByTestId('library-text-view')).toHaveTextContent('Library Helpers')
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('helpers')
    await user.click(screen.getByTestId('crumb-logic-functions'))
    expect(screen.getByTestId('function-row-Twice')).toBeInTheDocument()
  })
})

describe('the function page', () => {
  it('creates a function with parameters, a fallback, retrievals and a body', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await openLogicList(user, 'functions')
    await user.click(screen.getByTestId('function-add'))
    expect(screen.getByTestId('function-view')).toHaveTextContent('New function')

    await user.type(screen.getByTestId('function-code'), 'IsAdult')
    await user.type(screen.getByTestId('function-label'), 'is adult')
    await user.click(screen.getByTestId('function-param-add'))
    const name = screen.getByTestId('function-param-0-name')
    await user.clear(name)
    await user.type(name, 'age')
    await user.type(screen.getByTestId('function-param-0-fallback-pick'), 'age_y')
    await user.click(screen.getByTestId(`function-param-0-fallback-pick-option-${DD}|age_years`))
    expect(screen.getByTestId('function-param-0-fallback')).toHaveTextContent('age_years')
    await user.type(screen.getByTestId('function-param-0-retrieval-pick'), 'age')
    await user.click(screen.getByTestId('function-param-0-retrieval-pick-option-#age_years'))
    expect(screen.getByTestId('function-param-0-retrieval-#age_years')).toBeInTheDocument()

    // The body: a parameter and a call to another function. The parameter is offered.
    await user.click(screen.getByTestId('function-body-insert'))
    expect(screen.getByTestId('function-body-insert-parameter-age')).toBeInTheDocument()
    await user.click(screen.getByTestId('function-body-insert-parameter-age'))
    typeCql(screen.getByTestId('function-body'), ' >= Twice(9)')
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

  it('writes system|code for a fallback the code alone could not name', async () => {
    const user = userEvent.setup()
    const project = seed()
    const other = 'https://tricc.org/CodeSystem/anthro'
    project.codeSystems[other] = {
      id: 'anthro',
      url: other,
      status: 'draft',
      content: 'complete',
      conceptOrder: ['muac', 'weight'],
      concepts: {
        muac: { system: other, code: 'muac', display: 'MUAC', designations: [] },
        weight: { system: other, code: 'weight', display: 'Weight (anthro)', designations: [] },
      },
    }
    const h = await harness(project)
    renderWorkspace(h)
    await openLogicList(user, 'functions')
    await user.click(screen.getByTestId('function-add'))
    await user.type(screen.getByTestId('function-code'), 'Small')
    for (const [i, pick, option] of [
      [0, 'MUAC', `${other}|muac`],
      [1, 'Weight (anthro)', `${other}|weight`],
      [2, 'Age (years)', `${DD}|age_years`],
    ] as const) {
      await user.click(screen.getByTestId('function-param-add'))
      const name = screen.getByTestId(`function-param-${i}-name`)
      await user.clear(name)
      await user.type(name, `p${i}`)
      await user.type(screen.getByTestId(`function-param-${i}-fallback-pick`), pick)
      await user.click(screen.getByTestId(`function-param-${i}-fallback-pick-option-${option}`))
    }
    expect(screen.getByTestId('function-param-0-fallback')).toHaveTextContent(`MUAC ${other}|muac`)
    await user.click(screen.getByTestId('function-save'))
    // muac is only in a dictionary that is neither the default nor the calculate one; weight is
    // in two dictionaries; age_years only in the default one.
    expect(snapshot(h).libraries[LOGIC_LIBRARY]).toContain(
      ` * @param.p0: fallback=${other}|muac\n * @param.p1: fallback=${other}|weight\n * @param.p2: fallback=age_years\n`,
    )
    expect(validateProject(snapshot(h)).filter((i) => i.rule.startsWith('E_PARAM'))).toEqual([])
  })

  it('edits a function of another library in place and lists where it is called', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await openLogicList(user, 'functions')
    await user.click(screen.getByTestId('function-row-Twice'))
    expect(screen.getByTestId('function-library')).toHaveTextContent('helpers')
    expect(screen.getByTestId('function-called-node-c')).toHaveTextContent('double_weight')

    await user.click(screen.getByTestId('function-body-edit'))
    const body = screen.getByTestId('function-body')
    clearCql(body)
    typeCql(body, 'x + x')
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
    await openLogicList(user, 'functions')
    await user.click(screen.getByTestId('function-add'))
    await user.type(screen.getByTestId('function-code'), 'Twice')
    expect(screen.getByTestId('function-save')).toBeDisabled()
    expect(screen.getByTestId('function-body-problem')).toHaveAttribute(
      'title',
      expect.stringContaining('already a function Twice'),
    )
    await user.clear(screen.getByTestId('function-code'))
    await user.type(screen.getByTestId('function-code'), 'Loop')
    typeCql(screen.getByTestId('function-body'), 'Loop(1)')
    expect(screen.getByTestId('function-body-problem')).toHaveAttribute(
      'title',
      expect.stringContaining('calls itself (Loop > Loop)'),
    )
  })
})

describe('calls in the CQL editor (phase 3)', () => {
  /** The seed with IsAdult in the logic library, labelled, and a calculate that calls it. */
  function withIsAdult(): Project {
    const project = seed()
    project.libraries[LOGIC_LIBRARY] = `library Logic version '1.0.0'

/*
 * @param.age: fallback=age_years retrievals=#age_years
 */
define function IsAdult(age Integer, declared Boolean) returns Boolean:
  Coalesce(declared, age >= Twice(9))
`
    const calc = `${DD}-calculate`
    project.codeSystems[calc] = {
      id: 'test-guideline-calculate',
      url: calc,
      meta: {
        tag: [{ system: 'http://tricc.org/fhir/CodeSystem/codesystem-role', code: 'calculate' }],
      },
      status: 'draft',
      content: 'complete',
      conceptOrder: ['IsAdult'],
      concepts: {
        IsAdult: {
          system: calc,
          code: 'IsAdult',
          display: 'is adult',
          designations: [],
          dataType: 'boolean',
        },
      },
    }
    project.activities['triage']!.nodes['c']!.calculate = {
      expression: 'IsAdult(Tuple{ declared: null })',
    }
    return project
  }

  it('labels a call, shows where each value comes from, and opens the function', async () => {
    const user = userEvent.setup()
    const h = await harness(withIsAdult())
    renderWorkspace(h)
    await openLogicList(user, 'functions')
    await user.click(screen.getByTestId('function-row-Twice'))
    // "Called in" counts the call from a function body.
    expect(screen.getByTestId('function-called-function-IsAdult')).toBeInTheDocument()
    await user.click(screen.getByTestId('function-called-function-IsAdult'))
    expect(screen.getByTestId('function-view')).toHaveTextContent('Function IsAdult')

    // The body shows the call to Twice by label; its card opens Twice.
    const display = screen.getByTestId('function-body-display')
    const call = within(display).getByText('Twice')
    expect(call).toHaveAttribute('data-function', 'Twice')
    const index = call.getAttribute('data-testid')!.replace('function-body-call-', '')
    await user.click(screen.getByTestId(`function-body-call-about-${index}`))
    expect(screen.getByTestId('function-body-call-row-x')).toHaveTextContent('given — 9')
    await user.click(screen.getByTestId(`function-body-open-function-${index}`))
    expect(screen.getByTestId('function-view')).toHaveTextContent('Function Twice')
  })

  it('shows the binding plan of a call in a calculate', async () => {
    const user = userEvent.setup()
    const h = await harness(withIsAdult())
    renderWorkspace(h)
    await user.click(screen.getByTestId('tab-activities'))
    await user.click(screen.getByTestId('library-card-triage'))
    fireEvent.click(await screen.findByTestId('node-c'))
    const field = await screen.findByTestId('field-calculate-display')
    const call = within(field).getByText('is adult')
    const index = call.getAttribute('data-testid')!.replace('field-calculate-call-', '')
    await user.click(screen.getByTestId(`field-calculate-call-about-${index}`))
    expect(screen.getByTestId('field-calculate-call-row-age')).toHaveTextContent(
      'left out — the latest Age (years) (age_years), else what an earlier call passed, else the record (#age_years), else no value',
    )
    expect(screen.getByTestId('field-calculate-call-row-declared')).toHaveTextContent(
      'no value (null)',
    )
    await user.click(screen.getByTestId(`field-calculate-open-function-${index}`))
    expect(screen.getByTestId('function-view')).toHaveTextContent('Function IsAdult')
  })

  /** The seed with a table `t` and a calculate that calls it with `expression`. */
  function withTableCall(expression: string): Project {
    const project = seed()
    project.decisionTables = {
      t: {
        id: 't',
        title: 'Age band',
        hitPolicy: 'first',
        inputs: [
          { name: 'age', type: 'integer', concept: 'age_years', retrievals: ['#age_years'] },
          { name: 'w', type: 'decimal', concept: 'weight' },
          { name: 'flag', type: 'boolean', concept: 'weight' },
        ],
        outputs: [{ name: 'band', type: 'string' }],
        rules: [['>= 18', '-', '-', 'adult']],
      },
    }
    project.activities['triage']!.nodes['c']!.calculate = { expression }
    return project
  }

  async function openCalculate(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByTestId('tab-activities'))
    await user.click(screen.getByTestId('library-card-triage'))
    fireEvent.click(await screen.findByTestId('node-c'))
    return screen.findByTestId('field-calculate-display')
  }

  it('shows where each table input comes from in a table call, and opens the table', async () => {
    const user = userEvent.setup()
    const h = await harness(withTableCall(`DMN('t', Tuple{ w: "weight", flag: null })`))
    renderWorkspace(h)
    const field = await openCalculate(user)
    const ref = within(field).getByText('Age band')
    expect(ref).toHaveAttribute('data-table', 't')
    const index = ref.getAttribute('data-testid')!.replace('field-calculate-table-ref-', '')
    await user.click(screen.getByTestId(`field-calculate-table-about-${index}`))
    const card = screen.getByTestId(`field-calculate-table-card-${index}`)
    expect(card).toHaveTextContent(`DMN('t', age, w, flag)`)
    expect(screen.getByTestId('field-calculate-table-row-age')).toHaveTextContent(
      'left out — the latest Age (years) (age_years), else what an earlier call passed, else the record (#age_years), else no value',
    )
    expect(screen.getByTestId('field-calculate-table-row-w')).toHaveTextContent('given — "weight"')
    expect(screen.getByTestId('field-calculate-table-row-flag')).toHaveTextContent(
      'no value (null)',
    )
    await user.click(screen.getByTestId(`field-calculate-open-table-${index}`))
    // Logic › Tables › t, as a row of the Tables list opens it.
    expect(screen.getByTestId('table-editor')).toHaveTextContent(`DMN('t', age, w, flag)`)
    expect(screen.getByTestId('crumb-logic-tables')).toBeInTheDocument()
    expect(screen.getByTestId('nav-logic-tables')).toHaveAttribute('aria-current')
  })

  it('opens the table from the signature of the call being edited', async () => {
    const user = userEvent.setup()
    const h = await harness(withTableCall(`DMN('t', 12)`))
    renderWorkspace(h)
    await openCalculate(user)
    fireEvent.click(screen.getByTestId('field-calculate-edit'))
    selectCql(screen.getByTestId('field-calculate'), 10)
    expect(screen.getByTestId('field-calculate-signature')).toHaveTextContent("DMN('t'")
    await user.click(screen.getByTestId('field-calculate-open-table'))
    expect(screen.getByTestId('table-editor')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-logic-tables')).toBeInTheDocument()
  })

  it('gives an unknown table no card and no link; its error stays', async () => {
    const user = userEvent.setup()
    const h = await harness(withTableCall(`DMN('nope', 12)`))
    renderWorkspace(h)
    const field = await openCalculate(user)
    const ref = within(field).getByText('nope')
    const index = ref.getAttribute('data-testid')!.replace('field-calculate-table-ref-', '')
    expect(screen.queryByTestId(`field-calculate-table-about-${index}`)).toBeNull()
    expect(screen.queryByTestId(`field-calculate-open-table-${index}`)).toBeNull()
    expect(screen.getByTestId('field-calculate-lint')).toHaveTextContent('nope')
  })

  it('offers project functions in Insert and completion, not the function itself in its body', async () => {
    const user = userEvent.setup()
    const h = await harness(withIsAdult())
    renderWorkspace(h)
    await openLogicList(user, 'functions')
    await user.click(screen.getByTestId('function-row-Twice'))
    await user.click(screen.getByTestId('function-body-edit'))
    await user.click(screen.getByTestId('function-body-insert'))
    // Twice is the function itself, and IsAdult calls it: neither is offered.
    expect(screen.queryByTestId('function-body-insert-project-function-Twice')).toBeNull()
    expect(screen.queryByTestId('function-body-insert-project-function-IsAdult')).toBeNull()
    expect(screen.getByTestId('function-body-insert-parameter-x')).toBeInTheDocument()

    await user.click(screen.getByTestId('crumb-logic-functions'))
    await user.click(screen.getByTestId('function-row-IsAdult'))
    await user.click(screen.getByTestId('function-body-edit'))
    await user.click(screen.getByTestId('function-body-insert'))
    await user.click(screen.getByTestId('function-body-insert-project-function-Twice'))
    expect(cqlText(screen.getByTestId('function-body'))).toContain('Twice(x)')
    const body = screen.getByTestId('function-body')
    clearCql(body)
    typeCql(body, 'Twi')
    expect(screen.getByTestId('function-body-complete-fn-Twice')).toBeInTheDocument()
  })

  it('lists retrievals on a table input next to its concept', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.decisionTables = {
      t: {
        id: 't',
        hitPolicy: 'first',
        inputs: [{ name: 'age', type: 'integer', concept: 'age_years' }],
        outputs: [{ name: 'band', type: 'string' }],
        rules: [['>= 18', 'adult']],
      },
    }
    const h = await harness(project)
    renderWorkspace(h)
    await openLogicList(user, 'tables')
    await user.click(await screen.findByTestId('table-row-t'))
    await user.type(screen.getByTestId('table-input-0-retrieval-search'), 'age')
    await user.click(screen.getByTestId('table-input-0-retrieval-search-option-#age_years'))
    expect(snapshot(h).decisionTables?.['t']?.inputs[0]?.retrievals).toEqual(['#age_years'])
    expect(screen.getByTestId('table-input-0-retrieval-#age_years')).toBeInTheDocument()
  })
})

describe('retrievals in the logic library (phase 4)', () => {
  it('creates a retrieval on the Logic tab, stored in the logic library with its label', async () => {
    const user = userEvent.setup()
    const project = seed()
    delete project.codeSystems[RET]
    const h = await harness(project)
    renderWorkspace(h)
    await openLogicList(user, 'retrievals')
    await user.click(screen.getByTestId('retrieval-add'))
    expect(screen.getByTestId('retrieval-dialog')).toHaveTextContent('New retrieval')
    const code = screen.getByTestId('retrieval-code')
    await user.clear(code)
    await user.type(code, 'Age')
    expect(screen.getByTestId('retrieval-dialog-error')).toHaveTextContent('retrieval code')
    await user.clear(code)
    await user.type(code, '#age_months')
    await user.type(screen.getByTestId('retrieval-label'), 'Age in months')
    await user.click(screen.getByTestId('retrieval-function'))
    await user.click(await screen.findByTestId('retrieval-function-option-AgeInMonths'))
    await user.click(screen.getByTestId('retrieval-save'))

    const saved = snapshot(h)
    expect(saved.libraries[LOGIC_LIBRARY]).toContain(
      '/*\n * @retrieval.context: patient\n * @retrieval.function: AgeInMonths\n */\ndefine "#age_months":\n  AgeInMonths',
    )
    expect(calculateCodeSystem(saved)?.concepts['#age_months']?.display).toBe('Age in months')
    expect(screen.getByTestId('retrieval-row-#age_months')).toHaveTextContent('Age in months')
    expect(screen.getByTestId('nav-logic-retrievals-count')).toHaveTextContent('1')
  })

  it('writes a new retrieval to the logic library also when a retrieval dictionary exists', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await openLogicList(user, 'retrievals')
    await user.click(screen.getByTestId('retrieval-add'))
    expect(screen.getByTestId('retrieval-dialog')).toHaveTextContent('New retrieval')
    const code = screen.getByTestId('retrieval-code')
    await user.clear(code)
    await user.type(code, '#age_months')
    await user.click(screen.getByTestId('retrieval-function'))
    await user.click(await screen.findByTestId('retrieval-function-option-AgeInMonths'))
    await user.click(screen.getByTestId('retrieval-save'))
    const saved = snapshot(h)
    expect(saved.libraries[LOGIC_LIBRARY]).toContain('define "#age_months":\n  AgeInMonths')
    expect(saved.codeSystems[RET]!.conceptOrder).toEqual(['#age_years'])
  })

  it('offers LatestDate and disables the prescription functions without a drug concept', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWorkspace(h)
    await openLogicList(user, 'retrievals')
    await user.click(screen.getByTestId('retrieval-add'))
    await user.click(screen.getByTestId('retrieval-context'))
    await user.click(await screen.findByTestId('retrieval-context-option-history'))
    await user.click(screen.getByTestId('retrieval-function'))
    const latestDate = await screen.findByTestId('retrieval-function-option-LatestDate')
    expect(latestDate).not.toHaveAttribute('data-disabled')
    for (const f of ['Dosage', 'Drug', 'Duration', 'Quantity', 'Dispensed']) {
      const option = screen.getByTestId(`retrieval-function-option-${f}`)
      expect(option).toHaveAttribute('data-disabled')
      expect(option).toHaveTextContent('choose a drug concept')
    }
  })
})
