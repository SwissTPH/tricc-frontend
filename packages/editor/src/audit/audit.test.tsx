import { beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createProject,
  createTriccRuntime,
  elementKey,
  MemoryAuditStore,
  type AuditRecorderState,
  type OpenProject,
  type Project,
  type ProjectRef,
  type TriccRuntime,
} from '@tricc/core'
import { MemoryCatalog, MemoryIdentity, memoryAdapters } from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { AuditProvider, type AuditRecovery } from './context.js'
import { ElementHistoryButton, HistoryButton } from './History.js'

function seed(audit: boolean | 'undecided'): Project {
  const project = createProject({ id: 'p', title: 'P' })
  if (audit === 'undecided') delete project.audit
  else project.audit = audit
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

async function setup(audit: boolean | 'undecided' = true, recovery?: AuditRecovery) {
  const identity = new MemoryIdentity()
  const runtime: TriccRuntime = createTriccRuntime(
    memoryAdapters({ catalog: new MemoryCatalog(), identity }),
  )
  const open: OpenProject = await runtime.create('P', seed(audit))
  const store = new MemoryAuditStore()
  const ui = (
    <TriccRuntimeProvider runtime={runtime}>
      <AuditProvider project={open} store={store} {...(recovery ? { recovery } : {})}>
        <OpenProjectProvider project={open}>
          <HistoryButton />
          <ElementHistoryButton element={elementKey.activity('triage')} />
        </OpenProjectProvider>
      </AuditProvider>
    </TriccRuntimeProvider>
  )
  const view = render(ui)
  return { open, store, identity, view }
}

beforeEach(() => {
  cleanup()
  localStorage.clear()
})

describe('audit log in the editor', () => {
  it('records a change with a note and shows it in the History, side by side', async () => {
    const user = userEvent.setup()
    const { open, store } = await setup()
    expect(screen.getByTestId('record-change-button')).toBeDisabled()

    act(() => open.document.transact((tx) => tx.setActivityTitle('triage', { en: 'Danger signs' })))
    await waitFor(() => expect(screen.getByTestId('record-change-button')).toBeEnabled())

    await user.click(screen.getByTestId('record-change-button'))
    await user.type(screen.getByTestId('record-change-note'), 'Clearer title')
    await user.click(screen.getByTestId('record-change-save'))
    await waitFor(async () => expect(await store.list(open.ref)).toHaveLength(1))
    const [entry] = await store.list(open.ref)
    expect(entry).toMatchObject({ note: 'Clearer title', author: { kind: 'person' } })
    expect(entry!.changes.map((c) => c.key)).toEqual([elementKey.activity('triage')])

    await user.click(screen.getByTestId('history-button'))
    const panel = await screen.findByTestId('history-panel')
    const row = await within(panel).findByTestId('history-entry')
    expect(row).toHaveTextContent('Clearer title')
    await user.click(within(row).getByRole('button'))
    const table = within(row).getByTestId('side-by-side')
    expect(table).toHaveTextContent('"en": "Triage"')
    expect(table).toHaveTextContent('"en": "Danger signs"')
    // Fixed table layout: the widths come from the colgroup, the line numbers stay narrow.
    const cols = table.querySelectorAll('colgroup > col')
    expect([...cols].map((c) => c.className)).toEqual([
      'tricc-side-by-side__no-col',
      '',
      'tricc-side-by-side__no-col',
      '',
    ])
  })

  it('opens the History of one element', async () => {
    const user = userEvent.setup()
    const { open } = await setup()
    act(() => open.document.transact((tx) => tx.setMeta('version', '2')))
    act(() => open.document.transact((tx) => tx.setActivityTitle('triage', { en: 'T2' })))
    await user.click(screen.getByTestId('record-change-button'))
    await user.click(screen.getByTestId('record-change-save'))
    await user.click(screen.getByTestId('element-history'))
    const panel = await screen.findByTestId('history-panel')
    expect(panel).toHaveTextContent('History of T2')
    await user.click(within(await within(panel).findByTestId('history-entry')).getByRole('button'))
    // Only the element's own change is listed.
    expect(within(panel).getAllByTestId('side-by-side')).toHaveLength(1)
  })

  it('writes nothing while the project keeps no audit log', async () => {
    const { open, store } = await setup(false)
    act(() => open.document.transact((tx) => tx.setMeta('version', '2')))
    expect(screen.queryByTestId('record-change-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('element-history')).not.toBeInTheDocument()
    expect(await store.list(open.ref)).toEqual([])
  })

  it('offers the switch once to a project that has not said', async () => {
    const user = userEvent.setup()
    const { open } = await setup('undecided')
    await user.click(screen.getByTestId('audit-offer-on'))
    expect(open.document.snapshot().audit).toBe(true)
    await waitFor(() => expect(screen.queryByTestId('audit-offer')).not.toBeInTheDocument())
    expect(screen.getByTestId('record-change-button')).toBeInTheDocument()

    cleanup()
    await setup('undecided')
    await user.click(screen.getByTestId('audit-offer-dismiss'))
    expect(screen.queryByTestId('audit-offer')).not.toBeInTheDocument()
    cleanup()
    await setup('undecided')
    expect(screen.queryByTestId('audit-offer')).not.toBeInTheDocument()
  })

  it('keeps the pending state for recovery and writes it when the page is hidden', async () => {
    const saved = new Map<string, AuditRecorderState>()
    const recovery: AuditRecovery = {
      load: async (ref: ProjectRef) => saved.get(ref.id),
      save: async (ref: ProjectRef, state: AuditRecorderState) => void saved.set(ref.id, state),
    }
    const { open, store } = await setup(true, recovery)
    act(() => open.document.transact((tx) => tx.setMeta('version', '2')))
    expect(saved.get(open.ref.id)?.dirty).toEqual(['meta'])

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    await waitFor(async () => expect(await store.list(open.ref)).toHaveLength(1))
    expect(saved.get(open.ref.id)?.dirty).toEqual([])
  })
})
