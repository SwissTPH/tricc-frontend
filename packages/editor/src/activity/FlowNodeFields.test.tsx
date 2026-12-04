import { describe, expect, it, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createProject,
  createTriccRuntime,
  type OpenProject,
  type Project,
  type TriccNode,
} from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { ActivityEditor } from './ActivityEditor.js'
import { waitKindOf } from './FlowNodeFields.js'

/** The flow-node inspectors (feature/20261204-flow-nodes-contract.md §1, §3). */

function seed(extra: Record<string, Partial<Record<string, TriccNode>>> = {}): Project {
  const project = createProject({ id: 'p', title: 'P' })
  for (const id of ['triage', 'other']) {
    const nodes: Record<string, TriccNode> = {
      s: { id: 's', type: 'activity_start', name: id, ui: { x: 0, y: 0 } },
      ...(extra[id] as Record<string, TriccNode> | undefined),
    }
    project.activities[id] = {
      id,
      title: { en: id === 'triage' ? 'Triage' : 'Other' },
      nodeOrder: Object.keys(nodes),
      edgeOrder: [],
      nodes,
      edges: {},
    }
  }
  return project
}

async function open(project: Project): Promise<OpenProject & { render: () => void }> {
  const adapters = memoryAdapters({
    persistence: new MemoryPersistence(),
    catalog: new MemoryCatalog(),
    identity: new MemoryIdentity(),
  })
  const runtime = createTriccRuntime(adapters)
  const opened = await runtime.create('P', project)
  return Object.assign(opened, {
    render: () =>
      void render(
        <TriccRuntimeProvider runtime={runtime}>
          <OpenProjectProvider project={opened}>
            <ActivityEditor activityId="triage" />
          </OpenProjectProvider>
        </TriccRuntimeProvider>,
      ),
  })
}

const at = (y: number) => ({ ui: { x: 0, y } })
const selectNode = (id: string) => fireEvent.click(screen.getByTestId(`node-${id}`))

beforeEach(cleanup)

describe('link out', () => {
  it('offers the link-ins of its own activity only, and saves the choice as reference', async () => {
    const h = await open(
      seed({
        triage: {
          lo: { id: 'lo', type: 'link_out', name: 'lk_', ...at(100) },
          li: { id: 'li', type: 'link_in', name: 'is_ceftriaxone', ...at(200) },
        },
        other: { far: { id: 'far', type: 'link_in', name: 'far_away', ...at(100) } },
      }),
    )
    h.render()
    selectNode('lo')
    const field = screen.getByTestId('field-link-reference') as HTMLSelectElement
    const offered = within(field)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value)
    expect(offered).toEqual(['', 'is_ceftriaxone'])

    await userEvent.setup().selectOptions(field, 'is_ceftriaxone')
    expect(h.document.snapshot().activities['triage']?.nodes['lo']?.reference).toBe(
      'is_ceftriaxone',
    )
    expect(screen.getByTestId('node-lo-args')).toHaveTextContent('is_ceftriaxone')
  })

  it('keeps a reference that is not in the activity visible, marked', async () => {
    const h = await open(
      seed({ triage: { lo: { id: 'lo', type: 'link_out', reference: 'far_away', ...at(100) } } }),
    )
    h.render()
    selectNode('lo')
    expect(screen.getByTestId('field-link-reference')).toHaveDisplayValue(
      'far_away (not in this activity)',
    )
  })
})

describe('wait', () => {
  it('reads the three kinds of reference', () => {
    expect(waitKindOf(['a'])).toBe('answers')
    expect(waitKindOf({ activity: 'x' })).toBe('activity')
    expect(waitKindOf({ expression: 'true' })).toBe('condition')
    expect(waitKindOf('true')).toBe('condition')
    expect(waitKindOf(undefined)).toBe('answers')
  })

  it('waits for answers, then for a whole activity', async () => {
    const user = userEvent.setup()
    const h = await open(
      seed({
        triage: {
          q1: { id: 'q1', type: 'integer', name: 'age', ...at(100) },
          q2: { id: 'q2', type: 'integer', name: 'weight', ...at(200) },
          w: { id: 'w', type: 'wait', name: 'w', ...at(300) },
        },
      }),
    )
    h.render()
    selectNode('w')
    expect(screen.getByTestId('field-wait-kind')).toHaveValue('answers')
    await user.selectOptions(screen.getByTestId('field-wait-names'), ['age', 'weight'])
    const node = () => h.document.snapshot().activities['triage']?.nodes['w']
    expect(node()?.reference).toEqual(['age', 'weight'])

    await user.selectOptions(screen.getByTestId('field-wait-kind'), 'activity')
    expect(node()?.reference).toBeUndefined()
    expect(screen.getByTestId('field-wait-kind')).toHaveValue('activity')
    expect(screen.getByTestId('field-wait-activity')).toBeInTheDocument()
  })

  it('shows the activity a wait waits for', async () => {
    const h = await open(
      seed({
        triage: {
          w: { id: 'w', type: 'wait', name: 'w', reference: { activity: 'other' }, ...at(100) },
        },
      }),
    )
    h.render()
    selectNode('w')
    expect(screen.getByTestId('field-wait-kind')).toHaveValue('activity')
    expect(screen.getByTestId('field-wait-activity-current')).toHaveTextContent('Other')
  })
})

describe('create task', () => {
  it('edits the intervention and the delay, and the node says what it creates', async () => {
    const user = userEvent.setup()
    const project = seed({
      triage: { t: { id: 't', type: 'create_task', ...at(100) } },
    })
    project.interventions.push({
      id: 'after-test',
      title: { en: 'After test' },
      activities: [],
      trigger: { mode: 'on-demand' },
    })
    const h = await open(project)
    h.render()
    selectNode('t')
    await user.selectOptions(screen.getByTestId('field-task-intervention'), 'after-test')
    await user.type(screen.getByTestId('field-task-delay'), 'P3D')
    expect(h.document.snapshot().activities['triage']?.nodes['t']).toMatchObject({
      intervention: 'after-test',
      delay: 'P3D',
    })
    expect(screen.getByTestId('node-t-label')).toHaveTextContent(
      'Create task: After test (after P3D)',
    )
  })
})
