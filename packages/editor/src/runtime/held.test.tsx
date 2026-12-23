import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  ProjectDocument,
  createActivity,
  createProject,
  createTriccRuntime,
  type OpenProject,
} from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider, useActivity, useMutate } from './context.js'
import { NameInput } from '../components/NameInput.js'

/**
 * A held change (feature/20261223-offline-building-blocks.md §1 D, §3): no error reaches the
 * page, and a text field shows the stored value again.
 */

afterEach(cleanup)

function harness() {
  const project = createProject({ id: 'p', title: 'P' })
  project.activities['a'] = { ...createActivity({ id: 'a', title: 'A' }), name: 'stored_name' }
  let held = false
  const document = ProjectDocument.fromProject(project, { hold: () => held })
  const runtime = createTriccRuntime(
    memoryAdapters({
      persistence: new MemoryPersistence(),
      catalog: new MemoryCatalog(),
      identity: new MemoryIdentity(),
    }),
  )
  const open: OpenProject = { ref: { id: 'p', name: 'P' }, document, baseline: {} }
  const onHeld = vi.fn()
  document.onHeld(onHeld)
  return { runtime, open, document, onHeld, hold: (value: boolean) => (held = value) }
}

function Fields() {
  const activity = useActivity('a')
  const mutate = useMutate()
  const setName = (name: string | undefined) => mutate((tx) => tx.setActivityName('a', name))
  return (
    <>
      <input
        data-testid="plain-name"
        value={activity?.name ?? ''}
        onChange={(e) => setName(e.target.value)}
      />
      <NameInput id="n" testId="draft-name" value={activity?.name} onChange={setName} />
    </>
  )
}

function mount(h: ReturnType<typeof harness>) {
  render(
    <TriccRuntimeProvider runtime={h.runtime}>
      <OpenProjectProvider project={h.open}>
        <Fields />
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
}

describe('held changes in the editor', () => {
  it('a held change shows no error and the text fields keep the stored value', () => {
    const h = harness()
    mount(h)
    h.hold(true)
    // An uncaught error would reach the page through window 'error'; the editor cancels it.
    const reached: unknown[] = []
    const watch = (event: ErrorEvent) => {
      if (!event.defaultPrevented) reached.push(event.error)
    }
    window.addEventListener('error', watch)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      fireEvent.change(screen.getByTestId('plain-name'), { target: { value: 'typed_offline' } })
      fireEvent.change(screen.getByTestId('draft-name'), { target: { value: 'typed_too' } })
    } catch {
      // jsdom may rethrow from dispatch; what matters is what the page sees.
    } finally {
      window.removeEventListener('error', watch)
    }
    expect(reached).toEqual([])
    expect(h.onHeld).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('plain-name')).toHaveValue('stored_name')
    expect(screen.getByTestId('draft-name')).toHaveValue('stored_name')
    expect(h.document.snapshot().activities['a']?.name).toBe('stored_name')
    expect(consoleError.mock.calls.flat().join(' ')).not.toMatch(/ChangeHeldError|held until/)
    consoleError.mockRestore()

    // Once the author has chosen, the same field changes the guideline.
    h.hold(false)
    fireEvent.change(screen.getByTestId('plain-name'), { target: { value: 'now_live' } })
    expect(h.document.snapshot().activities['a']?.name).toBe('now_live')
  })

  it('Ctrl+Z while held leaves the guideline as it is', () => {
    const h = harness()
    mount(h)
    fireEvent.change(screen.getByTestId('plain-name'), { target: { value: 'changed' } })
    h.hold(true)
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    expect(h.document.snapshot().activities['a']?.name).toBe('changed')
    expect(h.onHeld).toHaveBeenCalledTimes(1)
  })
})
