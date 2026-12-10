import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createProject,
  createTriccRuntime,
  type ConceptKey,
  type OpenProject,
  type Project,
} from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { DictionaryView } from './DictionaryView.js'

/** Change code… in the concept window (feature/20261209-concept-code-change-and-aliases.md §3). */

const DD = 'https://tricc.org/CodeSystem/p'

function seed(): Project {
  const project = createProject({ id: 'p', title: 'P' })
  project.codeSystems[DD] = {
    id: 'p',
    url: DD,
    status: 'draft',
    content: 'complete',
    conceptOrder: ['weight'],
    concepts: { weight: { system: DD, code: 'weight', display: 'Weight', designations: [] } },
  }
  project.defaultCodeSystem = DD
  project.activities['a'] = {
    id: 'a',
    title: { en: 'Triage' },
    nodeOrder: ['s', 'w', 'c'],
    edgeOrder: [],
    edges: {},
    nodes: {
      s: { id: 's', type: 'activity_start', ui: { x: 0, y: 0 } },
      w: { id: 'w', type: 'decimal', name: 'weight', ui: { x: 0, y: 0 } },
      c: {
        id: 'c',
        type: 'calculate',
        name: 'double',
        calculate: { expression: '"weight" * 2' },
        ui: { x: 0, y: 0 },
      },
    },
  }
  project.decisionTables = {
    dose: {
      id: 'dose',
      hitPolicy: 'first',
      inputs: [{ name: 'w', type: 'decimal', concept: 'weight' }],
      outputs: [{ name: 'dose', type: 'decimal' }],
      rules: [],
    },
  }
  return project
}

/** The dictionary with the weight concept open, closed as the app closes it. */
function Dictionary() {
  const [open, setOpen] = useState<ConceptKey | undefined>({ system: DD, code: 'weight' })
  return <DictionaryView system={DD} open={open} onOpen={setOpen} />
}

async function openDialog(project = seed()): Promise<OpenProject> {
  const runtime = createTriccRuntime(
    memoryAdapters({
      persistence: new MemoryPersistence(),
      catalog: new MemoryCatalog(),
      identity: new MemoryIdentity(),
    }),
  )
  const open = await runtime.create('P', project)
  render(
    <TriccRuntimeProvider runtime={runtime}>
      <OpenProjectProvider project={open}>
        <Dictionary />
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
  await userEvent.click(screen.getByTestId('concept-change-code'))
  return open
}

const NODE = 'change-code-ref-node:a/w'
const CQL = 'change-code-ref-cql:a/c///calculate@0'
const TABLE = 'change-code-ref-table:dose/w'

beforeEach(cleanup)

describe('ChangeCodeDialog', () => {
  it('lists the places grouped, with the CQL around each use', async () => {
    await openDialog()
    expect(screen.getByTestId('change-code-group-a-a')).toBeChecked()
    expect(screen.getByTestId('change-code-group-tables')).toBeChecked()
    expect(screen.getByTestId(NODE)).toBeChecked()
    expect(screen.getByTestId('change-code-refs')).toHaveTextContent('Weight * 2')
    expect(screen.getByTestId('change-code-apply')).toHaveTextContent('Rename')
    expect(screen.getByTestId('change-code-apply')).toBeDisabled()
  })

  it('All / None / one by one, group boxes and the Rename / Split label', async () => {
    const user = userEvent.setup()
    await openDialog()
    await user.type(screen.getByTestId('change-code-to'), 'body_weight')
    const apply = screen.getByTestId('change-code-apply')
    expect(apply).toHaveTextContent('Rename')
    expect(apply).toBeEnabled()

    await user.click(screen.getByTestId('change-code-none'))
    expect(screen.getByTestId(NODE)).not.toBeChecked()
    expect(screen.getByTestId(TABLE)).not.toBeChecked()
    expect(apply).toBeDisabled()
    expect(screen.getByTestId('change-code-error')).toHaveTextContent('Pick at least one place')

    await user.click(screen.getByTestId(CQL))
    expect(apply).toHaveTextContent('Split')
    expect(screen.getByTestId('change-code-group-a-a')).toHaveAttribute(
      'data-state',
      'indeterminate',
    )
    await user.click(screen.getByTestId('change-code-group-a-a'))
    expect(screen.getByTestId(NODE)).toBeChecked()
    expect(screen.getByTestId('change-code-group-a-a')).toHaveAttribute('data-state', 'checked')
    expect(apply).toHaveTextContent('Split')

    await user.click(screen.getByTestId('change-code-all'))
    expect(screen.getByTestId(TABLE)).toBeChecked()
    expect(apply).toHaveTextContent('Rename')
  })

  it('refuses a code the dictionary has, and splits in one undo step', async () => {
    const user = userEvent.setup()
    const open = await openDialog()
    await user.type(screen.getByTestId('change-code-to'), 'weight')
    expect(screen.getByTestId('change-code-error')).toHaveTextContent('same')
    await user.clear(screen.getByTestId('change-code-to'))
    await user.type(screen.getByTestId('change-code-to'), 'weight_kg')
    await user.click(screen.getByTestId(TABLE))
    await user.click(screen.getByTestId('change-code-apply'))
    expect(screen.queryByTestId('change-code-dialog')).toBeNull()
    expect(screen.queryByTestId('concept-dialog')).toBeNull()
    const after = open.document.snapshot()
    expect(Object.keys(after.codeSystems[DD]!.concepts)).toEqual(['weight', 'weight_kg'])
    expect(after.activities['a']!.nodes['w']!.name).toBe('weight_kg')
    expect(after.activities['a']!.nodes['c']!.calculate!.expression).toBe('"weight_kg" * 2')
    expect(after.decisionTables!['dose']!.inputs[0]!.concept).toBe('weight')
    open.document.undo.undo()
    const undone = open.document.snapshot()
    expect(Object.keys(undone.codeSystems[DD]!.concepts)).toEqual(['weight'])
    expect(undone.activities['a']!.nodes['w']!.name).toBe('weight')
  })

  it('a code the dictionary has: choose replace or migrate under the field, or change it', async () => {
    const user = userEvent.setup()
    const project = seed()
    const dd = project.codeSystems[DD]!
    dd.concepts['mass'] = { system: DD, code: 'mass', display: 'Mass', designations: [] }
    dd.conceptOrder.push('mass')
    const open = await openDialog(project)
    await user.type(screen.getByTestId('change-code-to'), 'mass')
    expect(screen.getByTestId('change-code-merge')).toHaveTextContent('mass exists (Mass)')
    const apply = screen.getByTestId('change-code-apply')
    expect(apply).toBeDisabled()
    expect(screen.getByTestId('change-code-error')).toHaveTextContent('Choose how to merge')
    await user.click(screen.getByTestId('change-code-merge-replace'))
    expect(screen.getByTestId('change-code-merge-replace')).toHaveAttribute('aria-pressed', 'true')
    expect(apply).toHaveTextContent('Merge')
    expect(apply).toBeEnabled()
    // Changing the code drops the choice: the merge was for that code only.
    await user.type(screen.getByTestId('change-code-to'), '2')
    expect(screen.queryByTestId('change-code-merge')).toBeNull()
    expect(apply).toHaveTextContent('Rename')
    await user.type(screen.getByTestId('change-code-to'), '{Backspace}')
    expect(apply).toBeDisabled()
    // Migrate, the table left out: the others move to mass, weight keeps the table.
    await user.click(screen.getByTestId('change-code-merge-migrate'))
    await user.click(screen.getByTestId(TABLE))
    expect(apply).toHaveTextContent('Move')
    await user.click(apply)
    const after = open.document.snapshot()
    expect(Object.keys(after.codeSystems[DD]!.concepts)).toEqual(['weight', 'mass'])
    expect(after.codeSystems[DD]!.concepts['mass']!.display).toBe('Mass')
    expect(after.activities['a']!.nodes['w']!.name).toBe('mass')
    expect(after.activities['a']!.nodes['c']!.calculate!.expression).toBe('"mass" * 2')
    expect(after.decisionTables!['dose']!.inputs[0]!.concept).toBe('weight')
  })
})
