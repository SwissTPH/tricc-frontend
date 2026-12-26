import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createProject,
  createTriccRuntime,
  MemoryAuditStore,
  MemoryProposals,
  ProposalFiles,
  type OpenProject,
} from '@tricc/core'
import { MemoryCatalog, MemoryIdentity, memoryAdapters } from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { AuditProvider } from '../audit/context.js'
import { ProposalsProvider, useProposals } from './context.js'
import { OfflineChoiceDialog } from './OfflineChoiceDialog.js'

/** The offline question (feature/20261223-offline-building-blocks.md §1 D, §3). */

afterEach(cleanup)

function handlers(reconnect: () => Promise<boolean> = async () => false) {
  return {
    onReconnect: vi.fn(reconnect),
    onPropose: vi.fn(),
    onRead: vi.fn(),
    onClose: vi.fn(),
  }
}

describe('OfflineChoiceDialog', () => {
  it('shows nothing while closed', () => {
    render(<OfflineChoiceDialog open={false} canPropose {...handlers()} />)
    expect(screen.queryByTestId('offline-choice')).toBeNull()
  })

  it('hides Work in a proposal without canPropose', () => {
    render(<OfflineChoiceDialog open canPropose={false} {...handlers()} />)
    expect(screen.getByTestId('offline-reconnect')).toBeVisible()
    expect(screen.getByTestId('offline-read')).toBeVisible()
    expect(screen.queryByTestId('offline-propose')).toBeNull()
  })

  it('Read only calls onRead and closes', async () => {
    const user = userEvent.setup()
    const h = handlers()
    render(<OfflineChoiceDialog open canPropose {...h} />)
    await user.click(screen.getByTestId('offline-read'))
    expect(h.onRead).toHaveBeenCalledTimes(1)
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })

  it('Reconnect shows its progress, then Still offline when the server does not answer', async () => {
    const user = userEvent.setup()
    let answer!: (back: boolean) => void
    const h = handlers(() => new Promise<boolean>((resolve) => (answer = resolve)))
    render(<OfflineChoiceDialog open canPropose {...h} />)
    await user.click(screen.getByTestId('offline-reconnect'))
    expect(h.onReconnect).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('offline-reconnect')).toHaveTextContent('Reconnecting…')
    expect(screen.getByTestId('offline-reconnect')).toBeDisabled()
    answer(false)
    expect(await screen.findByTestId('offline-still')).toHaveTextContent('Still offline')
    expect(h.onClose).not.toHaveBeenCalled()
  })

  it('Reconnect that succeeds leaves closing to the host', async () => {
    const user = userEvent.setup()
    const h = handlers(async () => true)
    render(<OfflineChoiceDialog open canPropose {...h} />)
    await user.click(screen.getByTestId('offline-reconnect'))
    await waitFor(() =>
      expect(screen.getByTestId('offline-reconnect')).toHaveTextContent('Reconnect'),
    )
    expect(screen.queryByTestId('offline-still')).toBeNull()
  })

  it('Work in a proposal without proposal tools calls onPropose and closes', async () => {
    const user = userEvent.setup()
    const h = handlers()
    render(<OfflineChoiceDialog open canPropose {...h} />)
    await user.click(screen.getByTestId('offline-propose'))
    expect(h.onPropose).toHaveBeenCalledTimes(1)
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })

  it('Work in a proposal starts a proposal through the editor', async () => {
    const user = userEvent.setup()
    const adapters = memoryAdapters({
      catalog: new MemoryCatalog(),
      identity: new MemoryIdentity(),
    })
    const runtime = createTriccRuntime(adapters)
    const open: OpenProject = await runtime.create('P', createProject({ id: 'p', title: 'P' }))
    const h = handlers()
    let active: string | undefined
    function Active() {
      active = useProposals().active?.title
      return null
    }
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <AuditProvider project={open} store={new MemoryAuditStore()}>
          <ProposalsProvider
            project={open}
            store={new MemoryProposals()}
            files={new ProposalFiles(adapters.persistence)}
          >
            <OpenProjectProvider project={open}>
              <OfflineChoiceDialog open canPropose {...h} />
              <Active />
            </OpenProjectProvider>
          </ProposalsProvider>
        </AuditProvider>
      </TriccRuntimeProvider>,
    )
    await user.click(screen.getByTestId('offline-propose'))
    expect(h.onPropose).toHaveBeenCalledTimes(1)
    await user.type(screen.getByTestId('offline-proposal-tag'), 'field-visit')
    await user.type(screen.getByTestId('offline-proposal-title'), 'Field visit')
    await user.click(screen.getByTestId('offline-proposal-start'))
    await waitFor(() => expect(h.onClose).toHaveBeenCalledTimes(1))
    expect(active).toBe('Field visit')
  })
})
