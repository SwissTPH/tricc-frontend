import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import {
  createProject,
  createTriccRuntime,
  LocalDiscussions,
  REVIEW_CAPABILITIES,
  type Capability,
  type DiscussionPort,
  type OpenProject,
  type Person,
  type TriccRuntime,
} from '@tricc/core'
import { MemorySharing } from '@tricc/core/testing'
import { MemoryCatalog, MemoryIdentity, memoryAdapters } from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider, useCanWrite } from '../runtime/context.js'
import { ActiveDocumentContext } from '../runtime/context.js'
import { DiscussionSection } from './Discussion.js'
import { SharingSettings } from '../project/SharingSettings.js'
import { mentionAt, tagFor } from './People.js'

// tricc_platform feature/20261216-organisations-sharing.md §5, §6: naming people on the platform.

afterEach(cleanup)

/** LocalDiscussions with a directory of people and assignment, as the platform's port is. */
function withPeople(runtime: TriccRuntime): DiscussionPort {
  const local = new LocalDiscussions(runtime)
  return Object.assign(Object.create(local) as LocalDiscussions, {
    id: 'people',
    people: true,
    assign: async (open: OpenProject, discussionId: string, person: Person | null) => {
      open.document.discuss(
        {
          by: { id: 'local', name: 'Local author' },
          at: '2026-12-16T00:00:00Z',
          canModerate: true,
        },
        (tx) => tx.assign(discussionId, person),
      )
    },
  })
}

async function setup(opts: { people?: boolean; capabilities?: Iterable<Capability> } = {}) {
  const identity = new MemoryIdentity({ id: 'local', displayName: 'Ann' })
  if (opts.capabilities) identity.setCapabilities(opts.capabilities)
  const sharing = new MemorySharing('p', {
    organisation: { id: 'o', name: 'Org' },
    members: [
      { id: 'local', name: 'Ann', role: 'owner' },
      { id: 'u-bea', name: 'Bea', role: 'reviewer', email: 'bea@example.org' },
    ],
    directory: [{ id: 'u-dora', name: 'Dora', email: 'dora@example.org' }],
  })
  const runtime = createTriccRuntime({
    ...memoryAdapters({ catalog: new MemoryCatalog(), identity }),
    ...(opts.people === false ? {} : { sharing, discussion: withPeople }),
  })
  const open = await runtime.create('P', createProject({ id: 'p', title: 'P' }))
  // The catalog names the project after its title; the sharing fake knows it as `p`.
  const project: OpenProject = { ...open, ref: { ...open.ref, id: 'p' } }
  return { runtime, project, sharing, identity }
}

function renderSection(runtime: TriccRuntime, project: OpenProject) {
  return render(
    <TriccRuntimeProvider runtime={runtime}>
      <OpenProjectProvider project={project}>
        <DiscussionSection anchor={{ kind: 'project' }} />
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
}

function type(field: HTMLTextAreaElement, value: string) {
  fireEvent.change(field, { target: { value, selectionStart: value.length } })
  field.setSelectionRange(value.length, value.length)
  fireEvent.select(field)
}

describe('mentionAt and tagFor', () => {
  it('finds the @query before the caret, not an email', () => {
    expect(mentionAt('ask @be', 7)).toEqual({ start: 4, query: 'be' })
    expect(mentionAt('mail a@b', 8)).toBeNull()
    expect(tagFor({ id: 'pending:1', name: 'Ext [x]' })).toBe('@[Ext x](user:pending:1)')
  })
})

describe('the @ picker', () => {
  it('offers the project people and inserts a tag', async () => {
    const { runtime, project } = await setup()
    renderSection(runtime, project)
    const field = screen.getByTestId('discussion-text') as HTMLTextAreaElement
    type(field, 'Can @Be')
    const picker = await screen.findByTestId('mention-picker')
    await waitFor(() => expect(within(picker).getByText('Bea')).toBeTruthy())
    fireEvent.mouseDown(within(picker).getByText('Bea'))
    expect(field.value).toBe('Can @[Bea](user:u-bea) ')
  })

  it('is absent without a people directory', async () => {
    const { runtime, project } = await setup({ people: false })
    renderSection(runtime, project)
    type(screen.getByTestId('discussion-text') as HTMLTextAreaElement, 'Can @Be')
    await new Promise((r) => setTimeout(r, 200))
    expect(screen.queryByTestId('mention-picker')).toBeNull()
  })

  it('adds an external person over the draft and tags them as pending', async () => {
    const { runtime, project, sharing } = await setup()
    renderSection(runtime, project)
    const field = screen.getByTestId('discussion-text') as HTMLTextAreaElement
    type(field, 'Please check @Zoe')
    fireEvent.mouseDown(await screen.findByTestId('people-add-external'))
    expect(screen.getByTestId('add-person-dialog')).toBeTruthy()
    expect((screen.getByTestId('add-person-name') as HTMLInputElement).value).toBe('Zoe')
    fireEvent.change(screen.getByTestId('add-person-email'), {
      target: { value: 'zoe@example.org' },
    })
    fireEvent.click(await screen.findByTestId('add-person-scope-organisation'))
    fireEvent.click(screen.getByTestId('add-person-save'))
    await waitFor(() => expect(field.value).toBe('Please check @[Zoe](user:pending:1) '))
    expect(screen.queryByTestId('add-person-dialog')).toBeNull()
    expect([...sharing.pendingPeople.values()][0]?.scope).toBe('organisation')
  })
})

describe('the assignee', () => {
  it('assigns a person and clears it', async () => {
    const { runtime, project } = await setup()
    await runtime.discussion.start(project, { kind: 'project' }, 'Question', [])
    renderSection(runtime, project)
    expect(screen.getByTestId('discussion-assignee').textContent).toContain('Unassigned')
    fireEvent.click(screen.getByTestId('discussion-assign'))
    const picker = await screen.findByTestId('assign-picker')
    await waitFor(() => expect(within(picker).getByText('Bea')).toBeTruthy())
    fireEvent.mouseDown(within(picker).getByText('Bea'))
    await waitFor(() =>
      expect(screen.getByTestId('discussion-assignee').textContent).toContain('Assigned to Bea'),
    )
    fireEvent.click(screen.getByTestId('discussion-assign'))
    fireEvent.click(await screen.findByTestId('discussion-unassign'))
    await waitFor(() =>
      expect(screen.getByTestId('discussion-assignee').textContent).toContain('Unassigned'),
    )
  })
})

describe('Sharing settings', () => {
  function renderSharing(runtime: TriccRuntime, project: OpenProject) {
    return render(
      <TriccRuntimeProvider runtime={runtime}>
        <OpenProjectProvider project={project}>
          <SharingSettings />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
  }

  it('is not rendered without a sharing port', async () => {
    const { runtime, project } = await setup({ people: false })
    renderSharing(runtime, project)
    expect(screen.queryByTestId('sharing-settings')).toBeNull()
  })

  it('changes the organisation role, a member role, and validates a pending person', async () => {
    const { runtime, project, sharing } = await setup()
    await sharing.addPending('p', {
      name: 'Zoe',
      email: 'zoe@example.org',
      role: 'contributor',
      scope: 'project',
    })
    renderSharing(runtime, project)
    const org = (await screen.findByTestId('sharing-org-access')) as HTMLSelectElement
    fireEvent.change(org, { target: { value: 'reviewer' } })
    await waitFor(() => expect(sharing.orgAccess).toBe('reviewer'))
    const roles = screen.getAllByTestId('sharing-member-role') as HTMLSelectElement[]
    fireEvent.change(roles[1]!, { target: { value: 'contributor' } })
    await waitFor(() => expect(sharing.members.get('u-bea')?.role).toBe('contributor'))
    fireEvent.click(screen.getByTestId('sharing-validate'))
    expect((await screen.findByTestId('sharing-invite-link')).textContent).toContain(
      'https://example.org/invite/',
    )
  })
  it('gives the project to one of my organisations, or to none, and says so in tricc.yaml', async () => {
    const { runtime, project, sharing } = await setup()
    sharing.ownOrganisations.push({ id: 'o-moh', name: 'MoH' })
    renderSharing(runtime, project)
    const owner = (await screen.findByTestId('sharing-org-owner')) as HTMLSelectElement
    const names = () => [...owner.options].map((o) => o.text)
    await waitFor(() => expect(names()).toEqual(['None (personal)', 'Org', 'MoH']))
    expect(owner.value).toBe('o')
    fireEvent.change(owner, { target: { value: 'o-moh' } })
    await waitFor(() => expect(sharing.organisation?.id).toBe('o-moh'))
    expect(project.document.snapshot().owner).toEqual({ id: 'o-moh', name: 'MoH' })
    await waitFor(() => expect(screen.getByLabelText('All members of MoH')).toBeTruthy())
    fireEvent.change(screen.getByTestId('sharing-org-owner'), { target: { value: '' } })
    await waitFor(() => expect(sharing.organisation).toBeUndefined())
    expect(project.document.snapshot().owner).toBeUndefined()
  })

  it('has no organisation owner picker when the port cannot move projects', async () => {
    const { runtime, project, sharing } = await setup()
    Object.assign(sharing, { setOrganisation: undefined })
    renderSharing(runtime, project)
    await screen.findByTestId('sharing-org-access')
    expect(screen.queryByTestId('sharing-org-owner')).toBeNull()
  })
})

describe('proposal.write inside a branch', () => {
  function Probe() {
    return <span data-testid="can-write">{String(useCanWrite())}</span>
  }

  it('lets a contributor edit a branch but not the guideline', async () => {
    const contributor = [...REVIEW_CAPABILITIES, 'proposal.write'] as Capability[]
    const { runtime, project } = await setup({ capabilities: contributor })
    const { rerender } = render(
      <TriccRuntimeProvider runtime={runtime}>
        <OpenProjectProvider project={project}>
          <Probe />
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    expect(screen.getByTestId('can-write').textContent).toBe('false')
    rerender(
      <TriccRuntimeProvider runtime={runtime}>
        <ActiveDocumentContext.Provider value={project.document}>
          <OpenProjectProvider project={project}>
            <Probe />
          </OpenProjectProvider>
        </ActiveDocumentContext.Provider>
      </TriccRuntimeProvider>,
    )
    expect(screen.getByTestId('can-write').textContent).toBe('true')
  })
})
