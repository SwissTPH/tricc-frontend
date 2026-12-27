import { beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createProject, createTriccRuntime, type Project } from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { InterventionTable } from './InterventionTable.js'

/** A dispatch entry of the segment rows lists the activities its table runs (segments-and-dispatch §3). */

function activity(id: string, title: string): Project['activities'][string] {
  return {
    id,
    title: { en: title },
    nodeOrder: ['s'],
    edgeOrder: [],
    nodes: { s: { id: 's', type: 'activity_start', name: id, ui: { x: 0, y: 0 } } },
    edges: {},
  }
}

function seed(dispatch: string): Project {
  const project = createProject({ id: 'test-guideline', title: 'Test guideline' })
  project.activities['reg'] = activity('reg', 'Registration')
  project.activities['reg-fhir'] = activity('reg-fhir', 'Registration (FHIR)')
  project.decisionTables = {
    variant: {
      id: 'variant',
      hitPolicy: 'first',
      inputs: [{ name: 'output', type: 'string' }],
      outputs: [{ name: 'target', type: 'activity' }],
      rules: [
        ["'fhir'", 'reg-fhir'],
        ["'cht'", 'reg'],
        ["'html'", 'reg'],
        ['-', 'null'],
      ],
    },
  }
  project.interventions = [
    {
      id: 'child',
      title: { en: 'Sick child' },
      activities: [],
      segments: [{ process: 'registration', dispatch }],
    },
  ]
  return project
}

async function show(dispatch: string, opened: string[]) {
  const runtime = createTriccRuntime(
    memoryAdapters({
      persistence: new MemoryPersistence(),
      catalog: new MemoryCatalog(),
      identity: new MemoryIdentity(),
    }),
  )
  const project = seed(dispatch)
  const open = await runtime.create('Test guideline', project)
  render(
    <TriccRuntimeProvider runtime={runtime}>
      <OpenProjectProvider project={open}>
        <InterventionTable
          project={open.document.snapshot()}
          readOnly={false}
          usage={new Map()}
          onSelectIntervention={() => {}}
          onOpenActivity={(id) => opened.push(id)}
        />
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
}

beforeEach(cleanup)

describe('InterventionTable segment rows', () => {
  it('shows a dispatch as text, then its activities, each one opening it', async () => {
    const opened: string[] = []
    await show('variant', opened)
    const row = screen.getByTestId('segment-entry-child-0-dispatch')
    expect(row.textContent).toBe('Dispatch variant: Registration (FHIR), Registration, nothing')
    expect(screen.queryByTestId('open-segment-entry-child-0')).toBeNull()
    fireEvent.click(screen.getByTestId('segment-entry-child-0-target-reg'))
    fireEvent.click(screen.getByTestId('segment-entry-child-0-target-reg-fhir'))
    expect(opened).toEqual(['reg', 'reg-fhir'])
  })

  it('says so when the entry names no dispatch table', async () => {
    await show('missing', [])
    expect(screen.getByTestId('segment-entry-child-0-dispatch').textContent).toBe(
      'Dispatch missing (not a table with an activity output)',
    )
  })
})
