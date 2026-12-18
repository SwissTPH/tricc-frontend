import { beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createProject,
  createTriccRuntime,
  elementKey,
  MemoryAuditStore,
  MemoryProposals,
  ProjectDocument,
  ProposalFiles,
  branchSource,
  encodeProposalFile,
  forkProposal,
  type OpenProject,
  type Project,
  type TriccRuntime,
} from '@tricc/core'
import { MemoryCatalog, MemoryIdentity, memoryAdapters } from '@tricc/adapters-memory'
import {
  OpenProjectProvider,
  TriccRuntimeProvider,
  useMutate,
  useProjectSnapshot,
} from '../runtime/context.js'
import { AuditProvider } from '../audit/context.js'
import { ProposalsProvider, useProposals } from './context.js'
import { ProposalsButton } from './Proposals.js'

function seed(): Project {
  const project = createProject({ id: 'p', title: 'P' })
  project.audit = true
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

/** What the views show, and an edit made the way a view makes it. */
function Probe() {
  const title = useProjectSnapshot().activities['triage']?.title?.['en']
  const mutate = useMutate()
  const proposals = useProposals()
  return (
    <>
      <p data-testid="shown-title">{title}</p>
      <button
        type="button"
        data-testid="edit-title"
        onClick={() => mutate((tx) => tx.setActivityTitle('triage', { en: 'Danger signs' }))}
      >
        edit
      </button>
      <p data-testid="proposal-count">{proposals.proposals.length}</p>
      <button
        type="button"
        data-testid="edit-version"
        onClick={() => mutate((tx) => tx.setMeta('version', '9.9.9'))}
      >
        version
      </button>
      <button
        type="button"
        data-testid="drop-start"
        onClick={() => mutate((tx) => tx.removeNode('triage', 's'))}
      >
        drop start
      </button>
    </>
  )
}

async function setup(withFiles: Record<string, string> = {}) {
  const identity = new MemoryIdentity()
  const adapters = memoryAdapters({ catalog: new MemoryCatalog(), identity })
  const runtime: TriccRuntime = createTriccRuntime(adapters)
  const open: OpenProject = await runtime.create('P', seed())
  // Files that came with the project (a repository, an export), there before it opens.
  const paths = Object.keys(withFiles)
  if (paths.length)
    await adapters.persistence.write(open.ref, { files: withFiles, changed: paths, removed: [] })
  const audit = new MemoryAuditStore()
  const store = new MemoryProposals()
  const files = new ProposalFiles(adapters.persistence)
  render(
    <TriccRuntimeProvider runtime={runtime}>
      <AuditProvider project={open} store={audit}>
        <ProposalsProvider project={open} store={store} files={files}>
          <OpenProjectProvider project={open}>
            <ProposalsButton />
            <Probe />
          </OpenProjectProvider>
        </ProposalsProvider>
      </AuditProvider>
    </TriccRuntimeProvider>,
  )
  return { open, audit, store, files, adapters }
}

const mainTitle = (open: OpenProject) => open.document.snapshot().activities['triage']!.title!['en']

async function startProposal(user: ReturnType<typeof userEvent.setup>, tag = 'clearer-title') {
  await user.click(screen.getByTestId('proposals-button'))
  await user.click(await screen.findByTestId('proposal-new'))
  await user.type(screen.getByTestId('proposal-tag'), tag)
  await user.type(screen.getByTestId('proposal-title'), 'Clearer title')
  await user.click(screen.getByTestId('proposal-start'))
  await screen.findByTestId('proposal-band')
}

beforeEach(() => {
  cleanup()
  localStorage.clear()
})

describe('proposals in the editor', () => {
  it('edits the proposal in propose mode and leaves the guideline unchanged', async () => {
    const user = userEvent.setup()
    const { open, store } = await setup()
    await startProposal(user)
    expect(screen.getByTestId('proposal-band')).toHaveTextContent('Proposing: Clearer title')

    await user.click(screen.getByTestId('edit-title'))
    expect(screen.getByTestId('shown-title')).toHaveTextContent('Danger signs')
    expect(mainTitle(open)).toBe('Triage')

    await user.click(screen.getByTestId('proposal-band-leave'))
    expect(screen.getByTestId('shown-title')).toHaveTextContent('Triage')
    expect(screen.queryByTestId('proposal-band')).toBeNull()
    // The branch was stored with its edit.
    await waitFor(async () => {
      const [p] = await store.list(open.ref)
      const stored = await store.load(open.ref, p!.id)
      expect(stored?.state).toBeDefined()
    })
  })

  it('reviews side by side, merges as one undo step with an audit entry', async () => {
    const user = userEvent.setup()
    const { open, audit } = await setup()
    await startProposal(user)
    await user.click(screen.getByTestId('edit-title'))
    await user.click(screen.getByTestId('proposal-band-review'))

    const panel = await screen.findByTestId('proposal-review-panel')
    // No conflict: the review opens on the Proposal tab.
    await user.click(await within(panel).findByTestId('review-tab-changes'))
    const item = await within(panel).findByTestId('review-item')
    expect(item).toHaveAttribute('data-key', elementKey.activity('triage'))
    expect(item).toHaveAttribute('data-state', 'take')
    await user.click(within(item).getByRole('button'))
    const table = within(panel).getByTestId('review-side-by-side')
    expect(table).toHaveTextContent('Guideline now')
    expect(table).toHaveTextContent('"en": "Triage"')
    expect(table).toHaveTextContent('"en": "Danger signs"')

    await user.type(within(panel).getByTestId('merge-note'), 'Reviewed')
    await user.click(within(panel).getByTestId('proposal-merge'))
    await waitFor(() => expect(mainTitle(open)).toBe('Danger signs'))
    expect(screen.queryByTestId('proposal-band')).toBeNull()

    await waitFor(async () => {
      const entries = await audit.list(open.ref)
      const merged = entries.find((e) => e.proposal)
      expect(merged).toMatchObject({ note: 'Reviewed', proposal: { title: 'Clearer title' } })
    })
    act(() => open.document.undo.undo())
    expect(mainTitle(open)).toBe('Triage')

    await user.click(screen.getByTestId('proposals-button'))
    const row = await screen.findByTestId('proposal-row')
    expect(row).toHaveAttribute('data-status', 'merged')
  })

  it('shows a conflict when the guideline changed the same element, and merges the pick', async () => {
    const user = userEvent.setup()
    const { open } = await setup()
    await startProposal(user)
    await user.click(screen.getByTestId('edit-title'))
    act(() => open.document.transact((tx) => tx.setActivityTitle('triage', { en: 'Assessment' })))

    await user.click(screen.getByTestId('proposal-band-review'))
    const panel = await screen.findByTestId('proposal-review-panel')
    // A conflict waits for a choice: the review opens on Changes.
    const item = await within(panel).findByTestId('review-item')
    expect(within(panel).getByTestId('review-tab-changes')).toHaveAttribute('data-state', 'active')
    expect(within(panel).getByTestId('review-tab-changes')).toHaveTextContent(
      'Changes (1 · 1 conflict)',
    )
    expect(item).toHaveAttribute('data-state', 'conflict')
    expect(within(panel).getByTestId('merge-blocked')).toHaveTextContent('1 conflict')
    expect(within(panel).getByTestId('proposal-merge')).toBeDisabled()

    await user.click(within(item).getByRole('button'))
    await user.click(within(panel).getByTestId('pick-proposal'))
    await waitFor(() => expect(within(panel).getByTestId('proposal-merge')).toBeEnabled())
    // Deciding it drops the count; the tab stays where it is.
    expect(within(panel).getByTestId('review-tab-changes')).toHaveTextContent('Changes (1)')
    expect(within(panel).getByTestId('review-detail')).toBeInTheDocument()
    await user.click(within(panel).getByTestId('proposal-merge'))
    await waitFor(() => expect(mainTitle(open)).toBe('Danger signs'))
  })

  it('merges only the picked items and keeps the proposal open for the rest', async () => {
    const user = userEvent.setup()
    const { open } = await setup()
    await startProposal(user)
    await user.click(screen.getByTestId('edit-title'))
    await user.click(screen.getByTestId('edit-version'))
    await user.click(screen.getByTestId('proposal-band-review'))
    const panel = await screen.findByTestId('proposal-review-panel')
    await user.click(await within(panel).findByTestId('review-tab-changes'))
    await within(panel).findAllByTestId('review-item')

    await user.click(within(panel).getByTestId('review-pick-items'))
    expect(within(panel).getByTestId('merge-blocked')).toHaveTextContent('Pick at least one')
    const titleRow = within(panel)
      .getAllByTestId('review-item')
      .find((r) => r.getAttribute('data-key') === elementKey.activity('triage'))!
    await user.click(within(titleRow).getByTestId('review-pick'))
    expect(within(panel).getByTestId('proposal-merge')).toHaveTextContent('Merge selected (1)')
    // The activity item shows its diagram.
    await user.click(within(titleRow).getByRole('button'))
    expect(within(panel).getByTestId('activity-diff')).toBeInTheDocument()

    await user.click(within(panel).getByTestId('proposal-merge'))
    await waitFor(() => expect(mainTitle(open)).toBe('Danger signs'))
    expect(open.document.snapshot().version).not.toBe('9.9.9')
    await user.click(screen.getByTestId('proposals-button'))
    expect(await screen.findByTestId('proposal-row')).toHaveAttribute('data-status', 'open')
  })

  it('discards, deletes, and writes and removes the proposal file', async () => {
    const user = userEvent.setup()
    const { open, files } = await setup()
    await startProposal(user)
    await user.click(screen.getByTestId('edit-title'))
    await waitFor(async () => expect((await files.read(open.ref)).proposals).toHaveLength(1))
    await user.click(screen.getByTestId('proposal-band-review'))
    await user.click(await screen.findByTestId('proposal-discard'))
    expect(screen.queryByTestId('proposal-band')).toBeNull()
    expect(mainTitle(open)).toBe('Triage')

    await user.click(screen.getByTestId('proposals-button'))
    const row = await screen.findByTestId('proposal-row')
    await waitFor(() => expect(row).toHaveAttribute('data-status', 'discarded'))
    await user.click(within(row).getByTestId('proposal-delete'))
    await screen.findByTestId('proposals-empty')
    expect((await files.read(open.ref)).proposals).toHaveLength(0)
  })

  it('opens a proposal file found with the project, and refuses a bad import', async () => {
    const user = userEvent.setup()
    // A proposal made on another copy of the same guideline.
    const elsewhere = forkProposal(ProjectDocument.fromProject(seed()), {
      tag: 'clearer-title',
      title: 'Clearer title',
      author: { kind: 'person', id: 'u-ada', name: 'Ada' },
    })
    elsewhere.document.transact((tx) => tx.setActivityTitle('triage', { en: 'Danger signs' }))
    const third = await setup({
      'proposals/clearer-title.proposal.json': encodeProposalFile(
        elsewhere.proposal,
        branchSource(elsewhere),
      ),
      'proposals/bad.proposal.json': '{',
    })
    await waitFor(() => expect(screen.getByTestId('proposal-count')).toHaveTextContent('1'))
    await user.click(screen.getByTestId('proposals-button'))
    expect(await screen.findByTestId('proposal-unreadable')).toHaveTextContent('bad.proposal.json')
    await user.click(screen.getByTestId('proposal-review'))
    const panel = await screen.findByTestId('proposal-review-panel')
    await user.click(await within(panel).findByTestId('review-tab-changes'))
    expect(await within(panel).findByTestId('review-item')).toHaveAttribute('data-state', 'take')
    await user.click(within(panel).getByTestId('proposal-merge'))
    await waitFor(() =>
      expect(third.open.document.snapshot().activities['triage']!.title!['en']).toBe(
        'Danger signs',
      ),
    )

    // An import that is not a proposal is refused with the reason, and nothing is kept.
    await user.click(screen.getByTestId('proposals-button'))
    const input = screen.getByTestId('proposal-import') as HTMLInputElement
    await user.upload(
      input,
      new File(['{"hello":1}'], 'x.proposal.json', { type: 'application/json' }),
    )
    expect(await screen.findByTestId('proposals-error')).toHaveTextContent('not a TRICC proposal')
    expect(screen.getAllByTestId('proposal-row')).toHaveLength(1)
  })

  it('shows the proposal, its changes and its problems in three tabs, Merge under each', async () => {
    const user = userEvent.setup()
    await setup()
    await startProposal(user)
    // Drop the start node: the merge would leave the activity without a start.
    await user.click(screen.getByTestId('edit-title'))
    await user.click(screen.getByTestId('drop-start'))
    await user.click(screen.getByTestId('proposal-band-review'))
    const panel = await screen.findByTestId('proposal-review-panel')

    // No conflict: it opens on Proposal, with the facts and the counts.
    const proposalTab = await within(panel).findByTestId('review-tab-proposal')
    expect(proposalTab).toHaveAttribute('data-state', 'active')
    const facts = within(panel).getByTestId('review-proposal')
    expect(facts).toHaveTextContent('Open')
    expect(within(panel).getByTestId('review-count-conflicts')).toHaveTextContent('0')
    const items = Number(within(panel).getByTestId('review-count-items').textContent)
    const problems = Number(within(panel).getByTestId('review-count-problems').textContent)
    expect(items).toBeGreaterThan(0)
    expect(problems).toBeGreaterThan(0)
    expect(within(panel).getByTestId('review-tab-changes')).toHaveTextContent(`Changes (${items})`)
    const problemsTab = within(panel).getByTestId('review-tab-problems')
    expect(problemsTab).toHaveTextContent(`Problems (${problems})`)
    expect(problemsTab).toHaveAttribute('data-severity', 'error')
    // Only the active tab is mounted.
    expect(within(panel).queryByTestId('review-items')).toBeNull()
    expect(within(panel).queryByTestId('review-issues')).toBeNull()
    expect(within(panel).getByTestId('proposal-merge')).toBeInTheDocument()

    await user.click(within(panel).getByTestId('review-tab-changes'))
    expect(within(panel).getByTestId('review-items')).toBeInTheDocument()
    expect(within(panel).getByTestId('review-detail')).toBeInTheDocument()
    expect(within(panel).queryByTestId('review-counts')).toBeNull()
    expect(within(panel).getByTestId('proposal-merge')).toBeInTheDocument()

    await user.click(problemsTab)
    const issues = within(panel).getByTestId('review-issues')
    expect(within(issues).getAllByRole('listitem')).toHaveLength(problems)
    expect(within(panel).queryByTestId('review-items')).toBeNull()
    expect(within(panel).getByTestId('proposal-merge')).toBeInTheDocument()
  })

  it('says when the merge adds no problems', async () => {
    const user = userEvent.setup()
    await setup()
    await startProposal(user)
    await user.click(screen.getByTestId('edit-title'))
    await user.click(screen.getByTestId('proposal-band-review'))
    const panel = await screen.findByTestId('proposal-review-panel')
    const problemsTab = await within(panel).findByTestId('review-tab-problems')
    expect(problemsTab).toHaveTextContent('Problems (0)')
    expect(problemsTab).not.toHaveAttribute('data-severity')
    await user.click(problemsTab)
    expect(within(panel).getByTestId('review-no-issues')).toHaveTextContent(
      'The merge adds no problems.',
    )
  })
})
