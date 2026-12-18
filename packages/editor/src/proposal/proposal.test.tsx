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
  type ProjectRef,
  type Proposal,
  type ProposalSource,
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
        data-testid="host-review"
        onClick={() => proposals.review(proposals.proposals[0]?.id)}
      >
        open the first proposal's review, as a host's link does
      </button>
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

/**
 * The proposal files on a "server" that others write to as well: it says when they changed
 * (`subscribe`, the platform's `proposals` event), and it can refuse writes (offline).
 */
class LiveFiles extends ProposalFiles {
  private readonly listeners = new Set<() => void>()
  refuse = false
  writes = 0

  override async write(ref: ProjectRef, proposal: Proposal, source: ProposalSource) {
    this.writes++
    if (this.refuse) throw new Error('offline')
    await super.write(ref, proposal, source)
  }

  subscribe(_ref: ProjectRef, onChange: () => void): () => void {
    this.listeners.add(onChange)
    return () => this.listeners.delete(onChange)
  }

  changed(): void {
    for (const l of this.listeners) l()
  }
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
  const files = new LiveFiles(adapters.persistence)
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

/** A proposal made by someone else on the same guideline, as its file says. */
function madeElsewhere(tag: string, title: string) {
  const branch = forkProposal(ProjectDocument.fromProject(seed()), {
    tag,
    title,
    author: { kind: 'assistant', id: 'claude', name: 'Claude' },
  })
  branch.document.transact((tx) => tx.setActivityTitle('triage', { en: 'Danger signs' }))
  return { proposal: branch.proposal, source: branchSource(branch) }
}

/** The same proposal saved again later elsewhere, with `change` applied. */
function later(proposal: Proposal, change: Partial<Proposal>): Proposal {
  return { ...proposal, ...change, updatedAt: new Date(Date.now() + 60_000).toISOString() }
}

const rowTitles = () =>
  screen.queryAllByTestId('proposal-row').map((r) => r.querySelector('strong')?.textContent)

describe('proposals saved elsewhere (bug #173)', () => {
  it('shows a proposal added, changed and removed elsewhere: on list open, on focus, on subscribe', async () => {
    const user = userEvent.setup()
    const { open, store, files } = await setup()
    await waitFor(() => expect(screen.getByTestId('proposal-count')).toHaveTextContent('0'))

    // Added elsewhere after the project opened: opening the list reads the server again.
    const made = madeElsewhere('fever', 'Fever threshold')
    await files.write(open.ref, made.proposal, made.source)
    await user.click(screen.getByTestId('proposals-button'))
    await waitFor(() => expect(rowTitles()).toEqual(['Fever threshold']))
    expect(screen.getByTestId('proposals-button')).toHaveTextContent('Proposals (1)')

    // Changed elsewhere (renamed, then discarded): the tab getting the focus back reads it.
    await files.write(open.ref, later(made.proposal, { title: 'Fever 37.5' }), made.source)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(rowTitles()).toEqual(['Fever 37.5']))
    await files.write(
      open.ref,
      later(made.proposal, { title: 'Fever 37.5', status: 'discarded' }),
      made.source,
    )
    act(() => files.changed())
    await waitFor(() =>
      expect(screen.getByTestId('proposal-row')).toHaveAttribute('data-status', 'discarded'),
    )
    expect(screen.getByTestId('proposals-button')).toHaveTextContent(/^Proposals$/)

    // Removed elsewhere (withdrawn): the push drops it from the list and from this browser.
    await files.remove(open.ref, made.proposal)
    act(() => files.changed())
    await screen.findByTestId('proposals-empty')
    expect(await store.list(open.ref)).toEqual([])
  })

  it('keeps unsaved edits made here when the file changed elsewhere, until Reload', async () => {
    const user = userEvent.setup()
    const { open, files } = await setup()
    await startProposal(user)
    await user.click(screen.getByTestId('edit-title'))
    await waitFor(async () => {
      const [file] = (await files.read(open.ref)).proposals
      expect(file?.source.changes.length).toBeGreaterThan(0)
    })

    // The next edit cannot be written (offline): it stays unsaved in this browser.
    files.refuse = true
    const tried = files.writes
    await user.click(screen.getByTestId('edit-version'))
    await waitFor(() => expect(files.writes).toBeGreaterThan(tried), { timeout: 3000 })

    // Meanwhile someone renames the proposal on the server.
    const [file] = (await files.read(open.ref)).proposals
    const theirs = later(file!.proposal, { title: 'Renamed elsewhere' })
    await adaptersWrite(files, open.ref, theirs, file!.source)
    act(() => files.changed())
    await user.click(screen.getByTestId('proposals-button'))
    expect(await screen.findByTestId('proposal-changed-elsewhere')).toBeInTheDocument()
    expect(rowTitles()).toEqual(['Clearer title'])
    expect(screen.getByTestId('proposal-band')).toHaveTextContent('Clearer title')

    files.refuse = false
    await user.click(screen.getByTestId('proposal-reload'))
    await waitFor(() => expect(rowTitles()).toEqual(['Renamed elsewhere']))
    expect(screen.queryByTestId('proposal-changed-elsewhere')).toBeNull()
    // Still editing it, now as the server has it.
    expect(screen.getByTestId('proposal-band')).toHaveTextContent('Renamed elsewhere')
    // The edits kept here were never written over theirs.
    expect((await files.read(open.ref)).proposals[0]!.proposal.title).toBe('Renamed elsewhere')
  })
})

describe('a host opens a proposal’s review by id (proposal-review-link)', () => {
  it('opens the review from outside the Proposals button, and closes it', async () => {
    const user = userEvent.setup()
    const { open, files } = await setup()
    const made = madeElsewhere('fever', 'Fever threshold')
    await files.write(open.ref, made.proposal, made.source)
    act(() => files.changed())
    await waitFor(() => expect(screen.getByTestId('proposal-count')).toHaveTextContent('1'))
    expect(screen.queryByTestId('proposal-review-panel')).toBeNull()

    await user.click(screen.getByTestId('host-review'))
    const panel = await screen.findByTestId('proposal-review-panel')
    expect(panel).toHaveAccessibleName('Review: Fever threshold')
    expect(await within(panel).findByTestId('review-count-items')).toHaveTextContent('1')
    await user.click(within(panel).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('proposal-review-panel')).toBeNull()
  })
})

/** Write as another client would, past the refusal this browser sees. */
async function adaptersWrite(
  files: LiveFiles,
  ref: ProjectRef,
  proposal: Proposal,
  source: ProposalSource,
) {
  const refuse = files.refuse
  files.refuse = false
  await files.write(ref, proposal, source)
  files.refuse = refuse
}
