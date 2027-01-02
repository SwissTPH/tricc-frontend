import { describe, expect, it, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import {
  activityKind,
  createActivity,
  createBlock,
  decodeActivity,
  createProcessActivity,
  createProject,
  createTriccRuntime,
  DEFAULT_PREFERENCES,
  readProject,
  type DecisionTable,
  type DiagramStyle,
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
import {
  OpenProjectProvider,
  TriccRuntimeProvider,
  useMutate,
  useProjectSnapshot,
} from './runtime/context.js'
import { useSave } from './runtime/useSave.js'
import { ProjectOverview } from './project/Overview.js'
import { ActivityEditor } from './activity/ActivityEditor.js'
import { HistoryButtons } from './project/HistoryButtons.js'
import { ActivityNavigator } from './project/ActivityNavigator.js'
import { LibraryView, type LibraryKind } from './project/LibraryView.js'
import { DictionaryView } from './terminology/DictionaryView.js'
import { ActivitySettings, goToCallers } from './activity/ActivitySettings.js'
import { nextTrail } from './project/Breadcrumbs.js'
import { SegmentsTable } from './project/SegmentsTable.js'
import { cqlText, typeCql } from './cql/testing.js'

/**
 * Integration: store, editor and serializer together, driven through the real runtime
 * with in-memory adapters. No browser APIs, no timing — which is what makes these fast
 * enough to be worth running on every change.
 */

interface Harness {
  runtime: TriccRuntime
  open: OpenProject
  persistence: MemoryPersistence
  identity: MemoryIdentity
}

function seed(): Project {
  const project = createProject({ id: 'test-guideline', title: 'Test guideline' })
  project.activities['triage'] = {
    id: 'triage',
    title: { en: 'Triage' },
    nodeOrder: ['s'],
    edgeOrder: [],
    nodes: { s: { id: 's', type: 'activity_start', name: 'triage', ui: { x: 0, y: 0 } } },
    edges: {},
  }
  return project
}

async function harness(project = seed()): Promise<Harness> {
  const persistence = new MemoryPersistence()
  const identity = new MemoryIdentity()
  const adapters = memoryAdapters({ persistence, catalog: new MemoryCatalog(), identity })
  const runtime = createTriccRuntime(adapters)
  const open = await runtime.create('Test guideline', project)
  return { runtime, open, persistence, identity }
}

function renderWith(h: Harness, ui: React.ReactNode) {
  return render(
    <TriccRuntimeProvider runtime={h.runtime}>
      <OpenProjectProvider project={h.open}>{ui}</OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
}

/**
 * Select a node on the canvas.
 *
 * A plain click rather than `userEvent.click`: React Flow attaches d3-drag, whose
 * mousedown handler dereferences `event.view.document`, and user-event sets `view` to null
 * in jsdom. Pointer mechanics — dragging, connecting, marquee selection — need real
 * geometry and are covered in Playwright, so nothing is lost by not simulating them here.
 */
function selectNode(nodeId: string): void {
  fireEvent.click(screen.getByTestId(`node-${nodeId}`))
}

beforeEach(cleanup)

describe('authoring an activity end to end', () => {
  it('adds a node through the palette and it reaches the document', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-integer'))

    const activity = h.open.document.snapshot().activities['triage']
    expect(Object.keys(activity?.nodes ?? {})).toHaveLength(2)
    expect(screen.getByTestId('node-n-integer')).toBeInTheDocument()
  })

  it('names a node and the name reaches the saved file', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-integer'))
    const nameField = screen.getByTestId('field-name')
    await user.clear(nameField)
    await user.type(nameField, 'weight')

    await h.runtime.save(h.open)
    const files = await h.persistence.read(h.open.ref)
    expect(files['activities/triage.activity.yaml']).toContain('name: weight')
  })

  it('deleting a node removes it from the document', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-note'))
    expect(screen.getByTestId('node-n-note')).toBeInTheDocument()

    await user.click(screen.getByTestId('delete-n-note'))
    expect(screen.queryByTestId('node-n-note')).not.toBeInTheDocument()
  })

  it('does not offer a second start node', async () => {
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    // The seeded activity already has an activity_start.
    expect(screen.queryByTestId('add-activity_start')).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-start')).not.toBeInTheDocument()
  })

  it('keeps offering activity end after one is placed', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-activity_end'))
    await user.click(screen.getByTestId('tab-nodes'))
    expect(screen.getByTestId('add-activity_end')).toBeInTheDocument()
    await user.click(screen.getByTestId('add-activity_end'))

    expect(screen.getByTestId('node-n-activity_end')).toBeInTheDocument()
    expect(screen.getByTestId('node-n-activity_end-2')).toBeInTheDocument()
    const nodes = h.open.document.snapshot().activities['triage']?.nodes ?? {}
    expect(Object.values(nodes).filter((node) => node.type === 'activity_end')).toHaveLength(2)
  })

  it('never offers an injection-only type', async () => {
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    expect(screen.queryByTestId('add-factor')).not.toBeInTheDocument()
  })

  it('offers bridge and wait, which are drawable', async () => {
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    expect(screen.getByTestId('add-bridge')).toBeInTheDocument()
    expect(screen.getByTestId('add-wait')).toBeInTheDocument()
  })

  it('reports a missing activity rather than crashing', async () => {
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="nope" />)
    expect(screen.getByTestId('activity-missing')).toBeInTheDocument()
  })

  it('shows nodes, details, and connections on separate inspector tabs', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    expect(screen.queryByTestId('tab-details')).not.toBeInTheDocument()
    expect(screen.getByTestId('tab-nodes')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('node-list')).toBeInTheDocument()
    expect(screen.queryByTestId('edge-list')).not.toBeInTheDocument()
    expect(screen.queryByTestId('node-properties')).not.toBeInTheDocument()
    expect(screen.queryByTestId('validation-summary')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('tab-validation'))
    expect(screen.getByTestId('validation-scope')).toHaveTextContent('Whole activity')
    expect(screen.getByTestId('issue-activity.no-end')).toBeInTheDocument()

    await user.click(screen.getByTestId('tab-nodes'))
    await user.click(screen.getByTestId('tab-connection'))
    expect(screen.getByTestId('edge-list')).toBeInTheDocument()
    expect(screen.queryByTestId('node-list')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('tab-nodes'))
    await user.click(screen.getByTestId('select-node-s'))
    expect(screen.getByTestId('tab-details')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('node-properties')).toBeInTheDocument()
    expect(screen.queryByTestId('node-list')).not.toBeInTheDocument()
    expect(screen.queryByTestId('edge-list')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('tab-nodes'))
    expect(screen.getByTestId('node-list')).toBeInTheDocument()
    expect(screen.queryByTestId('node-properties')).not.toBeInTheDocument()
    expect(screen.getByTestId('tab-details')).toBeInTheDocument()

    await user.click(screen.getByTestId('tab-validation'))
    expect(screen.getByTestId('validation-scope')).toHaveTextContent('This node')
    expect(screen.queryByTestId('issue-activity.no-end')).not.toBeInTheDocument()
  })
})

describe('adding nodes', () => {
  it('names a second node of the same type with a valid name', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-select_one'))
    await user.click(screen.getByTestId('tab-nodes'))
    await user.click(screen.getByTestId('add-select_one'))
    const nodes = h.open.document.snapshot().activities['triage']!.nodes
    expect(nodes['n-select_one']!.name).toBe('select_one')
    expect(nodes['n-select_one-2']!.name).toBe('select_one_2')
  })

  it('warns about an invalid name and does not save it', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    const name = () => h.open.document.snapshot().activities['triage']!.nodes['n-select_one']!.name

    await user.click(screen.getByTestId('add-select_one'))
    await user.clear(screen.getByTestId('field-name'))
    await user.type(screen.getByTestId('field-name'), 'systolic bp')
    // What was typed stays in the field, with a warning; the last valid name is what is saved.
    expect(screen.getByTestId('field-name')).toHaveValue('systolic bp')
    expect(screen.getByTestId('field-name')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('field-name-error')).toBeInTheDocument()
    expect(name()).toBe('systolic')

    // Leaving the field puts the saved name back.
    await user.tab()
    expect(screen.getByTestId('field-name')).toHaveValue('systolic')
    expect(screen.queryByTestId('field-name-error')).not.toBeInTheDocument()

    await user.clear(screen.getByTestId('field-name'))
    // A `-` is allowed, so a name can be a code such as `BA00-Z`.
    await user.type(screen.getByTestId('field-name'), 'systolic-bp')
    expect(screen.queryByTestId('field-name-error')).not.toBeInTheDocument()
    expect(name()).toBe('systolic-bp')
  })
})

describe('validation surfaces in the UI', () => {
  it('shows an error for a select with no options, without blocking editing', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-select_one'))
    await user.click(screen.getByTestId('tab-validation'))

    expect(screen.getByTestId('validation-scope')).toHaveTextContent('This node')
    expect(screen.getByTestId('issue-select.no-options')).toHaveAttribute('data-severity', 'error')
    // Editing is still possible - a guideline is invalid for most of the time it is written.
    await user.click(screen.getByTestId('tab-details'))
    await user.type(screen.getByTestId('field-label'), 'Colour')
    expect(screen.getByTestId('field-label')).toHaveValue('Colour')
  })

  it('shows each answer as a line on a single or multiple choice', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    // A new answer is a concept: created in the dialog, named by its code.
    await user.click(screen.getByTestId('add-select_one'))
    await user.click(screen.getByTestId('add-option-new'))
    await user.click(screen.getByTestId('concept-tab-basic'))
    expect(screen.getByTestId('concept-type')).toHaveAttribute('data-value', 'Value')
    await user.type(screen.getByTestId('concept-code'), 'fever')
    await user.type(screen.getByTestId('concept-display'), 'Fever')
    await user.click(screen.getByTestId('concept-dialog-save'))
    expect(screen.getByTestId('node-n-select_one-answer-option')).toHaveTextContent('Fever')
    const one = h.open.document.snapshot().activities['triage']!.nodes['n-select_one']!
    expect(one.options).toEqual([{ id: 'option', name: 'fever' }])

    // The same concept is found again for another question; several-choice answers are Observations.
    await user.click(screen.getByTestId('tab-nodes'))
    await user.click(screen.getByTestId('add-select_multiple'))
    await user.type(screen.getByTestId('add-option-search'), 'Fev')
    await user.click(screen.getByRole('option', { name: /Fever/ }))
    expect(screen.getByTestId('node-n-select_multiple-answer-option')).toHaveTextContent('Fever')
    await user.click(screen.getByTestId('add-option-new'))
    await user.click(screen.getByTestId('concept-tab-basic'))
    expect(screen.getByTestId('concept-type')).toHaveAttribute('data-value', 'Observation')
  })

  it('shows an open handoff as an error', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-note'))
    await user.type(screen.getByTestId('field-relevance-intent'), 'Only for infants')
    await user.click(screen.getByTestId('tab-validation'))

    expect(screen.getByTestId('issue-expression.open-handoff')).toHaveAttribute(
      'data-severity',
      'error',
    )
  })

  it('clears the handoff once the CQL is written', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-note'))
    await user.type(screen.getByTestId('field-relevance-intent'), 'Only for infants')
    await user.type(screen.getByTestId('field-relevance-expression'), 'AgeInMonths() < 12')

    await user.click(screen.getByTestId('tab-validation'))
    expect(screen.queryByTestId('issue-expression.open-handoff')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('tab-details'))
    expect(screen.getByTestId('field-relevance-expression-display')).toHaveTextContent(
      'age in months < 12',
    )
    expect(screen.queryByText(/not rewritten into CQL/)).not.toBeInTheDocument()
  })

  it('checks a calculation with the shared parser and names the construct', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-calculate'))
    const field = screen.getByTestId('field-calculate')
    await user.type(field, '"weight" union "height"')
    expect(
      await screen.findByText(/union, intersect and except are not supported/),
    ).toHaveTextContent('(column 10)')
    await user.clear(field)
    await user.type(field, '"weight" not in "list"')
    expect(screen.queryByTestId('field-calculate-problem')).not.toBeInTheDocument()
  })

  it('shows a calculation as CQL and names a broken quote without rewriting it', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-calculate'))
    const field = screen.getByTestId('field-calculate')
    await user.type(field, '"age')
    // Shown in the editor, at the end of the line, as in an IDE.
    expect(screen.getByTestId('field-calculate-problem')).toHaveTextContent(/closing quote/)

    await user.clear(field)
    const expression = '"age_in_days" < 60 and "CHE.B6.DE07" > 9'
    await user.type(field, expression)

    expect(screen.queryByTestId('field-calculate-problem')).not.toBeInTheDocument()
    const display = screen.getByTestId('field-calculate-display')
    expect(display.querySelector('.tricc-cql__name')).toHaveTextContent('age_in_days')
    expect(display).toHaveTextContent('CHE.B6.DE07')
    expect(display.querySelector('.tricc-cql__keyword')).toHaveTextContent('and')
    expect(screen.queryByText(/not rewritten into CQL/)).not.toBeInTheDocument()

    const nodes = h.open.document.snapshot().activities['triage']?.nodes ?? {}
    const calculate = Object.values(nodes).find((node) => node.type === 'calculate')
    expect(calculate?.calculate).toEqual({ expression })
  })

  it('shows a concept label in place of the code, with a tooltip and a way to open the question', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-decimal'))
    await user.clear(screen.getByTestId('field-name'))
    await user.type(screen.getByTestId('field-name'), 'CHE.B6.DE07')
    await user.type(screen.getByTestId('field-label'), 'Weight (kilograms)')

    await user.click(screen.getByTestId('tab-nodes'))
    await user.click(screen.getByTestId('add-calculate'))
    typeCql(screen.getByTestId('field-calculate'), '"CHE.B6.DE07" > 9')

    const term = screen.getByTestId('field-calculate-term-0')
    expect(term).toHaveTextContent('Weight (kilograms)')
    expect(term).toHaveAttribute('title', 'Weight (kilograms) — CHE.B6.DE07')
    expect(cqlText(screen.getByTestId('field-calculate'))).toBe('"CHE.B6.DE07" > 9')

    await user.click(screen.getByTestId('field-calculate-about-0'))
    expect(screen.getByTestId('field-calculate-card-0')).toHaveTextContent('Question in Triage')
    await user.click(screen.getByTestId('field-calculate-show-0'))
    expect(screen.getByTestId('field-name')).toHaveValue('CHE.B6.DE07')
    expect(screen.getByTestId('field-label')).toHaveValue('Weight (kilograms)')

    const nodes = h.open.document.snapshot().activities['triage']?.nodes ?? {}
    const calculate = Object.values(nodes).find((node) => node.type === 'calculate')
    expect(calculate?.calculate).toEqual({ expression: '"CHE.B6.DE07" > 9' })
  })
})

describe('read-only sessions', () => {
  it('removes every mutating affordance', async () => {
    const h = await harness()
    h.identity.setCapabilities(['project.read', 'project.export', 'terminology.read'])
    renderWith(h, <ActivityEditor activityId="triage" />)

    expect(screen.queryByTestId('add-integer')).not.toBeInTheDocument()
    expect(screen.queryByTestId('delete-s')).not.toBeInTheDocument()
  })

  it('refuses mutation at the document layer regardless of the UI', async () => {
    const h = await harness()
    h.identity.setCapabilities(['project.read'])
    expect(() =>
      h.open.document.transact((tx) => tx.addNode('triage', { id: 'x', type: 'note' })),
    ).toThrow(/project\.write/)
  })

  it('restores affordances when write is granted again', async () => {
    const h = await harness()
    h.identity.setCapabilities(['project.read'])
    renderWith(h, <ActivityEditor activityId="triage" />)
    expect(screen.queryByTestId('add-integer')).not.toBeInTheDocument()

    h.identity.setCapabilities(['project.read', 'project.write'])
    await waitFor(() => expect(screen.getByTestId('add-integer')).toBeInTheDocument())
  })
})

describe('project overview', () => {
  it('lists the processes on an intervention, not its page activities', async () => {
    const project = seed()
    project.activities['triage-process'] = createProcessActivity({
      id: 'triage-process',
      process: 'triage',
      title: 'Triage',
    })
    project.interventions = [
      {
        id: 'sick-child',
        name: 'sick-child',
        title: { en: 'Sick child' },
        trigger: { mode: 'on-demand' },
        activities: [{ ref: 'triage' }, { ref: 'triage-process' }],
      },
    ]
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)

    expect(screen.getByTestId('intervention-sick-child')).toBeInTheDocument()
    // Segments are sub-rows of the intervention, expanded by default.
    expect(screen.queryByTestId('segment-sick-child-triage')).not.toBeInTheDocument()
    expect(screen.getByTestId('segment-sick-child-triage-process')).toHaveTextContent('Triage')
    expect(screen.getByTestId('intervention-sick-child-trigger')).toHaveTextContent('on-demand')
  })

  it('shows an activity that belongs to no intervention', async () => {
    const h = await harness()
    renderWith(h, <ProjectOverview />)
    expect(screen.getByTestId('unassigned-triage')).toBeInTheDocument()
  })

  it('does not list an activity a segment calls as unassigned', async () => {
    const project = seed()
    project.activities['triage-process'] = createProcessActivity({
      id: 'triage-process',
      process: 'triage',
      title: 'Triage',
      calls: ['triage'],
    })
    project.interventions = [
      { id: 'sick-child', name: 'sick-child', activities: [{ ref: 'triage-process' }] },
    ]
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)
    expect(screen.queryByTestId('unassigned-triage')).not.toBeInTheDocument()
    expect(screen.queryByTestId('info-unassigned')).not.toBeInTheDocument()
  })

  it('marks a process shared between two interventions', async () => {
    const project = seed()
    project.activities['triage-process'] = createProcessActivity({
      id: 'triage-process',
      process: 'triage',
      title: 'Triage',
    })
    project.interventions = [
      { id: 'a', name: 'a', activities: [{ ref: 'triage-process' }] },
      { id: 'b', name: 'b', activities: [{ ref: 'triage-process' }] },
    ]
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)
    expect(screen.getAllByTestId('shared-triage-process').length).toBeGreaterThan(0)
  })

  it('blocks export for a reserved trigger mode, saying why', async () => {
    const project = seed()
    project.interventions = [
      {
        id: 'a',
        name: 'a',
        trigger: { mode: 'planned' },
        activities: [{ ref: 'triage' }],
      },
    ]
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)
    fireEvent.click(screen.getByTestId('tab-validation'))
    const issue = screen.getByTestId('issue-intervention.reserved-trigger')
    expect(issue).toHaveAttribute('data-severity', 'error')
    expect(issue).toHaveTextContent(/planning layer/)
  })

  it('adds an intervention through the UI', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('add-intervention'))
    expect(h.open.document.snapshot().interventions).toHaveLength(1)
    expect(screen.getByTestId('intervention-intervention')).toBeInTheDocument()
  })
})

describe('save and reload', () => {
  it('round-trips the whole project through the persistence port', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-integer'))
    await user.clear(screen.getByTestId('field-name'))
    await user.type(screen.getByTestId('field-name'), 'weight')
    await h.runtime.save(h.open)

    const reopened = await h.runtime.open(h.open.ref)
    const activity = reopened.document.snapshot().activities['triage']
    expect(Object.values(activity?.nodes ?? {}).map((n) => n.name)).toContain('weight')
  })

  it('preserves node positions across save and reload', async () => {
    const h = await harness()
    h.open.document.transact((tx) => tx.moveNode('triage', 's', 123, 456))
    await h.runtime.save(h.open)

    const reopened = await h.runtime.open(h.open.ref)
    expect(reopened.document.snapshot().activities['triage']?.nodes['s']?.ui).toMatchObject({
      x: 123,
      y: 456,
    })
  })

  it('writes only the files that changed', async () => {
    const h = await harness()
    h.open.document.transact((tx) => tx.moveNode('triage', 's', 1, 1))
    const { changed } = await h.runtime.save(h.open)
    expect(changed).toEqual(['activities/triage.activity.yaml'])
  })

  it('saving an unchanged project writes nothing', async () => {
    const h = await harness()
    expect((await h.runtime.save(h.open)).changed).toEqual([])
  })

  it('reports unsaved changes', async () => {
    const h = await harness()
    expect(h.runtime.hasUnsavedChanges(h.open)).toBe(false)
    h.open.document.transact((tx) => tx.moveNode('triage', 's', 9, 9))
    expect(h.runtime.hasUnsavedChanges(h.open)).toBe(true)
    await h.runtime.save(h.open)
    expect(h.runtime.hasUnsavedChanges(h.open)).toBe(false)
  })

  it('the saved files are a valid project on their own', async () => {
    const h = await harness()
    await h.runtime.save(h.open)
    const files = await h.persistence.read(h.open.ref)
    expect(() => readProject(files)).not.toThrow()
  })
})

describe('continuous save', () => {
  function SaveProbe() {
    const status = useSave(10)
    return <span data-testid="save-state">{status.state}</span>
  }

  it('moves to unsaved on edit and back to saved', async () => {
    const h = await harness()
    renderWith(
      h,
      <>
        <SaveProbe />
        <ActivityEditor activityId="triage" />
      </>,
    )
    expect(screen.getByTestId('save-state')).toHaveTextContent('saved')

    const user = userEvent.setup()
    await user.click(screen.getByTestId('add-note'))
    await waitFor(() => expect(screen.getByTestId('save-state')).toHaveTextContent('saved'), {
      timeout: 2000,
    })
    expect(Object.keys(await h.persistence.read(h.open.ref))).toContain(
      'activities/triage.activity.yaml',
    )
  })
})

describe('undo across the UI', () => {
  it('reverses an edit made through a form field', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-integer'))
    const before = h.open.document.snapshot().activities['triage']?.nodeOrder.length

    h.open.document.undo.undo()
    expect(h.open.document.snapshot().activities['triage']?.nodeOrder.length).toBe(
      (before ?? 0) - 1,
    )
  })

  it('the undo and redo arrows reverse the last change', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(
      h,
      <>
        <HistoryButtons />
        <ActivityEditor activityId="triage" />
      </>,
    )

    expect(screen.getByTestId('undo')).toBeDisabled()
    expect(screen.getByTestId('redo')).toBeDisabled()

    await user.click(screen.getByTestId('add-integer'))
    expect(screen.getByTestId('undo')).toBeEnabled()

    await user.click(screen.getByTestId('undo'))
    expect(screen.queryByTestId('node-n-integer')).not.toBeInTheDocument()
    expect(screen.getByTestId('redo')).toBeEnabled()

    await user.click(screen.getByTestId('redo'))
    expect(screen.getByTestId('node-n-integer')).toBeInTheDocument()
  })

  it('Ctrl+Z undoes the last change and Ctrl+Shift+Z restores it', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-integer'))
    expect(h.open.document.snapshot().activities['triage']?.nodes['n-integer']).toBeTruthy()

    await user.keyboard('{Control>}z{/Control}')
    expect(h.open.document.snapshot().activities['triage']?.nodes['n-integer']).toBeUndefined()

    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    expect(h.open.document.snapshot().activities['triage']?.nodes['n-integer']).toBeTruthy()
  })
})

describe('intervention editing', () => {
  async function withIntervention(): Promise<Harness> {
    const project = seed()
    // An intervention lists process activities, so the fixture needs a wrapper that
    // starts the triage process and calls the normal activity.
    project.activities['triage-process'] = {
      id: 'triage-process',
      title: { en: 'Triage' },
      labels: ['triage'],
      nodeOrder: ['s', 'call', 'e'],
      edgeOrder: ['e1', 'e2'],
      nodes: {
        s: { id: 's', type: 'start', name: 'triage_process', process: 'triage' },
        call: { id: 'call', type: 'goto', link: 'triage' },
        e: { id: 'e', type: 'end' },
      },
      edges: {
        e1: { id: 'e1', source: 's', target: 'call' },
        e2: { id: 'e2', source: 'call', target: 'e' },
      },
    }
    project.interventions = [
      {
        id: 'sick-child',
        name: 'sick-child',
        title: { en: 'Sick child' },
        trigger: { mode: 'on-demand' },
        activities: [],
      },
    ]
    return harness(project)
  }

  it('renames an intervention', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    const title = screen.getByTestId('iv-title-sick-child')
    await user.clear(title)
    await user.type(title, 'Sick child under five')

    expect(h.open.document.snapshot().interventions[0]?.title?.['en']).toBe('Sick child under five')
    await user.click(screen.getByTestId('intervention-settings-sick-child-save'))
    expect(screen.queryByTestId('intervention-settings-sick-child')).not.toBeInTheDocument()
    expect(h.open.document.snapshot().interventions[0]?.title?.['en']).toBe('Sick child under five')
  })

  it('makes an activity a segment by adding its row, and unmakes it by removing the row', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)

    const page = structuredClone(h.open.document.snapshot().activities['triage'])
    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    await user.selectOptions(screen.getByTestId('segment-process-sick-child-new'), 'triage')
    // A draft until it runs something: nothing is written yet.
    expect(h.open.document.snapshot().interventions[0]?.segments).toBeUndefined()
    await user.selectOptions(screen.getByTestId('segment-activity-sick-child-new'), 'triage')
    expect(h.open.document.snapshot().interventions[0]?.segments).toEqual([
      { process: 'triage', activity: 'triage' },
    ])
    expect(screen.queryByTestId('segment-row-sick-child-new')).not.toBeInTheDocument()
    expect(screen.getByTestId('segment-number-sick-child-0')).toHaveTextContent('10')
    // The page does not change.
    expect(h.open.document.snapshot().activities['triage']).toEqual(page)

    await user.click(screen.getByTestId('segment-remove-sick-child-0'))
    expect(h.open.document.snapshot().interventions[0]?.segments).toBeUndefined()
    expect(h.open.document.snapshot().activities['triage']).toBeDefined()
  })

  it('keeps an added segment a draft: nothing is written until it runs something, and cancelling leaves the segments unchanged', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)
    const segments = () => h.open.document.snapshot().interventions[0]?.segments

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    await user.click(screen.getByTestId('iv-tab-segments-sick-child'))
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    expect(screen.getByTestId('segment-row-sick-child-new')).toHaveAttribute('data-draft', 'true')
    expect(screen.getByTestId('segment-new-sick-child')).toHaveTextContent('new')
    expect(screen.getByTestId('segment-process-sick-child-new')).toHaveFocus()
    await user.selectOptions(screen.getByTestId('segment-process-sick-child-new'), 'triage')
    expect(segments()).toBeUndefined()

    // One draft at a time: Add segment goes back to it, with its choices.
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    expect(screen.getAllByTestId('segment-row-sick-child-new')).toHaveLength(1)
    expect(screen.getByTestId('segment-process-sick-child-new')).toHaveValue('triage')
    expect(screen.getByTestId('segment-process-sick-child-new')).toHaveFocus()

    // Escape drops the draft, not the dialog.
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('segment-row-sick-child-new')).not.toBeInTheDocument()
    expect(screen.getByTestId('intervention-settings-sick-child')).toBeInTheDocument()
    expect(segments()).toBeUndefined()

    // Its bin drops it too.
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    await user.click(screen.getByTestId('segment-remove-sick-child-new'))
    expect(screen.queryByTestId('segment-row-sick-child-new')).not.toBeInTheDocument()
    expect(segments()).toBeUndefined()

    // Closing the dialog drops it: reopened, there is no row.
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    await user.selectOptions(screen.getByTestId('segment-process-sick-child-new'), 'registration')
    await user.click(screen.getByTestId('intervention-settings-sick-child-close'))
    expect(segments()).toBeUndefined()
    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    expect(screen.queryByTestId('segment-row-sick-child-new')).not.toBeInTheDocument()
    expect(
      within(screen.getByTestId('iv-segment-table-sick-child')).getByTestId(
        'iv-no-segments-sick-child',
      ),
    ).toBeInTheDocument()
  })

  it('offers the activities with the row process label first', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    h.open.document.transact((tx) => tx.setActivityLabels('triage', ['registration', 'child']))
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    await user.click(screen.getByTestId('iv-tab-segments-sick-child'))
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    await user.selectOptions(screen.getByTestId('segment-process-sick-child-new'), 'registration')
    const matching = screen.getByTestId('segment-activity-sick-child-new-matching')
    expect(
      within(matching)
        .getAllByRole('option')
        .map((o) => o.getAttribute('value')),
    ).toEqual(['triage'])
  })

  it('shows the intervention editor one tab at a time, General first', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)
    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    // General holds the title and how the intervention starts.
    expect(screen.getByTestId('iv-panel-general-sick-child')).toBeVisible()
    expect(screen.getByTestId('iv-title-sick-child')).toBeVisible()
    expect(screen.getByTestId('iv-trigger-sick-child')).toBeVisible()
    for (const tab of ['segments', 'settings'])
      expect(screen.getByTestId(`iv-panel-${tab}-sick-child`)).not.toBeVisible()
    expect(screen.queryByTestId('iv-tab-starts-sick-child')).not.toBeInTheDocument()
    expect(screen.queryByTestId('iv-tab-scope-sick-child')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('iv-tab-segments-sick-child'))
    expect(screen.getByTestId('iv-segments-sick-child')).toBeVisible()
    expect(screen.getByTestId('iv-panel-general-sick-child')).not.toBeVisible()
    // Settings holds the Parameters and Requires sections.
    await user.click(screen.getByTestId('iv-tab-settings-sick-child'))
    expect(
      within(screen.getByTestId('iv-settings-sick-child')).getByText('Parameters'),
    ).toBeVisible()
    expect(within(screen.getByTestId('iv-scope-sick-child')).getByText('Requires')).toBeVisible()
  })

  it('numbers a repeated process + 1, in list order', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    for (let n = 0; n < 2; n++) {
      await user.click(screen.getByTestId('add-process-to-sick-child'))
      await user.selectOptions(screen.getByTestId('segment-process-sick-child-new'), 'registration')
      await user.selectOptions(screen.getByTestId('segment-activity-sick-child-new'), 'triage')
    }
    expect(screen.getByTestId('segment-number-sick-child-0')).toHaveTextContent('300')
    expect(screen.getByTestId('segment-number-sick-child-1')).toHaveTextContent('301')
  })

  it('keeps the intervention condition off the activity itself', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    await user.selectOptions(screen.getByTestId('segment-process-sick-child-new'), 'triage')
    await user.selectOptions(screen.getByTestId('segment-activity-sick-child-new'), 'triage')
    await user.type(screen.getByTestId('iv-cql-sick-child'), 'AgeInMonths() < 60')

    const snapshot = h.open.document.snapshot()
    expect(snapshot.interventions[0]?.applicability?.expression).toBe('AgeInMonths() < 60')
    expect(snapshot.activities['triage']?.applicability).toBeUndefined()
  })

  it('keeps listing drawn segment pages on an intervention that lists them', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) =>
      tx.updateIntervention({ ...iv, activities: [{ ref: 'triage-process' }] }),
    )
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    expect(
      screen.getByTestId('intervention-sick-child-activity-triage-process'),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('iv-segment-table-sick-child')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('remove-activity-sick-child-triage-process'))
    expect(h.open.document.snapshot().interventions[0]?.activities).toEqual([])
  })

  it('turns segments on in a legacy intervention: every drawn page becomes a row, one undo (C5)', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) => {
      tx.addActivity(createProcessActivity({ id: 'reg-page', process: 'registration' }))
      tx.addActivity(createProcessActivity({ id: 'visit-page', process: 'follow-up-visit' }))
      tx.updateIntervention({
        ...iv,
        activities: [{ ref: 'visit-page' }, { ref: 'reg-page' }, { ref: 'triage-process' }],
      })
    })
    h.open.document.undo.breakGesture()
    const before = h.open.document.snapshot().activities['triage-process']!
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    expect(screen.queryByTestId('iv-segment-table-sick-child')).not.toBeInTheDocument()
    expect(screen.queryByTestId('new-segment-sick-child')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    // No drawn start page is created: the pages become rows, and the new row is a draft.
    const converted = [
      { process: 'triage', activity: 'triage-process' },
      { process: 'registration', activity: 'reg-page' },
      { process: 'follow-up-visit', activity: 'visit-page' },
    ]
    let snapshot = h.open.document.snapshot()
    expect(snapshot.activities['triage-process']).toEqual(before)
    expect(snapshot.interventions[0]?.activities).toEqual([])
    expect(snapshot.interventions[0]?.segments).toEqual(converted)
    expect(snapshot.activities['reg-page']?.process).toBe('registration')
    expect(snapshot.activities['reg-page']?.nodes['start']?.type).toBe('start')
    expect(screen.getByTestId('iv-segment-table-sick-child')).toBeInTheDocument()
    expect(screen.getByTestId('segment-number-sick-child-1')).toHaveTextContent('300')
    expect(screen.getByTestId('segment-row-sick-child-new')).toHaveAttribute('data-draft', 'true')
    expect(screen.getByTestId('segment-process-sick-child-new')).toHaveFocus()

    h.open.document.undo.undo()
    snapshot = h.open.document.snapshot()
    expect(snapshot.interventions[0]?.segments).toBeUndefined()
    expect(snapshot.interventions[0]?.activities).toEqual([
      { ref: 'visit-page' },
      { ref: 'reg-page' },
      { ref: 'triage-process' },
    ])
  })

  it('writes the draft of a converted legacy intervention in run order once it runs an activity (C5)', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) => {
      tx.addActivity(createProcessActivity({ id: 'visit-page', process: 'follow-up-visit' }))
      tx.updateIntervention({ ...iv, activities: [{ ref: 'visit-page' }] })
    })
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    await user.click(screen.getByTestId('add-process-to-sick-child'))
    await user.selectOptions(screen.getByTestId('segment-process-sick-child-new'), 'triage')
    await user.selectOptions(screen.getByTestId('segment-activity-sick-child-new'), 'triage')
    expect(h.open.document.snapshot().interventions[0]?.segments).toEqual([
      { process: 'triage', activity: 'triage' },
      { process: 'follow-up-visit', activity: 'visit-page' },
    ])
    expect(screen.queryByTestId('segment-row-sick-child-new')).not.toBeInTheDocument()
  })

  it('deletes an intervention after confirmation', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    await user.click(screen.getByTestId('delete-intervention-sick-child'))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(h.open.document.snapshot().interventions).toHaveLength(1)

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('intervention-settings-sick-child')).toBeInTheDocument()

    await user.click(screen.getByTestId('delete-intervention-sick-child'))
    await user.click(screen.getByTestId('delete-intervention-sick-child-cancel'))
    expect(h.open.document.snapshot().interventions).toHaveLength(1)

    await user.click(screen.getByTestId('delete-intervention-sick-child'))
    await user.click(screen.getByTestId('delete-intervention-sick-child-confirm'))
    expect(h.open.document.snapshot().interventions).toEqual([])
  })

  it('offers reserved trigger modes but flags them', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    const trigger = screen.getByTestId('iv-trigger-sick-child')
    expect(trigger).toHaveTextContent('planned (needs the planning layer)')

    await user.selectOptions(trigger, 'planned')
    fireEvent.click(screen.getByTestId('tab-validation'))
    expect(screen.getByTestId('issue-intervention.reserved-trigger')).toHaveAttribute(
      'data-severity',
      'error',
    )
  })

  it('is entirely read-only without write capability', async () => {
    const user = userEvent.setup()
    const h = await withIntervention()
    h.identity.setCapabilities(['project.read'])
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-sick-child'))
    expect(screen.getByTestId('iv-title-sick-child')).toBeDisabled()
    expect(screen.queryByTestId('intervention-settings-sick-child-save')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('intervention-settings-sick-child-close'))
    expect(screen.queryByTestId('intervention-settings-sick-child')).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-process-to-sick-child')).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-activity-to-sick-child')).not.toBeInTheDocument()
    expect(screen.queryByTestId('delete-intervention-sick-child')).not.toBeInTheDocument()
  })
})

const COUGH_YAML = `
id: cough
title: Cough
nodes:
  - id: start
    type: activity_start
    name: cough
    ui: { x: 40, y: 40 }
  - id: n1
    type: note
    label: Ask about cough
    ui: { x: 40, y: 140 }
edges: []
`

const AIRWAY_YAML = `
id: airway-process
process: airway
title: Airway
nodes:
  - id: start
    type: start
    name: airway
    process: airway
    form_id: ETAT
    ui: { x: 40, y: 40 }
edges: []
`

/** The navigator with the Segments or Activities grid its tabs open, as the workspace shows them. */
function NavigatorWithLibrary() {
  const [kind, setKind] = useState<LibraryKind>('activity')
  return (
    <>
      <ActivityNavigator selected={undefined} onSelect={() => {}} onOpenLibrary={setKind} />
      <LibraryView key={kind} kind={kind} onOpen={() => {}} />
    </>
  )
}

describe('process activities versus activities', () => {
  it('lists drawn segment pages with the activities, on one tab, with their process chips', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['triage-process'] = createProcessActivity({
      id: 'triage-process',
      process: 'triage',
    })
    project.activities['triage']!.labels = ['registration', 'child']
    const h = await harness(project)
    renderWith(h, <NavigatorWithLibrary />)

    expect(screen.queryByTestId('tab-processes')).not.toBeInTheDocument()
    expect(screen.getByTestId('tab-activities-count')).toHaveTextContent('2')
    await user.click(screen.getByTestId('tab-activities'))
    const grid = screen.getByTestId('library-grid-activity')
    expect(grid).toContainElement(screen.getByTestId('library-card-triage'))
    expect(grid).toContainElement(screen.getByTestId('library-card-triage-process'))
    expect(screen.getByTestId('library-card-triage-process')).toHaveAttribute(
      'data-kind',
      'process',
    )
    expect(screen.getByTestId('library-label-triage-registration')).toHaveAttribute(
      'data-kind',
      'process',
    )
    expect(screen.getByTestId('library-label-triage-child')).toHaveAttribute('data-kind', 'label')
  })

  it('shows where an activity runs as a segment', async () => {
    const project = seed()
    project.interventions = [
      {
        id: 'iv',
        trigger: { mode: 'on-demand' },
        activities: [],
        segments: [
          { process: 'registration', activity: 'triage' },
          { process: 'registration', activity: 'triage' },
        ],
      },
    ]
    const h = await harness(project)
    renderWith(h, <NavigatorWithLibrary />)
    expect(screen.getByTestId('library-segment-in-triage')).toHaveTextContent(
      'Segment in iv (registration 300), iv (registration 301)',
    )
  })

  it('imports after confirmation, and takes a process file from either tab as a process', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <NavigatorWithLibrary />)

    const cough = new File([COUGH_YAML], 'cough.activity.yaml', { type: 'text/yaml' })
    const airway = new File([AIRWAY_YAML], 'airway.activity.yaml', { type: 'text/yaml' })

    await user.upload(screen.getByTestId('import-activity-file'), cough)
    await waitFor(() =>
      expect(screen.getByTestId('import-modal')).toHaveTextContent(
        'Nothing is added until you import.',
      ),
    )
    expect(screen.getByTestId('import-id-cough')).toHaveTextContent('cough')
    await user.click(screen.getByTestId('import-cancel'))
    expect(h.open.document.snapshot().activities.cough).toBeUndefined()

    await user.upload(screen.getByTestId('import-activity-file'), cough)
    await waitFor(() => expect(screen.getByTestId('import-confirm')).toBeEnabled())
    await user.click(screen.getByTestId('import-confirm'))
    expect(screen.queryByTestId('import-modal')).not.toBeInTheDocument()
    expect(h.open.document.snapshot().activities.cough?.nodes.n1?.label).toEqual({
      en: 'Ask about cough',
    })
    expect(screen.getByTestId('library-card-cough')).toBeInTheDocument()

    await user.upload(screen.getByTestId('import-activity-file'), cough)
    await waitFor(() =>
      expect(screen.getByTestId('import-id-cough-2')).toHaveTextContent('saved as cough-2'),
    )
    await user.click(screen.getByTestId('import-cancel'))

    // A process file imported from the Activities tab is listed, and imported, as a process.
    await user.upload(screen.getByTestId('import-activity-file'), airway)
    await waitFor(() =>
      expect(screen.getByTestId('import-group-process')).toHaveTextContent(
        'Drawn segment pages (1)',
      ),
    )
    expect(screen.queryByTestId('import-group-activity')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('import-confirm'))
    expect(activityKind(h.open.document.snapshot().activities['airway-process']!)).toBe('process')
    expect(screen.getByTestId('library-card-airway-process')).toHaveAttribute(
      'data-kind',
      'process',
    )
  })

  it('shows the Activities list after importing a drawn page, from any tab', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <NavigatorWithLibrary />)
    await user.click(screen.getByTestId('tab-blocks'))
    const airway = new File([AIRWAY_YAML], 'airway.activity.yaml', { type: 'text/yaml' })
    await user.upload(screen.getByTestId('import-block-file'), airway)
    await waitFor(() => expect(screen.getByTestId('import-confirm')).toBeEnabled())
    await user.click(screen.getByTestId('import-confirm'))
    // The drawn page is in the one Activities list (the old Segments tab is gone).
    expect(screen.getByTestId('tab-activities')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('tab-blocks')).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByTestId('library-card-airway-process')).toBeInTheDocument()
    expect(screen.queryByTestId('new-segment-iv')).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-process')).not.toBeInTheDocument()
  })

  it('hides import when the project is read-only', async () => {
    const h = await harness()
    h.identity.setCapabilities(['project.read'])
    renderWith(h, <ActivityNavigator selected={undefined} onSelect={() => {}} />)
    expect(screen.queryByTestId('import-activity')).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-activity')).not.toBeInTheDocument()
  })

  it('searches the activities by title, name and labels', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['reg'] = createActivity({ id: 'reg', title: 'Patient' })
    project.activities['reg']!.labels = ['registration']
    project.activities['other'] = createActivity({ id: 'other', title: 'Other' })
    project.activities['other']!.name = 'other_page'
    const h = await harness(project)
    renderWith(h, <NavigatorWithLibrary />)

    await user.type(screen.getByTestId('library-search-activity'), 'registration')
    expect(screen.getByTestId('library-card-reg')).toBeInTheDocument()
    expect(screen.queryByTestId('library-card-other')).not.toBeInTheDocument()
    await user.clear(screen.getByTestId('library-search-activity'))
    await user.type(screen.getByTestId('library-search-activity'), 'other_page')
    expect(screen.getByTestId('library-card-other')).toBeInTheDocument()
    expect(screen.queryByTestId('library-card-reg')).not.toBeInTheDocument()
    await user.clear(screen.getByTestId('library-search-activity'))
    await user.type(screen.getByTestId('library-search-activity'), 'no-such-activity')
    expect(screen.getByTestId('library-no-match-activity')).toBeInTheDocument()
  })

  it('lists a normal activity on an intervention', async () => {
    const project = seed()
    project.interventions = [
      {
        id: 'iv',
        name: 'iv',
        trigger: { mode: 'on-demand' },
        activities: [{ ref: 'triage' }],
      },
    ]
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)

    expect(screen.queryByTestId('issue-E_SEGMENT_MIXED')).not.toBeInTheDocument()
    expect(screen.queryByTestId('segment-iv-triage')).not.toBeInTheDocument()
  })

  it('reorders activities within a process, since order is the sequence', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['a-process'] = createProcessActivity({ id: 'a-process', process: 'triage' })
    project.activities['b-process'] = createProcessActivity({ id: 'b-process', process: 'triage' })
    project.interventions = [
      {
        id: 'iv',
        name: 'iv',
        trigger: { mode: 'on-demand' },
        activities: [{ ref: 'a-process' }, { ref: 'b-process' }],
      },
    ]
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-iv'))
    await user.click(screen.getByTestId('move-down-iv-a-process'))
    expect(h.open.document.snapshot().interventions[0]?.activities.map((a) => a.ref)).toEqual([
      'b-process',
      'a-process',
    ])
  })

  it('cannot move the first activity earlier or the last later', async () => {
    const project = seed()
    project.activities['a-process'] = createProcessActivity({ id: 'a-process', process: 'triage' })
    project.activities['b-process'] = createProcessActivity({ id: 'b-process', process: 'triage' })
    project.interventions = [
      {
        id: 'iv',
        name: 'iv',
        trigger: { mode: 'on-demand' },
        activities: [{ ref: 'a-process' }, { ref: 'b-process' }],
      },
    ]
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)

    fireEvent.click(screen.getByTestId('configure-intervention-iv'))
    expect(screen.getByTestId('move-up-iv-a-process')).toBeDisabled()
    expect(screen.getByTestId('move-down-iv-b-process')).toBeDisabled()
  })

  it('does not offer a second root node once the activity has one', async () => {
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    // The kind is decided by the root, so neither root type is offered again.
    expect(screen.queryByTestId('add-start')).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-activity_start')).not.toBeInTheDocument()
  })
})

describe('goto targets', () => {
  async function withGoto(): Promise<Harness> {
    const project = seed()
    project.activities['assessment'] = createActivity({ id: 'assessment', title: 'Assessment' })
    project.activities['triage-process'] = createProcessActivity({
      id: 'triage-process',
      process: 'triage',
      title: 'Triage',
    })
    const triage = project.activities['triage']!
    triage.nodes['g'] = { id: 'g', type: 'goto', ui: { x: 0, y: 100 } }
    triage.nodeOrder.push('g')
    return harness(project)
  }

  it('offers normal activities and never a process activity', async () => {
    const user = userEvent.setup()
    const h = await withGoto()
    renderWith(h, <ActivityEditor activityId="triage" />)

    selectNode('g')
    await user.click(screen.getByTestId('field-link'))

    expect(screen.getByTestId('field-link-option-assessment')).toBeInTheDocument()
    // A process activity is an entry point, not a jump target.
    expect(screen.queryByTestId('field-link-option-triage-process')).not.toBeInTheDocument()
    // And an activity cannot jump to itself.
    expect(screen.queryByTestId('field-link-option-triage')).not.toBeInTheDocument()
  })

  it('sets the link and shows what was chosen', async () => {
    const user = userEvent.setup()
    const h = await withGoto()
    renderWith(h, <ActivityEditor activityId="triage" />)

    selectNode('g')
    await user.type(screen.getByTestId('field-link'), 'assess')
    await user.click(screen.getByTestId('field-link-option-assessment'))

    expect(h.open.document.snapshot().activities['triage']?.nodes['g']?.link).toBe('assessment')
    // A single-value picker has to show the current value, not an empty search box.
    expect(screen.getByTestId('field-link-current')).toHaveTextContent('Assessment')
  })

  it('clears the link', async () => {
    const user = userEvent.setup()
    const h = await withGoto()
    renderWith(h, <ActivityEditor activityId="triage" />)

    selectNode('g')
    await user.type(screen.getByTestId('field-link'), 'assess')
    await user.click(screen.getByTestId('field-link-option-assessment'))
    await user.click(screen.getByTestId('field-link-clear'))

    expect(h.open.document.snapshot().activities['triage']?.nodes['g']?.link).toBeUndefined()
    expect(screen.getByTestId('field-link')).toBeInTheDocument()
  })

  it('reports a target that has since been deleted', async () => {
    const project = seed()
    const triage = project.activities['triage']!
    triage.nodes['g'] = { id: 'g', type: 'goto', link: 'deleted-activity', ui: { x: 0, y: 100 } }
    triage.nodeOrder.push('g')
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="triage" />)

    selectNode('g')
    expect(screen.getByTestId('field-link-missing')).toBeInTheDocument()
  })

  it('shows no link field on a node that is not a goto', async () => {
    const user = userEvent.setup()
    const h = await withGoto()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('add-note'))
    expect(screen.queryByTestId('field-link')).not.toBeInTheDocument()
  })

  it('is read-only without write capability', async () => {
    const h = await withGoto()
    h.open.document.transact((tx) =>
      tx.updateNode('triage', {
        id: 'g',
        type: 'goto',
        link: 'assessment',
        ui: { x: 0, y: 100 },
      }),
    )
    h.identity.setCapabilities(['project.read'])
    renderWith(h, <ActivityEditor activityId="triage" />)

    selectNode('g')
    expect(screen.getByTestId('field-link-current')).toHaveTextContent('Assessment')
    expect(screen.queryByTestId('field-link-change')).not.toBeInTheDocument()
    expect(screen.queryByTestId('field-link-clear')).not.toBeInTheDocument()
  })
})

describe('activity settings and delete', () => {
  it('keeps the process of a drawn page as written, shown as the process it starts (C3)', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['reg-process'] = decodeActivity(
      { id: 'reg-process', process: 'registration', nodes: [{ id: 's', type: 'start' }] },
      'en',
    )
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="reg-process" />)

    await user.click(screen.getByTestId('configure-activity'))
    expect(screen.getByTestId('act-labels-page-process')).toHaveTextContent('Starts registration')
    expect(screen.queryByTestId('act-labels-chip-registration')).not.toBeInTheDocument()
    const reg = h.open.document.snapshot().activities['reg-process']
    expect(reg?.process).toBe('registration')
    expect(reg?.labels).toBeUndefined()
  })

  it('reads the process: of an activity_start page as a process label, and X clears it with the labels', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['reg-old'] = decodeActivity(
      {
        id: 'reg-old',
        process: 'registration',
        labels: ['child'],
        nodes: [{ id: 's', type: 'activity_start' }],
      },
      'en',
    )
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="reg-old" />)

    await user.click(screen.getByTestId('configure-activity'))
    expect(screen.getByTestId('act-labels-legacy-process')).toHaveTextContent(
      'Process registration',
    )
    await user.click(screen.getByTestId('act-labels-clear-process'))
    let reg = h.open.document.snapshot().activities['reg-old']
    expect(reg?.process).toBeUndefined()
    expect(reg?.labels).toEqual(['child'])
    expect(screen.queryByTestId('act-labels-legacy-process')).not.toBeInTheDocument()
    h.open.document.undo.undo()
    reg = h.open.document.snapshot().activities['reg-old']
    expect(reg?.process).toBe('registration')
  })

  it('clears the process of a drawn segment page: every drawn page of its intervention becomes a row, one undo (C5)', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['reg-process'] = createProcessActivity({
      id: 'reg-process',
      process: 'registration',
      calls: ['triage'],
    })
    project.activities['reg-process']!.labels = ['registration', 'child']
    project.activities['tri-process'] = createProcessActivity({
      id: 'tri-process',
      process: 'triage',
    })
    project.interventions = [
      {
        id: 'iv',
        trigger: { mode: 'on-demand' },
        activities: [{ ref: 'reg-process' }, { ref: 'tri-process' }],
      },
    ]
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="reg-process" />)

    await user.click(screen.getByTestId('configure-activity'))
    await user.click(screen.getByTestId('act-labels-clear-process'))
    let snapshot = h.open.document.snapshot()
    expect(snapshot.activities['reg-process']?.labels).toEqual(['child'])
    expect(snapshot.activities['reg-process']?.process).toBeUndefined()
    expect(snapshot.activities['reg-process']?.nodes['start']?.type).toBe('activity_start')
    // The other drawn page is a row too, unchanged, so it is not E_SEGMENT_MIXED.
    expect(snapshot.activities['tri-process']?.process).toBe('triage')
    expect(snapshot.interventions[0]?.activities).toEqual([])
    expect(snapshot.interventions[0]?.segments).toEqual([
      { process: 'triage', activity: 'tri-process' },
      { process: 'registration', activity: 'reg-process' },
    ])

    h.open.document.undo.undo()
    snapshot = h.open.document.snapshot()
    expect(snapshot.activities['reg-process']?.labels).toEqual(['registration', 'child'])
    expect(snapshot.activities['reg-process']?.process).toBe('registration')
    expect(snapshot.activities['reg-process']?.nodes['start']?.type).toBe('start')
    expect(snapshot.interventions[0]?.activities).toEqual([
      { ref: 'reg-process' },
      { ref: 'tri-process' },
    ])
    expect(snapshot.interventions[0]?.segments).toBeUndefined()
  })

  it('sets the name, applicability and intent from the gear, and saves them on the activity', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)

    await user.click(screen.getByTestId('configure-activity'))
    expect(screen.getByTestId('activity-settings')).toBeInTheDocument()
    expect(screen.getByTestId('act-name')).toHaveAttribute('placeholder', 'triage')
    await user.type(screen.getByTestId('act-name'), 'triage_page')
    await user.type(screen.getByTestId('act-intent'), 'Children under five')
    typeCql(screen.getByTestId('act-cql'), 'AgeInMonths() < 60')
    await user.click(screen.getByTestId('activity-settings-save'))
    expect(screen.queryByTestId('activity-settings')).not.toBeInTheDocument()

    const activity = h.open.document.snapshot().activities['triage']
    expect(activity?.name).toBe('triage_page')
    expect(activity?.applicability).toEqual({
      intent: { en: 'Children under five' },
      expression: 'AgeInMonths() < 60',
    })
    await h.runtime.save(h.open)
    const yaml = (await h.persistence.read(h.open.ref))['activities/triage.activity.yaml']
    expect(yaml).toContain('name: triage_page')
    expect(yaml).toContain('applicability: AgeInMonths() < 60')
    expect(yaml).toContain('intent: Children under five')
  })

  it('shows the activity on its root node, with a way into the settings', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('s')
    expect(screen.getByTestId('activity-summary')).toHaveTextContent('Triage')
    await user.click(screen.getByTestId('root-activity-settings'))
    expect(screen.getByTestId('activity-settings')).toBeInTheDocument()
  })

  it('deletes an activity after confirmation, takes it off interventions, and undo restores it', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['caller'] = {
      id: 'caller',
      title: { en: 'Caller' },
      nodeOrder: ['s', 'g'],
      edgeOrder: [],
      nodes: {
        s: { id: 's', type: 'activity_start', ui: { x: 0, y: 0 } },
        g: { id: 'g', type: 'goto', link: 'triage', ui: { x: 0, y: 100 } },
      },
      edges: {},
    }
    project.interventions = [
      {
        id: 'iv',
        title: { en: 'Sick child' },
        trigger: { mode: 'on-demand' },
        activities: [{ ref: 'triage' }, { ref: 'caller' }],
      },
    ]
    const h = await harness(project)
    let deleted = false
    renderWith(h, <ActivityEditor activityId="triage" onDeleted={() => (deleted = true)} />)

    await user.click(screen.getByTestId('delete-activity'))
    expect(screen.getByTestId('delete-activity-listed-by')).toHaveTextContent('Sick child')
    expect(screen.getByTestId('delete-activity-linked-from')).toHaveTextContent('Caller')
    await user.click(screen.getByTestId('delete-activity-cancel'))
    expect(h.open.document.snapshot().activities['triage']).toBeDefined()

    await user.click(screen.getByTestId('delete-activity'))
    await user.click(screen.getByTestId('delete-activity-confirm'))
    const after = h.open.document.snapshot()
    expect(after.activities['triage']).toBeUndefined()
    expect(after.interventions[0]?.activities).toEqual([{ ref: 'caller' }])
    expect(after.activities['caller']?.nodes['g']?.link).toBe('triage')
    expect(deleted).toBe(true)

    h.open.document.undo.undo()
    const restored = h.open.document.snapshot()
    expect(restored.activities['triage']).toBeDefined()
    expect(restored.interventions[0]?.activities).toEqual([{ ref: 'triage' }, { ref: 'caller' }])
  })
})

describe('node text', () => {
  it('wraps to the viewer preference and shows the full text on hover', async () => {
    const project = seed()
    project.activities['triage']!.nodes['s']!.label = { en: 'A long clinical question that wraps' }
    const h = await harness(project)
    const listeners = new Set<() => void>()
    let lines = 3
    const preferences = {
      current: () => ({ ...DEFAULT_PREFERENCES, labelLines: lines }),
      update: () => undefined,
      onChange: (cb: () => void) => {
        listeners.add(cb)
        return () => listeners.delete(cb)
      },
    }
    render(
      <TriccRuntimeProvider runtime={h.runtime} preferences={preferences}>
        <OpenProjectProvider project={h.open}>
          <ActivityEditor activityId="triage" />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    const editor = screen.getByTestId('activity-editor')
    expect(editor.style.getPropertyValue('--tricc-label-lines')).toBe('3')
    lines = 5
    act(() => listeners.forEach((l) => l()))
    expect(editor.style.getPropertyValue('--tricc-label-lines')).toBe('5')
  })
})

describe('diagram style', () => {
  it('draws a decision as a rhombus in flowchart style and a rectangle in BPMN style', async () => {
    const project = seed()
    const triage = project.activities['triage']!
    triage.nodes['r'] = { id: 'r', type: 'rhombus', ui: { x: 0, y: 100 } }
    triage.nodeOrder.push('r')
    const h = await harness(project)
    const listeners = new Set<() => void>()
    let diagramStyle: DiagramStyle = 'flowchart'
    const preferences = {
      current: () => ({ ...DEFAULT_PREFERENCES, diagramStyle }),
      update: () => undefined,
      onChange: (cb: () => void) => {
        listeners.add(cb)
        return () => listeners.delete(cb)
      },
    }
    render(
      <TriccRuntimeProvider runtime={h.runtime} preferences={preferences}>
        <OpenProjectProvider project={h.open}>
          <ActivityEditor activityId="triage" />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    expect(screen.getByTestId('node-r')).toHaveClass('tricc-node--diamond')
    diagramStyle = 'bpmn'
    act(() => listeners.forEach((l) => l()))
    expect(screen.getByTestId('node-r')).toHaveClass('tricc-node--decision')
    expect(screen.getByTestId('node-r')).not.toHaveClass('tricc-node--diamond')
  })
})

describe('the start node is the activity', () => {
  it('shows the activity title on the root, and no Name field on sequence nodes', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    expect(screen.getByTestId('node-s-label')).toHaveTextContent('Triage')

    selectNode('s')
    expect(screen.getByTestId('activity-summary')).toBeInTheDocument()
    expect(screen.queryByTestId('field-name')).not.toBeInTheDocument()
    expect(screen.queryByTestId('field-label')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('tab-nodes'))
    await user.click(screen.getByTestId('add-activity_end'))
    expect(screen.getByTestId('node-properties')).toHaveTextContent('activity_end')
    expect(screen.queryByTestId('field-name')).not.toBeInTheDocument()
    expect(
      h.open.document.snapshot().activities['triage']?.nodes['n-activity_end']?.name,
    ).toBeUndefined()
  })

  it('a renamed activity shows its new title on the root node', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    await user.click(screen.getByTestId('configure-activity'))
    await user.clear(screen.getByTestId('act-title'))
    await user.type(screen.getByTestId('act-title'), 'Danger signs')
    expect(screen.getByTestId('node-s-label')).toHaveTextContent('Danger signs')
  })
})

describe('data dictionary', () => {
  const URL = 'https://tricc.org/CodeSystem/test'
  function withWeight(): Project {
    const project = seed()
    project.codeSystems[URL] = {
      id: 'test',
      url: URL,
      name: 'test',
      status: 'draft',
      content: 'complete',
      concepts: {
        weight: {
          system: URL,
          code: 'weight',
          display: 'Weight (kg)',
          designations: [],
          dataType: 'decimal',
        },
      },
      conceptOrder: ['weight'],
    }
    project.defaultCodeSystem = URL
    const triage = project.activities['triage']!
    triage.nodes['w'] = { id: 'w', type: 'decimal', name: 'weight', ui: { x: 0, y: 100 } }
    triage.nodeOrder.push('w')
    return project
  }

  it('lists concepts in a table, and adds one through the dialog', async () => {
    const user = userEvent.setup()
    const h = await harness()
    let open: { system: string; code: string } | undefined
    const view = () => <DictionaryView open={open} onOpen={(k) => (open = k)} />
    const { rerender } = renderWith(h, view())
    expect(screen.getByTestId('no-concepts')).toBeInTheDocument()
    await user.click(screen.getByTestId('concept-add'))
    expect(screen.getByTestId('concept-dialog-save')).toBeDisabled()
    await user.type(screen.getByTestId('concept-code'), 'fever')
    await user.type(screen.getByTestId('concept-display'), 'Fever')
    await user.type(screen.getByTestId('concept-q-display'), 'Has the child had fever?')
    // Nothing is stored until Save.
    expect(Object.keys(h.open.document.snapshot().codeSystems)).toHaveLength(0)
    await user.click(screen.getByTestId('concept-dialog-save'))
    rerender(
      <TriccRuntimeProvider runtime={h.runtime}>
        <OpenProjectProvider project={h.open}>{view()}</OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    const snapshot = h.open.document.snapshot()
    const cs = Object.values(snapshot.codeSystems)[0]!
    expect(snapshot.defaultCodeSystem).toBe(cs.url)
    expect(cs.concepts['fever']?.display).toBe('Fever')
    expect(screen.getByTestId('concept-row-fever')).toHaveTextContent('Has the child had fever?')
    expect(screen.queryByTestId('concept-dialog')).not.toBeInTheDocument()
  })

  it('edits in a dialog: Cancel discards, Save stores, delete waits until unused', async () => {
    const user = userEvent.setup()
    const h = await harness(withWeight())
    renderWith(h, <DictionaryView open={{ system: URL, code: 'weight' }} onOpen={() => {}} />)
    await user.clear(screen.getByTestId('concept-display'))
    await user.type(screen.getByTestId('concept-display'), 'Body weight')
    await user.click(screen.getByTestId('concept-dialog-cancel'))
    expect(h.open.document.snapshot().codeSystems[URL]!.concepts['weight']!.display).toBe(
      'Weight (kg)',
    )
  })

  it('saves texts and type from the dialog, and offers concept types from preferences', async () => {
    const user = userEvent.setup()
    const h = await harness(withWeight())
    renderWith(h, <DictionaryView open={{ system: URL, code: 'weight' }} onOpen={() => {}} />)
    expect(screen.getByTestId('concept-delete')).toBeDisabled()
    await user.type(screen.getByTestId('concept-hint'), 'In kilograms')
    await user.click(screen.getByTestId('concept-tab-basic'))
    await user.click(screen.getByTestId('concept-type'))
    await user.click(await screen.findByTestId('concept-type-option-Vital'))
    await user.click(screen.getByTestId('concept-dialog-save'))
    const concept = h.open.document.snapshot().codeSystems[URL]!.concepts['weight']!
    expect(concept.conceptType).toBe('Vital')
    expect(concept.designations).toEqual([
      {
        language: 'en',
        use: { system: 'https://tricc.org/CodeSystem/designation-use', code: 'hint' },
        value: 'In kilograms',
      },
    ])
  })

  it('translates in a project language tab, the default text as placeholder (concept-language-tabs)', async () => {
    const user = userEvent.setup()
    const project = withWeight()
    project.languages = { default: 'en', available: ['en', 'fr'] }
    const q = { system: 'https://tricc.org/CodeSystem/designation-use', code: 'q-display' }
    project.codeSystems[URL]!.concepts['weight']!.designations = [
      { language: 'en', use: q, value: 'Weigh the child' },
    ]
    const h = await harness(project)
    renderWith(h, <DictionaryView open={{ system: URL, code: 'weight' }} onOpen={() => {}} />)
    expect(screen.getByTestId('concept-text-langs')).toHaveAttribute('data-value', 'en')
    expect(screen.getByTestId('concept-flavour-add')).toBeInTheDocument()
    await user.click(screen.getByTestId('concept-text-lang-fr'))
    expect(screen.getByTestId('concept-text-langs')).toHaveAttribute('data-value', 'fr')
    expect(screen.queryByTestId('concept-flavour-add')).not.toBeInTheDocument()
    expect(screen.getByTestId('concept-text-display')).toHaveAttribute('placeholder', 'Weight (kg)')
    await user.type(screen.getByTestId('concept-q-display'), 'Pesez l’enfant')
    await user.type(screen.getByTestId('concept-text-display'), 'Poids (kg)')
    expect(screen.getByTestId('concept-flavour-tab-default')).toHaveTextContent('Pesez l’enfant')
    await user.click(screen.getByTestId('concept-dialog-save'))
    const saved = h.open.document.snapshot().codeSystems[URL]!.concepts['weight']!
    expect(saved.display).toBe('Weight (kg)')
    expect(saved.designations).toEqual([
      { language: 'en', use: q, value: 'Weigh the child' },
      { language: 'fr', use: q, value: 'Pesez l’enfant' },
      {
        language: 'fr',
        use: { system: 'http://terminology.hl7.org/CodeSystem/designation-usage', code: 'display' },
        value: 'Poids (kg)',
      },
    ])
  })

  it('a language only the concept has: Remove texts drops it, Add to project lists it', async () => {
    const user = userEvent.setup()
    const project = withWeight()
    const q = { system: 'https://tricc.org/CodeSystem/designation-use', code: 'q-display' }
    project.codeSystems[URL]!.concepts['weight']!.designations = [
      { language: 'fr', use: q, value: 'Pesez l’enfant' },
      { language: 'sw', use: q, value: 'Pima mtoto' },
    ]
    const h = await harness(project)
    renderWith(h, <DictionaryView open={{ system: URL, code: 'weight' }} onOpen={() => {}} />)
    await user.click(screen.getByTestId('concept-text-lang-fr'))
    expect(screen.getByTestId('concept-text-lang-fr')).toHaveTextContent('not in project')
    await user.click(screen.getByTestId('concept-text-lang-remove'))
    expect(screen.queryByTestId('concept-text-lang-fr')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('concept-text-lang-sw'))
    await user.click(screen.getByTestId('concept-text-lang-add'))
    expect(screen.getByTestId('concept-text-lang-sw')).not.toHaveTextContent('not in project')
    await user.click(screen.getByTestId('concept-dialog-save'))
    const snap = h.open.document.snapshot()
    expect(snap.codeSystems[URL]!.concepts['weight']!.designations).toEqual([
      { language: 'sw', use: q, value: 'Pima mtoto' },
    ])
    expect(snap.languages.available).toContain('sw')
  })

  it('shows a node concept in short and edits it in the same dialog', async () => {
    const user = userEvent.setup()
    const h = await harness(withWeight())
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('w')
    expect(screen.getByTestId('concept-card-code')).toHaveTextContent('weight')
    await user.click(screen.getByTestId('concept-edit'))
    await user.type(screen.getByTestId('concept-q-display'), 'Weigh the child')
    await user.click(screen.getByTestId('concept-dialog-save'))
    expect(screen.getByTestId('concept-card-q-display')).toHaveTextContent('Weigh the child')
    expect(screen.getByTestId('node-w-label')).toHaveTextContent('Weigh the child')
  })
})

describe('texts live in the dictionary', () => {
  it('moves an imported question text into a concept named by the question', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityNavigator selected={undefined} onSelect={() => {}} />)
    const yaml = [
      'id: weight',
      'title: Weight measurement',
      'nodes:',
      '  - id: s',
      '    type: activity_start',
      '  - id: w',
      '    type: decimal',
      '    name: weight_kg',
      '    label: Weight (kg)',
      '    hint: Use a calibrated scale',
      '',
    ].join('\n')
    await user.upload(
      screen.getByTestId('import-activity-file'),
      new File([yaml], 'weight.activity.yaml', { type: 'text/yaml' }),
    )
    await waitFor(() => expect(screen.getByTestId('import-confirm')).toBeEnabled())
    await user.click(screen.getByTestId('import-confirm'))
    const snapshot = h.open.document.snapshot()
    const cs = Object.values(snapshot.codeSystems)[0]!
    expect(cs.concepts['weight_kg']?.display).toBe('Weight (kg)')
    expect(cs.concepts['weight_kg']?.designations[0]?.value).toBe('Use a calibrated scale')
    expect(snapshot.activities['weight']?.nodes['w']).not.toHaveProperty('label')
  })

  it('creating a concept from a node moves its label into the concept, and hides the inline fields', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    await user.click(screen.getByTestId('add-integer'))
    await user.clear(screen.getByTestId('field-name'))
    await user.type(screen.getByTestId('field-name'), 'age_years')
    await user.type(screen.getByTestId('field-label'), 'Age in years')
    await user.click(screen.getByTestId('concept-create'))
    expect(screen.getByTestId('concept-code')).toHaveValue('age_years')
    expect(screen.getByTestId('concept-display')).toHaveValue('Age in years')
    await user.click(screen.getByTestId('concept-dialog-save'))
    const snapshot = h.open.document.snapshot()
    const cs = Object.values(snapshot.codeSystems)[0]!
    expect(cs.concepts['age_years']?.display).toBe('Age in years')
    expect(snapshot.activities['triage']?.nodes['n-integer']).not.toHaveProperty('label')
    expect(screen.queryByTestId('field-label')).not.toBeInTheDocument()
    expect(screen.queryByTestId('field-hint')).not.toBeInTheDocument()
    expect(screen.getByTestId('node-n-integer-label')).toHaveTextContent('Age in years')
  })

  it('a node named with a setting gets an abstract concept, never one picked by search', async () => {
    // feature/20261106-block-outputs-and-abstract-concepts.md §1.3
    const user = userEvent.setup()
    const project = seed()
    const block = createBlock({ id: 'order-test', title: 'Order test' })
    block.params = [{ name: 'test', type: 'choice', options: ['malaria', 'urine'], required: true }]
    block.nodes['msg'] = {
      id: 'msg',
      type: 'note',
      name: 'msg_test_ordered_{{test}}',
      label: { en: 'Test ordered: {{test}}' },
      ui: { x: 0, y: 120 },
    }
    block.nodeOrder.push('msg')
    project.activities['order-test'] = block
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="order-test" />)
    selectNode('msg')
    expect(screen.queryByTestId('field-concept')).not.toBeInTheDocument()
    expect(screen.getByTestId('concept-create')).toHaveTextContent(
      'Create abstract concept “msg_test_ordered_{{test}}”',
    )
    await user.click(screen.getByTestId('concept-create'))
    expect(screen.getByTestId('concept-code')).toHaveValue('msg_test_ordered_{{test}}')
    expect(screen.getByTestId('concept-abstract')).toHaveTextContent('Order test')
    await user.click(screen.getByTestId('concept-dialog-save'))
    const snapshot = h.open.document.snapshot()
    const cs = Object.values(snapshot.codeSystems)[0]!
    expect(cs.concepts['msg_test_ordered_{{test}}']).toMatchObject({
      display: 'Test ordered: {{test}}',
      kind: 'template',
      notSelectable: true,
      owner: 'order-test',
    })
    const node = snapshot.activities['order-test']!.nodes['msg']!
    expect(node.name).toBe('msg_test_ordered_{{test}}')
    expect(node).not.toHaveProperty('label')
    expect(node).not.toHaveProperty('concept')
  })
})

describe('flavours: other questionnaire texts of a concept', () => {
  const url = 'https://tricc.org/CodeSystem/test'
  const q = { system: 'https://tricc.org/CodeSystem/designation-use', code: 'q-display' }
  const flavourUrl = 'https://tricc.org/StructureDefinition/designation-flavour'
  type Designations = Project['codeSystems'][string]['concepts'][string]['designations']
  function repeated(designations: Designations, flavour?: string) {
    const project = seed()
    project.codeSystems[url] = {
      id: 'test',
      url,
      status: 'draft',
      content: 'complete',
      concepts: { temp: { system: url, code: 'temp', display: 'Temperature', designations } },
      conceptOrder: ['temp'],
    }
    const concept = { system: url, code: 'temp' }
    const triage = project.activities['triage']!
    triage.nodeOrder.push('t1', 't2')
    triage.nodes['t1'] = { id: 't1', type: 'decimal', name: 'temp', concept, ui: { x: 0, y: 100 } }
    triage.nodes['t2'] = {
      id: 't2',
      type: 'decimal',
      name: 'temp',
      concept,
      repeat: 2,
      ...(flavour ? { flavour } : {}),
      ui: { x: 0, y: 200 },
    }
    return project
  }
  const base = { language: 'en', use: q, value: 'Measure the temperature' }
  /** Pick from a shadcn (Radix) select: open it, then click the option. */
  async function pick(user: ReturnType<typeof userEvent.setup>, trigger: string, option: string) {
    await user.click(screen.getByTestId(trigger))
    await user.click(await screen.findByTestId(option))
  }
  const again = {
    language: 'en',
    use: q,
    value: 'Measure it again',
    extension: [{ url: flavourUrl, valueCode: 'again' }],
  }

  it('a node picks a flavour under its concept, and the canvas shows it', async () => {
    const user = userEvent.setup()
    const h = await harness(repeated([base, again]))
    renderWith(h, <ActivityEditor activityId="triage" />)
    expect(screen.getByTestId('node-t2-label')).toHaveTextContent('Measure the temperature')
    selectNode('t2')
    await pick(user, 'field-flavour', 'field-flavour-option-again')
    expect(h.open.document.snapshot().activities['triage']!.nodes['t2']!.flavour).toBe('again')
    expect(screen.getByTestId('node-t2-label')).toHaveTextContent('Measure it again')
    expect(screen.getByTestId('node-t2-flavour')).toHaveTextContent('again')
    expect(screen.getByTestId('node-t1-label')).toHaveTextContent('Measure the temperature')
    await pick(user, 'field-flavour', 'field-flavour-option-default')
    expect(h.open.document.snapshot().activities['triage']!.nodes['t2']).not.toHaveProperty(
      'flavour',
    )
  })

  it('each flavour has its own text in every language tab (develop #9a63bf5, as language tabs)', async () => {
    const user = userEvent.setup()
    const frDefault = { language: 'fr', use: q, value: 'Mesurer la température' }
    const frAgain = { ...again, language: 'fr', value: 'La mesurer encore' }
    const project = repeated([base, again, frDefault, frAgain])
    project.languages = { default: 'en', available: ['en', 'fr', 'sw'] }
    const h = await harness(project)
    renderWith(h, <DictionaryView open={{ system: url, code: 'temp' }} onOpen={() => {}} />)
    await user.click(screen.getByTestId('concept-tab-flavours'))
    // In French, the default texts and the flavour each show their own translation.
    await user.click(screen.getByTestId('concept-text-lang-fr'))
    expect(screen.getByTestId('concept-flavour-tab-default')).toHaveTextContent(
      'Mesurer la température',
    )
    expect(screen.getByTestId('concept-flavour-tab-0')).toHaveTextContent('La mesurer encore')
    // The flavour is translated into Swahili, where the default texts are not.
    await user.click(screen.getByTestId('concept-text-lang-sw'))
    await user.click(screen.getByTestId('concept-flavour-tab-0'))
    await user.type(screen.getByTestId('concept-q-display'), 'Pima tena')
    // Clearing the flavour's French leaves the default French.
    await user.click(screen.getByTestId('concept-text-lang-fr'))
    await user.click(screen.getByTestId('concept-flavour-tab-0'))
    await user.clear(screen.getByTestId('concept-q-display'))
    await user.click(screen.getByTestId('concept-dialog-save'))
    const saved = h.open.document.snapshot().codeSystems[url]!.concepts['temp']!.designations
    expect(saved).toEqual([
      base,
      again,
      frDefault,
      {
        language: 'sw',
        use: q,
        value: 'Pima tena',
        extension: [{ url: flavourUrl, valueCode: 'again' }],
      },
    ])
  })

  it('opened from a node, the concept shows the same language tabs, and keeps other texts on Save', async () => {
    const user = userEvent.setup()
    const fr = { language: 'fr', use: q, value: 'Mesurer la température' }
    const community = {
      language: 'en',
      use: q,
      value: 'Community wording',
      extension: [
        {
          url: 'https://tricc.org/StructureDefinition/designation-intervention',
          valueCode: 'community',
        },
      ],
    }
    const project = repeated([base, fr, community])
    project.languages = { default: 'en', available: ['en', 'fr'] }
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('t1')
    await user.click(screen.getByTestId('concept-edit'))
    expect(screen.getByTestId('concept-text-lang-fr')).toBeInTheDocument()
    expect(screen.getByTestId('concept-text-langs')).toHaveAttribute('data-value', 'en')
    await user.type(screen.getByTestId('concept-hint'), 'Axillary')
    await user.click(screen.getByTestId('concept-dialog-save'))
    const saved = h.open.document.snapshot().codeSystems[url]!.concepts['temp']!.designations
    expect(saved.slice(0, 3)).toEqual([base, fr, community])
    expect(saved[3]).toMatchObject({ language: 'en', value: 'Axillary' })
  })

  it('New flavour… opens the concept on a new flavour with its own texts, and the node shows it', async () => {
    const user = userEvent.setup()
    const h = await harness(repeated([base]))
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('t2')
    await user.click(screen.getByTestId('field-flavour-new'))
    expect(screen.getByTestId('concept-dialog')).toBeVisible()
    expect(screen.getByTestId('concept-flavour')).toHaveAttribute('data-value', 'repeat_2')
    expect(screen.getByTestId('concept-flavour-name')).toHaveValue('repeat_2')
    // Prefilled with the text the node showed, to reword.
    expect(screen.getByTestId('concept-q-display')).toHaveValue('Measure the temperature')
    await user.clear(screen.getByTestId('concept-flavour-name'))
    await user.type(screen.getByTestId('concept-flavour-name'), 'second')
    await user.clear(screen.getByTestId('concept-q-display'))
    await user.type(screen.getByTestId('concept-q-display'), 'Measure it again')
    await user.type(screen.getByTestId('concept-hint'), 'Axillary')
    await user.click(screen.getByTestId('concept-dialog-save'))
    const snapshot = h.open.document.snapshot()
    const designations = snapshot.codeSystems[url]!.concepts['temp']!.designations
    expect(designations).toHaveLength(3)
    expect(designations[1]).toMatchObject({ value: 'Measure it again' })
    expect(designations[1]!.extension).toEqual([{ url: flavourUrl, valueCode: 'second' }])
    expect(designations[2]).toMatchObject({ value: 'Axillary', use: { code: 'hint' } })
    expect(designations[2]!.extension).toEqual([{ url: flavourUrl, valueCode: 'second' }])
    expect(snapshot.activities['triage']!.nodes['t2']!.flavour).toBe('second')
    expect(screen.getByTestId('node-t2-label')).toHaveTextContent('Measure it again')
    expect(screen.getByTestId('node-t1-label')).toHaveTextContent('Measure the temperature')
  })

  it('Edit texts… opens the concept on the node flavour; a rename carries the nodes along', async () => {
    const user = userEvent.setup()
    const h = await harness(repeated([base, again], 'again'))
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('t2')
    await user.click(screen.getByTestId('field-flavour-edit'))
    expect(screen.getByTestId('concept-flavour')).toHaveAttribute('data-value', 'again')
    expect(screen.getByTestId('concept-q-display')).toHaveValue('Measure it again')
    expect(screen.getByTestId('concept-flavour-uses')).toHaveTextContent('1 question')
    await user.clear(screen.getByTestId('concept-flavour-name'))
    await user.type(screen.getByTestId('concept-flavour-name'), 'second')
    await user.click(screen.getByTestId('concept-dialog-save'))
    expect(h.open.document.snapshot().activities['triage']!.nodes['t2']!.flavour).toBe('second')
    expect(screen.getByTestId('node-t2-label')).toHaveTextContent('Measure it again')
  })

  it('the concept editor switches between flavours under the display, and checks them', async () => {
    const user = userEvent.setup()
    const h = await harness(repeated([base, again]))
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('t1')
    await user.click(screen.getByTestId('concept-edit'))
    expect(screen.getByTestId('concept-flavour')).toHaveAttribute('data-value', '')
    expect(screen.getByTestId('concept-q-display')).toHaveValue('Measure the temperature')
    // The flavours are vertical tabs: + New flavour, Default, then each with its name and text.
    const list = screen.getByRole('tablist', { name: 'Flavours' })
    expect(
      within(list)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['DefaultMeasure the temperature', 'againMeasure it again'])
    expect(screen.getByTestId('concept-flavour-tab-default')).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await user.click(screen.getByTestId('concept-flavour-tab-0'))
    expect(screen.getByTestId('concept-flavour-tab-0')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('concept-q-display')).toHaveValue('Measure it again')
    // Escape closes an open select menu, not the concept dialog under it.
    await user.click(screen.getByTestId('concept-tab-basic'))
    await user.click(screen.getByTestId('concept-data-type'))
    expect(await screen.findByTestId('concept-data-type-option-none')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('concept-data-type-option-none')).not.toBeInTheDocument()
    expect(screen.getByTestId('concept-dialog')).toBeVisible()
    await user.click(screen.getByTestId('concept-tab-flavours'))
    // An empty field of a flavour shows what it falls back to.
    expect(screen.getByTestId('concept-hint')).toHaveValue('')
    await user.click(screen.getByTestId('concept-flavour-tab-default'))
    expect(screen.getByTestId('concept-q-display')).toHaveValue('Measure the temperature')

    // A new flavour, emptied: Save waits for a text. A bad name too.
    await user.click(screen.getByTestId('concept-flavour-add'))
    expect(screen.getByTestId('concept-flavour')).toHaveAttribute('data-value', 'flavour')
    await user.clear(screen.getByTestId('concept-q-display'))
    expect(screen.getByTestId('concept-dialog-save')).toBeDisabled()
    expect(screen.getByTestId('concept-dialog-error')).toHaveTextContent('"flavour"')
    await user.type(screen.getByTestId('concept-help'), 'Use the thermometer')
    expect(screen.getByTestId('concept-dialog-save')).toBeEnabled()
    await user.type(screen.getByTestId('concept-flavour-name'), ' X')
    expect(screen.getByTestId('concept-dialog-save')).toBeDisabled()
    await user.click(screen.getByTestId('concept-flavour-remove'))
    expect(screen.getByTestId('concept-flavour')).toHaveAttribute('data-value', '')
    expect(screen.getByTestId('concept-dialog-save')).toBeEnabled()
  })
})

describe('Ctrl+M opens the concept of the selected node', () => {
  const url = 'https://tricc.org/CodeSystem/test'
  function withTemp(): Project {
    const project = seed()
    project.codeSystems[url] = {
      id: 'test',
      url,
      status: 'draft',
      content: 'complete',
      concepts: {
        temp: { system: url, code: 'temp', display: 'Temperature', designations: [] },
      },
      conceptOrder: ['temp'],
    }
    const triage = project.activities['triage']!
    triage.nodeOrder.push('t', 'w')
    triage.nodes['t'] = {
      id: 't',
      type: 'decimal',
      name: 'temp',
      concept: { system: url, code: 'temp' },
      ui: { x: 0, y: 100 },
    }
    triage.nodes['w'] = { id: 'w', type: 'decimal', name: 'weight', ui: { x: 0, y: 200 } }
    return project
  }

  it('opens the concept dialog, even from another panel tab', async () => {
    const user = userEvent.setup()
    const h = await harness(withTemp())
    renderWith(h, <ActivityEditor activityId="triage" />)
    // Nothing selected: nothing opens.
    await user.keyboard('{Control>}m{/Control}')
    expect(screen.queryByTestId('concept-dialog')).not.toBeInTheDocument()
    selectNode('t')
    await user.click(screen.getByTestId('tab-nodes'))
    await user.keyboard('{Control>}m{/Control}')
    expect(screen.getByTestId('concept-dialog')).toBeVisible()
    expect(screen.getByTestId('concept-display')).toHaveValue('Temperature')
    // Not again while it is open, and not again when the panel shows Details later.
    await user.click(screen.getByTestId('concept-dialog-cancel'))
    expect(screen.queryByTestId('concept-dialog')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('tab-nodes'))
    await user.click(screen.getByTestId('tab-details'))
    expect(screen.queryByTestId('concept-dialog')).not.toBeInTheDocument()
  })

  it('offers to create the concept of a node that has none', async () => {
    const user = userEvent.setup()
    const h = await harness(withTemp())
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('w')
    await user.keyboard('{Control>}m{/Control}')
    expect(screen.getByTestId('concept-dialog')).toBeVisible()
    expect(screen.getByTestId('concept-code')).toHaveValue('weight')
  })
})

describe('project settings and delete', () => {
  it('renames through the gear: Cancel keeps the name, Save stores it and tells the host', async () => {
    const user = userEvent.setup()
    const h = await harness()
    const renamed: string[] = []
    renderWith(h, <ProjectOverview onRename={(name) => renamed.push(name)} />)
    await user.click(screen.getByTestId('configure-project'))
    await user.clear(screen.getByTestId('project-title'))
    await user.type(screen.getByTestId('project-title'), 'Abandoned')
    await user.click(screen.getByTestId('project-settings-cancel'))
    expect(h.open.document.snapshot().title).toEqual({ en: 'Test guideline' })

    await user.click(screen.getByTestId('configure-project'))
    await user.clear(screen.getByTestId('project-title'))
    await user.type(screen.getByTestId('project-title'), 'IMCI 2026')
    await user.click(screen.getByTestId('project-settings-save'))
    expect(h.open.document.snapshot().title).toEqual({ en: 'IMCI 2026' })
    expect(renamed).toEqual(['IMCI 2026'])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('IMCI 2026')
  })

  it('adds a project language in the settings, the default kept first (concept-language-tabs)', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ProjectOverview />)
    await user.click(screen.getByTestId('configure-project'))
    await user.type(screen.getByTestId('project-languages'), 'fr,')
    await user.click(screen.getByTestId('project-settings-save'))
    expect(h.open.document.snapshot().languages).toEqual({ default: 'en', available: ['en', 'fr'] })
  })

  it('shows the settings one tab at a time, and Save keeps what was typed in each tab', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ProjectOverview />)
    await user.click(screen.getByTestId('configure-project'))
    // General first; the other panels are hidden, and there is no Sharing tab without sharing.
    expect(screen.getByTestId('project-settings-panel-general')).toBeVisible()
    // The languages are on General too.
    expect(screen.getByTestId('project-languages')).toBeVisible()
    expect(screen.getByTestId('project-settings-panel-discussions')).not.toBeVisible()
    expect(screen.queryByTestId('project-settings-tab-sharing')).not.toBeInTheDocument()
    await user.clear(screen.getByTestId('project-title'))
    await user.type(screen.getByTestId('project-title'), 'IMCI 2026')
    await user.click(screen.getByTestId('project-settings-tab-audit'))
    expect(screen.getByTestId('project-settings-panel-general')).not.toBeVisible()
    const before = h.open.document.snapshot().audit === true
    await user.click(screen.getByTestId('project-audit'))
    await user.click(screen.getByTestId('project-settings-save'))
    const saved = h.open.document.snapshot()
    expect(saved.title).toEqual({ en: 'IMCI 2026' })
    expect(saved.audit === true).toBe(!before)
  })

  it('a concept text in a language the project lacks offers to add the language', async () => {
    const user = userEvent.setup()
    const project = seed()
    const url = 'https://tricc.org/CodeSystem/test'
    project.codeSystems[url] = {
      id: 'test',
      url,
      status: 'draft',
      content: 'complete',
      concepts: {
        weight: {
          system: url,
          code: 'weight',
          display: 'Weight',
          dataType: 'decimal',
          designations: [
            {
              language: 'pt',
              use: { system: 'https://tricc.org/CodeSystem/designation-use', code: 'q-display' },
              value: 'Peso',
            },
          ],
        },
      },
      conceptOrder: ['weight'],
    }
    const h = await harness(project)
    renderWith(h, <ProjectOverview />)
    await user.click(screen.getByTestId('tab-validation'))
    const row = screen.getByTestId('issue-concept.language-not-in-project')
    await user.click(within(row).getByTestId('issue-fix'))
    expect(h.open.document.snapshot().languages.available).toEqual(['en', 'pt'])
  })

  it('deletes only after confirmation, and says what happens to the files', async () => {
    const user = userEvent.setup()
    const h = await harness()
    let deleted = 0
    renderWith(
      h,
      <ProjectOverview onDelete={() => deleted++} deleteNote="The folder stays on disk." />,
    )
    await user.click(screen.getByTestId('delete-project'))
    expect(screen.getByTestId('delete-project-note')).toHaveTextContent('The folder stays on disk.')
    await user.click(screen.getByTestId('delete-project-cancel'))
    expect(deleted).toBe(0)
    await user.click(screen.getByTestId('delete-project'))
    await user.click(screen.getByTestId('delete-project-confirm'))
    expect(deleted).toBe(1)
  })

  it('hides the bin without a host delete, and when read-only', async () => {
    const h = await harness()
    h.identity.setCapabilities(['project.read'])
    renderWith(h, <ProjectOverview onDelete={() => {}} />)
    expect(screen.queryByTestId('delete-project')).not.toBeInTheDocument()
    expect(screen.getByTestId('configure-project')).toBeInTheDocument()
  })
})

describe('node fields', () => {
  function withGoto(): Project {
    const project = seed()
    project.activities['cough'] = {
      id: 'cough',
      title: { en: 'Cough' },
      nodeOrder: ['s'],
      edgeOrder: [],
      nodes: { s: { id: 's', type: 'activity_start', ui: { x: 0, y: 0 } } },
      edges: {},
    }
    const triage = project.activities['triage']!
    triage.nodes['g'] = { id: 'g', type: 'goto', link: 'cough', ui: { x: 0, y: 100 } }
    triage.nodes['r'] = { id: 'r', type: 'rhombus', name: 'old_decision', ui: { x: 200, y: 100 } }
    triage.nodeOrder.push('g', 'r')
    return project
  }

  it('sets a repeat on a question and on a goto', async () => {
    const user = userEvent.setup()
    const h = await harness(withGoto())
    renderWith(h, <ActivityEditor activityId="triage" />)
    await user.click(screen.getByTestId('add-integer'))
    await user.type(screen.getByTestId('field-repeat'), '3')
    selectNode('g')
    await user.type(screen.getByTestId('field-repeat'), '2')
    const nodes = h.open.document.snapshot().activities['triage']!.nodes
    expect(nodes['n-integer']?.repeat).toBe(3)
    expect(nodes['g']?.repeat).toBe(2)
  })

  it('shows no name on a decision, and keeps the one a drawing gave it', async () => {
    const h = await harness(withGoto())
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('r')
    expect(screen.queryByTestId('field-name')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Internal id')).not.toBeInTheDocument()
    // The name stays in the document.
    expect(h.open.document.snapshot().activities['triage']!.nodes['r']?.name).toBe('old_decision')
  })

  it('shows no name on a goto', async () => {
    const h = await harness(withGoto())
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('g')
    expect(screen.queryByTestId('field-name')).not.toBeInTheDocument()
  })

  it('generates a hidden name for a new goto', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    await user.click(screen.getByTestId('add-goto'))
    expect(h.open.document.snapshot().activities['triage']!.nodes['n-goto']?.name).toBe('goto')
    expect(screen.queryByTestId('field-name')).not.toBeInTheDocument()
  })

  it('opens the activity a goto goes to from its details', async () => {
    const user = userEvent.setup()
    const h = await harness(withGoto())
    const opened: string[] = []
    renderWith(h, <ActivityEditor activityId="triage" onOpenActivity={(id) => opened.push(id)} />)
    selectNode('g')
    await user.click(screen.getByTestId('goto-open'))
    expect(opened).toEqual(['cough'])
  })

  it('opens the activity a goto goes to from the follow button on the node', async () => {
    const user = userEvent.setup()
    const h = await harness(withGoto())
    const opened: string[] = []
    renderWith(h, <ActivityEditor activityId="triage" onOpenActivity={(id) => opened.push(id)} />)
    await user.click(screen.getByTestId('goto-follow-g'))
    expect(opened).toEqual(['cough'])
  })

  it('shows no follow button when the target is missing or nothing can open it', async () => {
    const project = withGoto()
    project.activities['triage']!.nodes['g']!.link = 'gone'
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="triage" onOpenActivity={() => undefined} />)
    expect(screen.queryByTestId('goto-follow-g')).not.toBeInTheDocument()
    cleanup()
    const h2 = await harness(withGoto())
    renderWith(h2, <ActivityEditor activityId="triage" />)
    expect(screen.queryByTestId('goto-follow-g')).not.toBeInTheDocument()
  })

  it('lists the gotos that call an activity, on its start node and in its settings', async () => {
    const user = userEvent.setup()
    const project = withGoto()
    const triage = project.activities['triage']!
    triage.nodes['g2'] = { id: 'g2', type: 'goto', link: 'cough', ui: { x: 0, y: 200 } }
    triage.nodeOrder.push('g2')
    expect(goToCallers(project, 'cough')).toEqual([
      { activityId: 'triage', nodeId: 'g', label: 'Triage (1)' },
      { activityId: 'triage', nodeId: 'g2', label: 'Triage (2)' },
    ])
    expect(goToCallers(project, 'triage')).toEqual([])

    const h = await harness(project)
    const callers: string[] = []
    renderWith(
      h,
      <ActivityEditor activityId="cough" onOpenCaller={(a, n) => callers.push(`${a}/${n}`)} />,
    )
    selectNode('s')
    await user.click(screen.getByTestId('called-by-triage-g2'))
    await user.click(screen.getByTestId('root-activity-settings'))
    await user.click(
      within(screen.getByTestId('activity-settings')).getByTestId('called-by-triage-g'),
    )
    expect(callers).toEqual(['triage/g2', 'triage/g'])
    // Following a caller closes the settings.
    expect(screen.queryByTestId('activity-settings')).not.toBeInTheDocument()
  })
})

describe('comments on the diagram', () => {
  it('adds a coloured comment about a node, keeps it out of the guideline, and deletes it', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['triage']!.nodes['w'] = {
      id: 'w',
      type: 'decimal',
      name: 'weight',
      ui: { x: 0, y: 100 },
    }
    project.activities['triage']!.nodeOrder.push('w')
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="triage" />)
    await user.click(screen.getByTestId('add-comment'))
    await user.type(screen.getByTestId('comment-text'), 'Check the 9 kg threshold')
    await user.selectOptions(screen.getByTestId('comment-color'), 'pink')
    await user.selectOptions(screen.getByTestId('comment-node'), 'w')
    expect(screen.getByTestId('comment-comment')).toHaveTextContent('Check the 9 kg threshold')
    expect(screen.getByTestId('comment-comment')).toHaveAttribute('data-color', 'pink')

    const triage = h.open.document.snapshot().activities['triage']!
    expect(triage.ui?.comments).toEqual([
      expect.objectContaining({
        id: 'comment',
        text: 'Check the 9 kg threshold',
        color: 'pink',
        node: 'w',
      }),
    ])
    // Not a node, not an edge: conversion never sees it.
    expect(Object.keys(triage.nodes)).toEqual(['s', 'w'])
    expect(Object.keys(triage.edges)).toEqual([])
    await h.runtime.save(h.open)
    const yaml = (await h.persistence.read(h.open.ref))['activities/triage.activity.yaml']!
    expect(yaml).toMatch(/ui:\n(.|\n)*comments:/)

    await user.click(screen.getByTestId('comment-delete'))
    expect(h.open.document.snapshot().activities['triage']!.ui?.comments ?? []).toEqual([])
  })
})

describe('Show as', () => {
  function withCall(start: Partial<Project['activities'][string]['nodes'][string]> = {}): Project {
    const project = seed()
    project.activities['cough'] = {
      id: 'cough',
      title: { en: 'Cough' },
      nodeOrder: ['s'],
      edgeOrder: [],
      nodes: { s: { id: 's', type: 'activity_start', ui: { x: 0, y: 0 }, ...start } },
      edges: {},
    }
    const triage = project.activities['triage']!
    triage.nodes['g'] = { id: 'g', type: 'goto', link: 'cough', ui: { x: 0, y: 100 } }
    triage.nodeOrder.push('g')
    return project
  }

  it('sets a goto to Page, Inline, then back to Default, with its badge', async () => {
    const user = userEvent.setup()
    const h = await harness(withCall())
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('g')
    const select = screen.getByTestId('field-show-as')
    expect(
      within(select).getByRole('option', { name: 'Default (as the activity: Section)' }),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('node-g-show-as')).not.toBeInTheDocument()

    await user.selectOptions(select, 'page')
    const node = () => h.open.document.snapshot().activities['triage']!.nodes['g']!
    expect(node()).toMatchObject({ page: true, asGroup: true })
    expect(screen.getByTestId('node-g-show-as')).toHaveTextContent('Page')

    await user.selectOptions(screen.getByTestId('field-show-as'), 'inline')
    expect(node()).toMatchObject({ page: false, asGroup: false })
    await h.runtime.save(h.open)
    const yaml = (await h.persistence.read(h.open.ref))['activities/triage.activity.yaml']!
    expect(yaml).toMatch(/page: false/)
    expect(yaml).toMatch(/asGroup: false/)

    await user.selectOptions(screen.getByTestId('field-show-as'), '')
    expect(node().page).toBeUndefined()
    expect(node().asGroup).toBeUndefined()
    expect(screen.queryByTestId('node-g-show-as')).not.toBeInTheDocument()
  })

  it('labels Default on a goto with the called activity’s choice', async () => {
    const h = await harness(withCall({ page: true, asGroup: true }))
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('g')
    expect(
      within(screen.getByTestId('field-show-as')).getByRole('option', {
        name: 'Default (as the activity: Page)',
      }),
    ).toBeInTheDocument()
  })

  it('no longer offers instance -1 on a goto', async () => {
    const h = await harness(withCall())
    renderWith(h, <ActivityEditor activityId="triage" />)
    selectNode('g')
    expect(screen.getByTestId('field-instance')).toHaveAttribute('min', '0')
    expect(screen.getByTestId('field-instance-help')).toHaveTextContent('Show as: Inline')
  })

  it('sets an activity to Page from its settings', async () => {
    const user = userEvent.setup()
    const h = await harness(withCall())
    const project = h.open.document.snapshot()
    renderWith(
      h,
      <ActivitySettings
        activity={project.activities['cough']!}
        project={project}
        readOnly={false}
        onClose={() => undefined}
        onDeleted={() => undefined}
      />,
    )
    const select = screen.getByTestId('field-show-as')
    expect(within(select).getByRole('option', { name: 'Default (Section)' })).toBeInTheDocument()
    await user.selectOptions(select, 'page')
    expect(h.open.document.snapshot().activities['cough']!.nodes['s']).toMatchObject({
      page: true,
      asGroup: true,
    })
  })

  it('shows a group Inline: a dotted frame with its badge, then Default drops both fields', async () => {
    const user = userEvent.setup()
    const h = await harness()
    renderWith(h, <ActivityEditor activityId="triage" />)
    await user.click(screen.getByTestId('add-group'))
    await user.selectOptions(screen.getByTestId('field-show-as'), 'inline')
    const group = () => h.open.document.snapshot().activities['triage']!.groups![0]!
    expect(group()).toMatchObject({ page: false, asGroup: false })
    expect(screen.getByTestId('group-group')).toHaveAttribute('data-show-as', 'inline')
    expect(screen.getByTestId('group-group-show-as')).toHaveTextContent('Inline')
    await user.selectOptions(screen.getByTestId('field-show-as'), '')
    expect('page' in group()).toBe(false)
    expect('asGroup' in group()).toBe(false)
  })
})

describe('page groups', () => {
  it('adds a group, titles it through its concept, and ungroups keeping its nodes', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.activities['triage']!.nodes['q'] = {
      id: 'q',
      type: 'select_yesno',
      name: 'convulsions',
      ui: { x: 0, y: 100 },
    }
    project.activities['triage']!.nodeOrder.push('q')
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="triage" />)
    await user.click(screen.getByTestId('add-group'))
    expect(screen.getByTestId('group-properties')).toBeInTheDocument()
    await user.clear(screen.getByTestId('group-name'))
    await user.type(screen.getByTestId('group-name'), 'danger_signs')
    await user.type(screen.getByTestId('group-title'), 'Danger signs')
    await user.selectOptions(screen.getByTestId('group-color'), 'pink')
    expect(screen.getByTestId('group-group-title')).toHaveTextContent('Danger signs')

    const snap = h.open.document.snapshot()
    const group = snap.activities['triage']!.groups![0]!
    expect(group).toMatchObject({ id: 'group', name: 'danger_signs', color: 'pink' })
    expect(Object.values(snap.codeSystems)[0]!.concepts['danger_signs']?.display).toBe(
      'Danger signs',
    )

    // Membership is what tricc_oo reads; dragging into the frame sets it (e2e). Here directly.
    h.open.document.transact((tx) => tx.setNodeGroup('triage', 'q', 'group', 10, 40))
    await h.runtime.save(h.open)
    const yaml = (await h.persistence.read(h.open.ref))['activities/triage.activity.yaml']!
    expect(yaml).toMatch(/groups:\n {2}- id: group\n {4}name: danger_signs/)
    expect(yaml).toContain('group: group')

    await user.click(screen.getByTestId('group-ungroup'))
    const after = h.open.document.snapshot().activities['triage']!
    expect(after.groups).toBeUndefined()
    expect(after.nodes['q']?.group).toBeUndefined()
    expect(after.nodes['q']?.ui).toMatchObject({ x: group.x + 10, y: group.y + 40 })
  })
})

describe('hint and help marks', () => {
  it('shows a yellow (!) for a hint and a blue (?) for help, from the concept', async () => {
    const project = seed()
    const url = 'https://tricc.org/CodeSystem/test'
    const use = (code: string) => ({ system: 'https://tricc.org/CodeSystem/designation-use', code })
    project.codeSystems[url] = {
      id: 'test',
      url,
      status: 'draft',
      content: 'complete',
      concepts: {
        weight: {
          system: url,
          code: 'weight',
          display: 'Weight (kg)',
          designations: [
            { language: 'en', use: use('hint'), value: 'Use a calibrated scale' },
            { language: 'en', use: use('help'), value: 'Undress the child first' },
          ],
        },
        age: { system: url, code: 'age', display: 'Age', designations: [] },
      },
      conceptOrder: ['weight', 'age'],
    }
    project.defaultCodeSystem = url
    const triage = project.activities['triage']!
    triage.nodes['w'] = { id: 'w', type: 'decimal', name: 'weight', ui: { x: 0, y: 100 } }
    triage.nodes['a'] = { id: 'a', type: 'integer', name: 'age', ui: { x: 0, y: 200 } }
    triage.nodeOrder.push('w', 'a')
    const h = await harness(project)
    renderWith(h, <ActivityEditor activityId="triage" />)
    expect(screen.getByTestId('node-w-hint')).toHaveAttribute(
      'title',
      'Hint: Use a calibrated scale',
    )
    expect(screen.getByTestId('node-w-help')).toHaveAttribute(
      'title',
      'Help: Undress the child first',
    )
    expect(screen.queryByTestId('node-a-hint')).not.toBeInTheDocument()
    expect(screen.queryByTestId('node-a-help')).not.toBeInTheDocument()
  })
})

describe('breadcrumb trail', () => {
  it('resets from a list, grows through gotos and cuts back on a loop', () => {
    expect(nextTrail(['a', 'b'], 'c', 'reset')).toEqual(['c'])
    expect(nextTrail(['a'], 'b', 'follow')).toEqual(['a', 'b'])
    expect(nextTrail(['a', 'b', 'c'], 'a', 'follow')).toEqual(['a'])
    // Back to a caller: kept if it is on the trail, else a fresh trail.
    expect(nextTrail(['a', 'b'], 'a', 'return')).toEqual(['a'])
    expect(nextTrail(['b'], 'x', 'return')).toEqual(['x'])
  })
})

// fix/20261207-follow-up-start-lost.md
describe('event starts', () => {
  async function withTwoInterventions(
    eventStarts?: Project['interventions'][number]['eventStarts'],
  ) {
    const project = seed()
    project.activities['triage'] = {
      ...project.activities['triage']!,
      nodeOrder: ['s', 'task'],
      nodes: {
        ...project.activities['triage']!.nodes,
        task: {
          id: 'task',
          type: 'create_task',
          intervention: 'after-test',
          condition: '"test_ordered" is true',
          delay: 'P1D',
          ui: { x: 0, y: 120 },
        },
      },
    }
    project.interventions = [
      { id: 'child', title: { en: 'Child' }, activities: [{ ref: 'triage' }] },
      {
        id: 'after-test',
        title: { en: 'After test' },
        activities: [],
        ...(eventStarts && { onDemand: false, eventStarts }),
      },
    ]
    return harness(project)
  }

  it('edits an event start in the intervention settings, and it is saved in tricc.yaml', async () => {
    const user = userEvent.setup()
    const h = await withTwoInterventions()
    renderWith(h, <ProjectOverview />)

    await user.click(screen.getByTestId('configure-intervention-after-test'))
    expect(screen.getByTestId('iv-event-starts-after-test')).toHaveTextContent(
      'Event start (after another intervention)',
    )
    expect(screen.getByTestId('iv-on-demand-after-test')).toBeChecked()
    await user.click(screen.getByTestId('iv-es-add-after-test'))
    // An event start turns on demand off, so the demand condition is hidden.
    expect(screen.getByTestId('iv-on-demand-after-test')).not.toBeChecked()
    expect(screen.queryByTestId('iv-cql-after-test')).not.toBeInTheDocument()

    await user.selectOptions(screen.getByTestId('iv-es-parent-after-test-0'), 'child')
    await user.clear(screen.getByTestId('iv-es-due-after-test-0'))
    await user.type(screen.getByTestId('iv-es-due-after-test-0'), '3 d')
    await user.type(screen.getByTestId('iv-es-window-before-after-test-0'), '1 d')
    expect(h.open.document.snapshot().interventions[1]).toMatchObject({
      onDemand: false,
      eventStarts: [{ intervention: 'child', due: '3 d', window: { before: '1 d' } }],
    })

    await user.type(screen.getByTestId('iv-es-due-after-test-0'), 'ays')
    expect(screen.getByText(/Not a UCUM duration/)).toBeInTheDocument()
    await user.clear(screen.getByTestId('iv-es-due-after-test-0'))
    await user.type(screen.getByTestId('iv-es-due-after-test-0'), '3 d')

    const { writeProject } = await import('@tricc/core')
    const yaml = writeProject(h.open.document.snapshot())['tricc.yaml'] as string
    expect(yaml).toContain(
      [
        '    start:',
        '      "on": event',
        '      intervention: child',
        '      due: 3 d',
        '      window:',
        '        before: 1 d',
      ].join('\n'),
    )
    const back = readProject(writeProject(h.open.document.snapshot())).project
    expect(back.interventions.find((iv) => iv.id === 'after-test')?.eventStarts).toEqual([
      { intervention: 'child', due: '3 d', window: { before: '1 d' } },
    ])

    await user.click(screen.getByTestId('iv-es-remove-after-test-0'))
    expect(h.open.document.snapshot().interventions[1]).not.toHaveProperty('eventStarts')
    expect(h.open.document.snapshot().interventions[1]).not.toHaveProperty('onDemand')
  })

  // feature/20261204-flow-nodes-contract.md §1: the static start beside the Create task nodes.
  it('lists the Create task nodes under the event starts, marking a pair that has both', async () => {
    const user = userEvent.setup()
    const h = await withTwoInterventions()
    renderWith(h, <ProjectOverview />)
    await user.click(screen.getByTestId('configure-intervention-after-test'))

    const starts = screen.getByTestId('iv-event-starts-after-test')
    const createdBy = within(starts).getByTestId('iv-created-by-after-test')
    expect(createdBy).toHaveTextContent('Also created as a task by')
    expect(createdBy).toHaveTextContent('after P1D')
    const source = within(createdBy).getByTestId('iv-created-by-after-test-task-child')
    expect(source).toHaveTextContent('in Child')
    expect(source).not.toHaveAttribute('data-also-static')

    await user.click(screen.getByTestId('iv-es-add-after-test'))
    await user.selectOptions(screen.getByTestId('iv-es-parent-after-test-0'), 'child')
    const marked = screen.getByTestId('iv-created-by-after-test-task-child')
    expect(marked).toHaveAttribute('data-also-static', 'true')
    expect(marked).toHaveTextContent('also an event start on it (due 0 d): both are built')
  })

  it('shows create_task.also-static on the Create task node', async () => {
    const h = await withTwoInterventions([{ intervention: 'child', due: '1 d' }])
    const { validateProject } = await import('@tricc/core')
    expect(
      validateProject(h.open.document.snapshot()).filter(
        (i) => i.rule === 'create_task.also-static',
      ),
    ).toMatchObject([{ location: { activityId: 'triage', nodeId: 'task' } }])
  })
})

describe('dispatch segments (phase 2)', () => {
  const VARIANT: DecisionTable = {
    id: 'registration_variant',
    hitPolicy: 'first',
    runtimeAbstract: null,
    inputs: [
      { name: 'registry', type: 'boolean' },
      { name: 'outputStrategy', type: 'string' },
    ],
    outputs: [{ name: 'target', type: 'activity' }],
    rules: [
      ['true', '"cht", "cht_hf"', 'registration'],
      ['true', '-', 'registration-fhir'],
      ['false', '-', 'registration-2'],
    ],
  }

  async function withDispatch(inputs?: Record<string, string>): Promise<Harness> {
    const project = seed()
    for (const id of ['registration', 'registration-fhir', 'registration-2'])
      project.activities[id] = createActivity({ id, title: id })
    project.decisionTables = { registration_variant: structuredClone(VARIANT) }
    project.interventions = [
      {
        id: 'iv',
        trigger: { mode: 'on-demand' },
        activities: [],
        segments: [
          {
            process: 'registration',
            dispatch: 'registration_variant',
            ...(inputs ? { inputs } : {}),
          },
        ],
      },
    ]
    return harness(project)
  }

  function Table({ onOpen }: { onOpen: (id: string) => void }) {
    const project = useProjectSnapshot()
    const mutate = useMutate()
    const iv = project.interventions[0]!
    return (
      <SegmentsTable
        intervention={iv}
        project={project}
        readOnly={false}
        onOpen={onOpen}
        onChange={(segments) => mutate((tx) => tx.updateIntervention({ ...iv, segments }))}
      />
    )
  }

  it('shows the table under the row, and each row opens its target', async () => {
    const user = userEvent.setup()
    const opened: string[] = []
    const h = await withDispatch()
    renderWith(h, <Table onOpen={(id) => opened.push(id)} />)

    expect(screen.getByTestId('segment-kind-iv-0')).toHaveValue('dispatch')
    expect(screen.getByTestId('segment-iv-0-table')).toBeInTheDocument()
    expect(screen.getByTestId('segment-iv-0-rule-1')).toHaveTextContent('registration-fhir')
    await user.click(screen.getByTestId('segment-iv-0-rule-1-open'))
    expect(opened).toEqual(['registration-fhir'])
  })

  it('makes an activity row a dispatch, and binds its inputs', async () => {
    const user = userEvent.setup()
    const h = await withDispatch()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) =>
      tx.updateIntervention({ ...iv, segments: [{ process: 'registration', activity: 'triage' }] }),
    )
    renderWith(h, <Table onOpen={() => {}} />)

    await user.selectOptions(screen.getByTestId('segment-kind-iv-0'), 'dispatch')
    expect(h.open.document.snapshot().interventions[0]!.segments).toEqual([
      { process: 'registration', dispatch: 'registration_variant' },
    ])
    typeCql(screen.getByTestId('segment-iv-0-binding-outputStrategy'), 'OutputStrategy()')
    await waitFor(() =>
      expect(h.open.document.snapshot().interventions[0]!.segments![0]!.inputs).toEqual({
        outputStrategy: 'OutputStrategy()',
      }),
    )
  })

  it('previews per output: highlights the row taken and dims what the output does not build', async () => {
    const user = userEvent.setup()
    const h = await withDispatch({
      registry: "HasCapability('patient')",
      outputStrategy: 'OutputStrategy()',
    })
    renderWith(h, <Table onOpen={() => {}} />)

    await user.selectOptions(screen.getByTestId('segment-output-iv'), 'cht')
    await waitFor(() =>
      expect(screen.getByTestId('segment-iv-0-rule-0')).toHaveAttribute('data-chosen', 'true'),
    )
    expect(screen.getByTestId('segment-iv-0-rule-1')).toHaveAttribute('data-dimmed', 'true')
    expect(screen.getByTestId('segment-dropped-iv')).toHaveTextContent(
      'Not built for cht: registration-2, registration-fhir',
    )

    await user.selectOptions(screen.getByTestId('segment-output-iv'), 'fhir')
    expect(screen.getByTestId('segment-iv-0-rule-1')).toHaveAttribute('data-chosen', 'true')
    expect(screen.getByTestId('segment-dropped-iv')).toHaveTextContent(
      'Not built for fhir: registration, registration-2',
    )
  })

  it('marks an on / off row conditional on every output, and inlines two targets without runtime_segment_dispatch', async () => {
    const user = userEvent.setup()
    const h = await withDispatch({ registry: '"has_registry"', outputStrategy: 'OutputStrategy()' })
    h.open.document.transact((tx) =>
      tx.addDecisionTable({
        id: 'gate',
        hitPolicy: 'first',
        onNoMatch: 'skip',
        inputs: [{ name: 'danger', type: 'boolean' }],
        outputs: [{ name: 'target', type: 'activity' }],
        rules: [['true', 'triage']],
      }),
    )
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) =>
      tx.updateIntervention({
        ...iv,
        segments: [
          ...iv.segments!,
          { process: 'triage', dispatch: 'gate', inputs: { danger: '"danger_sign"' } },
        ],
      }),
    )
    renderWith(h, <Table onOpen={() => {}} />)
    for (const key of ['cht', 'fhir']) {
      await user.selectOptions(screen.getByTestId('segment-output-iv'), key)
      // The gate runs first (triage 100): row 0 in run order is its entry, index 1.
      expect(screen.getByTestId('segment-row-iv-1')).toHaveAttribute('data-conditional', 'true')
      expect(screen.getByTestId('segment-conditional-iv-1')).toBeInTheDocument()
    }
    // Two targets left on patient data: FHIR switches, CHT inlines both (2026-12-27).
    expect(screen.getByTestId('segment-dispatch-kind-iv-0')).toHaveTextContent('switch at run time')
    await user.selectOptions(screen.getByTestId('segment-output-iv'), 'cht')
    expect(screen.getByTestId('segment-dispatch-kind-iv-0')).toHaveAttribute('data-kind', 'inline')
    expect(screen.getByTestId('segment-dispatch-kind-iv-0')).toHaveTextContent(
      'inline with relevance',
    )
    expect(screen.getByTestId('segment-row-iv-0')).toHaveAttribute('data-conditional', 'true')
    expect(screen.getByTestId('segment-iv-0-rule-0')).toHaveAttribute('data-chosen', 'true')
    expect(screen.getByTestId('segment-iv-0-rule-1')).toHaveAttribute('data-chosen', 'true')
    expect(screen.queryByText(/W_DISPATCH_FIRST/)).not.toBeInTheDocument()
    // the on / off gate names no kind: only switch and inline do
    expect(screen.queryByTestId('segment-dispatch-kind-iv-1')).not.toBeInTheDocument()
  })

  it('binds an input to null, and flags an unbound input whose column has no concept', async () => {
    const h = await withDispatch({ outputStrategy: 'OutputStrategy()' })
    renderWith(h, <Table onOpen={() => {}} />)
    expect(screen.getByTestId('segment-iv-0-unbound-registry')).toHaveClass('tricc-field-error')
    typeCql(screen.getByTestId('segment-iv-0-binding-registry'), 'null')
    await waitFor(() =>
      expect(h.open.document.snapshot().interventions[0]!.segments![0]!.inputs).toEqual({
        outputStrategy: 'OutputStrategy()',
        registry: null,
      }),
    )
    expect(screen.getByTestId('segment-iv-0-null-registry')).toBeInTheDocument()
  })

  it('shows a binding to an input the table does not have on its row, and removes it', async () => {
    // fix/20261229-dispatch-input-rename.md: the dt-test shape, a stale `output` key.
    const user = userEvent.setup()
    const h = await withDispatch({
      output: 'Output()',
      registry: 'true',
      outputStrategy: 'OutputStrategy()',
    })
    renderWith(h, <Table onOpen={() => {}} />)
    expect(screen.getByTestId('segment-row-iv-0')).toHaveAttribute('aria-invalid', 'true')
    const stale = screen.getByTestId('segment-iv-0-stale-output')
    expect(stale).toHaveTextContent('E_CALL_ARG_UNKNOWN')
    expect(stale).toHaveTextContent("table 'registration_variant' has no input 'output'")
    expect(stale).toHaveTextContent('output = Output()')
    await user.click(screen.getByTestId('segment-iv-0-stale-output-remove'))
    expect(h.open.document.snapshot().interventions[0]!.segments![0]!.inputs).toEqual({
      registry: 'true',
      outputStrategy: 'OutputStrategy()',
    })
    expect(screen.queryByTestId('segment-iv-0-stale-output')).not.toBeInTheDocument()
    expect(screen.getByTestId('segment-row-iv-0')).not.toHaveAttribute('aria-invalid')
  })

  it('starts a dispatch table when the project has none: one undo removes it again', async () => {
    const h = await withDispatch()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) => {
      tx.removeDecisionTable('registration_variant')
      tx.updateIntervention({ ...iv, segments: [{ process: 'registration', activity: 'triage' }] })
    })
    h.open.document.undo.breakGesture()
    renderWith(h, <Table onOpen={() => {}} />)
    const kind = screen.getByTestId('segment-kind-iv-0')
    expect(within(kind).getByRole('option', { name: 'Dispatch' })).toBeEnabled()
    fireEvent.change(kind, { target: { value: 'dispatch' } })
    const snapshot = h.open.document.snapshot()
    // The row runs the new table, which runs the same activity for every output: nothing changes.
    expect(snapshot.interventions[0]!.segments).toEqual([
      {
        process: 'registration',
        dispatch: 'triage_dispatch',
        inputs: { outputStrategy: 'OutputStrategy()' },
      },
    ])
    expect(snapshot.decisionTables?.['triage_dispatch']).toEqual({
      id: 'triage_dispatch',
      hitPolicy: 'first',
      inputs: [{ name: 'outputStrategy', type: 'string' }],
      outputs: [{ name: 'target', type: 'activity' }],
      rules: [['-', 'triage']],
    })
    expect(screen.getByTestId('segment-dispatch-iv-0')).toHaveValue('triage_dispatch')
    h.open.document.undo.undo()
    const undone = h.open.document.snapshot()
    expect(undone.decisionTables?.['triage_dispatch']).toBeUndefined()
    expect(undone.interventions[0]!.segments).toEqual([
      { process: 'registration', activity: 'triage' },
    ])
  })

  it('offers "New dispatch table…" beside the existing tables, with a free id', async () => {
    const h = await withDispatch()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) =>
      tx.updateIntervention({
        ...iv,
        segments: [{ process: 'registration', dispatch: 'registration_variant' }],
      }),
    )
    renderWith(h, <Table onOpen={() => {}} />)
    const picker = screen.getByTestId('segment-dispatch-iv-0')
    fireEvent.change(picker, { target: { value: '__new__' } })
    const snapshot = h.open.document.snapshot()
    expect(snapshot.decisionTables?.['registration_variant']).toBeDefined()
    expect(snapshot.interventions[0]!.segments![0]).toEqual({
      process: 'registration',
      dispatch: 'segment_dispatch',
      inputs: { outputStrategy: 'OutputStrategy()' },
    })
    expect(snapshot.decisionTables?.['segment_dispatch']?.rules).toEqual([['-', 'null']])
  })

  it('writes a draft that picks a dispatch table as one complete row', async () => {
    const user = userEvent.setup()
    const h = await withDispatch()
    renderWith(h, <Table onOpen={() => {}} />)
    const before = h.open.document.snapshot().interventions[0]!.segments

    await user.click(screen.getByTestId('add-process-to-iv'))
    await user.selectOptions(screen.getByTestId('segment-process-iv-new'), 'triage')
    await user.selectOptions(screen.getByTestId('segment-kind-iv-new'), 'dispatch')
    expect(h.open.document.snapshot().interventions[0]!.segments).toEqual(before)
    await user.selectOptions(screen.getByTestId('segment-dispatch-iv-new'), 'registration_variant')
    // Triage (100) runs before registration (300): the row goes first.
    expect(h.open.document.snapshot().interventions[0]!.segments).toEqual([
      { process: 'triage', dispatch: 'registration_variant' },
      ...before!,
    ])
    expect(screen.queryByTestId('segment-row-iv-new')).not.toBeInTheDocument()
  })

  it('writes a draft that starts a new dispatch table, both in one undo step', async () => {
    const user = userEvent.setup()
    const h = await withDispatch()
    h.open.document.undo.breakGesture()
    renderWith(h, <Table onOpen={() => {}} />)
    const before = h.open.document.snapshot().interventions[0]!.segments

    await user.click(screen.getByTestId('add-process-to-iv'))
    await user.selectOptions(screen.getByTestId('segment-kind-iv-new'), 'dispatch')
    fireEvent.change(screen.getByTestId('segment-dispatch-iv-new'), {
      target: { value: '__new__' },
    })
    const snapshot = h.open.document.snapshot()
    expect(snapshot.interventions[0]!.segments).toEqual([
      ...before!,
      { dispatch: 'segment_dispatch', inputs: { outputStrategy: 'OutputStrategy()' } },
    ])
    expect(snapshot.decisionTables?.['segment_dispatch']?.rules).toEqual([['-', 'null']])
    h.open.document.undo.undo()
    const undone = h.open.document.snapshot()
    expect(undone.decisionTables?.['segment_dispatch']).toBeUndefined()
    expect(undone.interventions[0]!.segments).toEqual(before)
  })

  it('marks a row of the document that runs nothing invalid, and picking an activity completes it', async () => {
    const user = userEvent.setup()
    const h = await withDispatch()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) =>
      tx.updateIntervention({ ...iv, segments: [{ process: 'registration' }] }),
    )
    renderWith(h, <Table onOpen={() => {}} />)

    const row = screen.getByTestId('segment-row-iv-0')
    expect(row).toHaveAttribute('aria-invalid', 'true')
    expect(row).toHaveAttribute(
      'title',
      expect.stringContaining("intervention 'iv' segment 1: it names no activity and no dispatch"),
    )
    expect(screen.getByTestId('segment-activity-iv-0')).toHaveValue('')
    await user.selectOptions(screen.getByTestId('segment-activity-iv-0'), 'registration')
    expect(h.open.document.snapshot().interventions[0]!.segments).toEqual([
      { process: 'registration', activity: 'registration' },
    ])
    expect(screen.getByTestId('segment-row-iv-0')).not.toHaveAttribute('aria-invalid')
    expect(screen.getByTestId('segment-row-iv-0')).not.toHaveAttribute('title')
    // A row that runs an activity never goes back to none.
    expect(
      within(screen.getByTestId('segment-activity-iv-0')).queryByRole('option', {
        name: 'Choose an activity',
      }),
    ).not.toBeInTheDocument()
  })

  it('keeps the table of a dispatch row switched to Activity until an activity is picked', async () => {
    const user = userEvent.setup()
    const h = await withDispatch({ outputStrategy: 'OutputStrategy()' })
    renderWith(h, <Table onOpen={() => {}} />)
    const before = h.open.document.snapshot().interventions[0]!.segments

    await user.selectOptions(screen.getByTestId('segment-kind-iv-0'), 'activity')
    expect(h.open.document.snapshot().interventions[0]!.segments).toEqual(before)
    expect(screen.getByTestId('segment-activity-iv-0')).toHaveValue('')
    expect(screen.queryByTestId('segment-dispatch-detail-iv-0')).not.toBeInTheDocument()
    // Back to Dispatch: the same table, nothing written.
    await user.selectOptions(screen.getByTestId('segment-kind-iv-0'), 'dispatch')
    expect(screen.getByTestId('segment-dispatch-iv-0')).toHaveValue('registration_variant')
    expect(h.open.document.snapshot().interventions[0]!.segments).toEqual(before)

    await user.selectOptions(screen.getByTestId('segment-kind-iv-0'), 'activity')
    await user.selectOptions(screen.getByTestId('segment-activity-iv-0'), 'registration-fhir')
    expect(h.open.document.snapshot().interventions[0]!.segments).toEqual([
      { process: 'registration', activity: 'registration-fhir' },
    ])
  })

  it('keeps the settings panel on its row when a row above it is removed', async () => {
    const user = userEvent.setup()
    const h = await withDispatch()
    const iv = h.open.document.snapshot().interventions[0]!
    h.open.document.transact((tx) => {
      for (const id of ['registration', 'registration-fhir', 'registration-2'])
        tx.setActivityParams(id, [{ name: 'site', type: 'string' }])
      tx.updateIntervention({
        ...iv,
        segments: [
          { process: 'triage', activity: 'registration' },
          { process: 'registration', activity: 'registration-fhir' },
          { process: 'history-and-physical', activity: 'registration-2' },
        ],
      })
    })
    renderWith(h, <Table onOpen={() => {}} />)
    await user.click(screen.getByTestId('segment-args-iv-1'))
    expect(screen.getByTestId('segment-args-form-iv')).toHaveTextContent('Settings of segment 300')
    await user.click(screen.getByTestId('segment-remove-iv-0'))
    expect(screen.getByTestId('segment-args-form-iv')).toHaveTextContent('Settings of segment 300')
    expect(screen.getByTestId('segment-args-iv-0')).toHaveAttribute('aria-expanded', 'true')
    // Removing the open row closes the panel.
    await user.click(screen.getByTestId('segment-remove-iv-0'))
    expect(screen.queryByTestId('segment-args-form-iv')).not.toBeInTheDocument()
  })
})

describe('block outputs (block-outputs-and-abstract-concepts §1.2)', () => {
  function withBlock(): Project {
    const project = seed()
    const block = createBlock({ id: 'order-test', title: 'Order test' })
    block.params = [{ name: 'test', type: 'choice', options: ['malaria', 'urine'], required: true }]
    block.nodes['ordered'] = {
      id: 'ordered',
      type: 'calculate',
      name: 'test_ordered_{{test}}',
      ui: { x: 0, y: 100 },
    }
    block.nodes['score'] = { id: 'score', type: 'decimal', name: 'score', ui: { x: 0, y: 200 } }
    block.nodeOrder.push('ordered', 'score')
    project.activities['order-test'] = block
    const triage = project.activities['triage']!
    triage.nodes['use'] = {
      id: 'use',
      type: 'block',
      link: 'order-test',
      args: { test: 'malaria' },
      ui: { x: 0, y: 100 },
    }
    triage.nodeOrder.push('use')
    return project
  }

  function Settings() {
    const project = useProjectSnapshot()
    return (
      <ActivitySettings
        activity={project.activities['order-test']!}
        project={project}
        readOnly={false}
        onClose={() => undefined}
        onDeleted={() => undefined}
      />
    )
  }

  it('every field is checked until one is unchecked; Check all and Uncheck all', async () => {
    const user = userEvent.setup()
    const h = await harness(withBlock())
    renderWith(h, <Settings />)
    const outputs = () => h.open.document.snapshot().activities['order-test']!.outputs
    expect(screen.getByTestId('outputs-note')).toHaveTextContent('No outputs chosen')
    expect(screen.getByTestId('output-check-test_ordered_{{test}}')).toBeChecked()
    expect(screen.getByTestId('output-check-score')).toBeChecked()
    await user.click(screen.getByTestId('output-check-score'))
    expect(outputs()).toEqual(['test_ordered_{{test}}'])
    expect(screen.getByTestId('output-check-score')).not.toBeChecked()
    await user.click(screen.getByTestId('output-check-score'))
    expect(outputs()).toBeUndefined()
    await user.click(screen.getByTestId('outputs-uncheck-all'))
    expect(outputs()).toEqual([])
    await user.click(screen.getByTestId('outputs-check-all'))
    expect(outputs()).toBeUndefined()
  })

  it('the Use block lists what it gives back, by its names at that use', async () => {
    const h = await harness(withBlock())
    renderWith(h, <ActivityEditor activityId="triage" />)
    expect(screen.getByTestId('node-use-outputs')).toHaveTextContent('2 outputs')
    selectNode('use')
    expect(screen.getByTestId('use-output-test_ordered_malaria')).toBeInTheDocument()
    expect(screen.getByTestId('use-output-score')).toBeInTheDocument()
  })
})
