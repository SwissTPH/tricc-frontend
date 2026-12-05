import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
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
import { ConceptCard } from './ConceptCard.js'

/** The Aliases section of the concept window (feature/20261205-concept-aliases.md §2). */

const DD = 'https://tricc.org/CodeSystem/p'
const OTHER = 'https://tricc.org/CodeSystem/dak'
const SNOMED = 'http://snomed.info/sct'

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
  project.codeSystems[OTHER] = {
    id: 'dak',
    url: OTHER,
    status: 'draft',
    content: 'complete',
    conceptOrder: ['body_mass'],
    concepts: {
      body_mass: { system: OTHER, code: 'body_mass', display: 'Body mass', designations: [] },
    },
  }
  project.defaultCodeSystem = DD
  project.activities['a'] = {
    id: 'a',
    title: { en: 'Triage' },
    nodeOrder: ['w'],
    edgeOrder: [],
    edges: {},
    nodes: { w: { id: 'w', type: 'decimal', name: 'weight', ui: { x: 0, y: 0 } } },
  }
  return project
}

function Dictionary() {
  const [open, setOpen] = useState<ConceptKey | undefined>({ system: DD, code: 'weight' })
  return <DictionaryView system={DD} open={open} onOpen={setOpen} />
}

async function mount(ui: React.ReactNode, project = seed()): Promise<OpenProject> {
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
      <OpenProjectProvider project={open}>{ui}</OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
  return open
}

async function pick(user: ReturnType<typeof userEvent.setup>, trigger: string, option: string) {
  await user.click(screen.getByTestId(trigger))
  await user.click(await screen.findByTestId(`${trigger}-option-${option}`))
}

const aliasesOf = (open: OpenProject) =>
  open.document.snapshot().codeSystems[DD]!.concepts['weight']!.aliases

beforeEach(cleanup)

describe('Aliases section', () => {
  it('adds a row for each target kind, removes one, saves in one undo step', async () => {
    const user = userEvent.setup()
    const open = await mount(<Dictionary />)
    await user.click(screen.getByTestId('concept-tab-basic'))

    // This dictionary: an old code.
    await user.click(screen.getByTestId('concept-alias-add'))
    await user.type(screen.getByTestId('concept-alias-0-code'), 'old_weight')
    // Another project dictionary, broader.
    await user.click(screen.getByTestId('concept-alias-add'))
    await pick(user, 'concept-alias-1-relation', 'broader')
    await pick(user, 'concept-alias-1-system', OTHER)
    await user.type(screen.getByTestId('concept-alias-1-code'), 'body_mass')
    // An external terminology, with a display.
    await user.click(screen.getByTestId('concept-alias-add'))
    await pick(user, 'concept-alias-2-relation', 'narrower')
    await pick(user, 'concept-alias-2-system', 'external')
    await user.type(screen.getByTestId('concept-alias-2-uri'), SNOMED)
    await user.type(screen.getByTestId('concept-alias-2-code'), '27113001')
    await user.type(screen.getByTestId('concept-alias-2-display'), 'Body weight')
    // One more, removed again.
    await user.click(screen.getByTestId('concept-alias-add'))
    await user.click(screen.getByTestId('concept-alias-3-remove'))
    expect(screen.queryByTestId('concept-alias-3')).toBeNull()

    await user.click(screen.getByTestId('concept-dialog-save'))
    expect(aliasesOf(open)).toEqual([
      { relation: 'synonym', system: DD, code: 'old_weight' },
      { relation: 'broader', system: OTHER, code: 'body_mass' },
      { relation: 'narrower', system: SNOMED, code: '27113001', display: 'Body weight' },
    ])
    open.document.undo.undo()
    expect(aliasesOf(open)).toBeUndefined()
    // Many keystrokes and three selects: slow when the whole suite runs in parallel.
  }, 20_000)

  it('edits and removes saved rows', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.codeSystems[DD]!.concepts['weight']!.aliases = [
      { relation: 'synonym', system: DD, code: 'old_weight' },
      { relation: 'broader', system: SNOMED, code: '27113001' },
    ]
    const open = await mount(<Dictionary />, project)
    await user.click(screen.getByTestId('concept-tab-basic'))
    expect(screen.getByTestId('concept-alias-1-uri')).toHaveValue(SNOMED)
    await user.clear(screen.getByTestId('concept-alias-0-code'))
    await user.type(screen.getByTestId('concept-alias-0-code'), 'prev_weight')
    await user.click(screen.getByTestId('concept-alias-1-remove'))
    await user.click(screen.getByTestId('concept-dialog-save'))
    expect(aliasesOf(open)).toEqual([{ relation: 'synonym', system: DD, code: 'prev_weight' }])
  })

  it('shows the aliases on the concept card', async () => {
    const project = seed()
    project.codeSystems[DD]!.concepts['weight']!.aliases = [
      { relation: 'synonym', system: DD, code: 'old_weight' },
      { relation: 'broader', system: SNOMED, code: '27113001', display: 'Body weight' },
    ]
    const node = project.activities['a']!.nodes['w']!
    await mount(<ConceptCard activityId="a" node={node} lang="en" readOnly={false} />, project)
    expect(screen.getByTestId('concept-card-aliases')).toHaveTextContent(
      'Same as old_weight · Broader SNOMED CT 27113001 (Body weight)',
    )
  })
})

describe('Keep the old code as a synonym', () => {
  it('is offered on a rename only, ticked, and adds the synonym', async () => {
    const user = userEvent.setup()
    const open = await mount(<Dictionary />)
    await user.click(screen.getByTestId('concept-change-code'))
    const dialog = screen.getByTestId('change-code-dialog')
    await user.type(within(dialog).getByTestId('change-code-to'), 'body_weight')
    expect(within(dialog).getByTestId('change-code-keep-synonym')).toBeChecked()
    await user.click(within(dialog).getByTestId('change-code-ref-node:a/w'))
    expect(within(dialog).queryByTestId('change-code-keep-synonym')).toBeNull()
    await user.click(within(dialog).getByTestId('change-code-all'))
    await user.click(within(dialog).getByTestId('change-code-apply'))
    const cs = open.document.snapshot().codeSystems[DD]!
    expect(cs.concepts['body_weight']!.aliases).toEqual([
      { relation: 'synonym', system: DD, code: 'weight' },
    ])
  })

  it('can be unticked', async () => {
    const user = userEvent.setup()
    const open = await mount(<Dictionary />)
    await user.click(screen.getByTestId('concept-change-code'))
    await user.type(screen.getByTestId('change-code-to'), 'body_weight')
    await user.click(screen.getByTestId('change-code-keep-synonym'))
    await user.click(screen.getByTestId('change-code-apply'))
    expect(
      open.document.snapshot().codeSystems[DD]!.concepts['body_weight']!.aliases,
    ).toBeUndefined()
  })
})
