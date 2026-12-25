import { beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createProject, createTriccRuntime, type OpenProject, type Project } from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { TriccRuntimeProvider } from '../runtime/context.js'
import { TERMS } from '../blocks/terms.js'
import { ProjectWorkspace, type ProjectWorkspaceFrame } from './ProjectWorkspace.js'
import type { WorkspaceRoute } from './route.js'

function seed(): Project {
  const project = createProject({ id: 'test-guideline', title: 'Test guideline' })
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

async function openProject(): Promise<{
  runtime: ReturnType<typeof createTriccRuntime>
  open: OpenProject
}> {
  const persistence = new MemoryPersistence()
  const identity = new MemoryIdentity()
  const runtime = createTriccRuntime(
    memoryAdapters({ persistence, catalog: new MemoryCatalog(), identity }),
  )
  const open = await runtime.create('Test guideline', seed())
  return { runtime, open }
}

beforeEach(cleanup)

describe('ProjectWorkspace', () => {
  it('reports where the author goes and follows the host back', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    const reported: WorkspaceRoute[] = []
    const view = (route: WorkspaceRoute) => (
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          route={route}
          onRouteChange={(r) => reported.push(r)}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>
    )
    const { rerender } = render(view({ view: 'activity', trail: ['triage'] }))
    expect(screen.getByTestId('activity-editor')).toBeInTheDocument()
    expect(reported).toEqual([])

    await user.click(screen.getByTestId('tab-dictionary'))
    expect(reported.at(-1)).toMatchObject({ view: 'dictionary' })
    rerender(view(reported.at(-1)!))
    await user.click(screen.getByTestId('tab-activities'))
    expect(reported.at(-1)).toEqual({ view: 'activities' })
    rerender(view(reported.at(-1)!))
    const count = reported.length

    // Back, twice: the host's URL changes and the workspace follows without reporting again.
    rerender(view({ view: 'dictionary' }))
    expect(screen.getByTestId('dictionary-view')).toBeInTheDocument()
    rerender(view({ view: 'activity', trail: ['triage'] }))
    expect(screen.getByTestId('activity-editor')).toBeInTheDocument()
    expect(reported.length).toBe(count)
  })

  it('selects the Project tab on the overview, not Activities, and goes back to it', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )
    expect(screen.getByTestId('tab-project')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('tab-activities')).toHaveAttribute('aria-selected', 'false')
    await user.click(screen.getByTestId('tab-activities'))
    expect(screen.getByTestId('tab-project')).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByTestId('tab-activities')).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByTestId('tab-project'))
    expect(screen.getByTestId('tab-project')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('tab-activities')).toHaveAttribute('aria-selected', 'false')
  })

  it('opens the overview, then an activity, the dictionary and media', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          onHome={() => {}}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )

    expect(screen.getByTestId('project-overview')).toBeInTheDocument()
    expect(screen.getByTestId('nav-overview')).toHaveTextContent('Test guideline')

    await user.click(screen.getByTestId('tab-activities'))
    await user.click(screen.getByTestId('library-card-triage'))
    expect(screen.getByTestId('activity-editor')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-triage')).toHaveTextContent('Triage')

    await user.click(screen.getByTestId('tab-dictionary'))
    expect(screen.getByTestId('dictionary-view')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('Data dictionary')

    await user.click(screen.getByTestId('tab-media'))
    expect(screen.getByTestId('media-view')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('Media')

    await user.click(screen.getByTestId('nav-overview'))
    expect(screen.getByTestId('project-overview')).toBeInTheDocument()
  })

  it('shows the activities as a grid from their tab, and opens a card', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )

    await user.click(screen.getByTestId('tab-activities'))
    expect(screen.getByTestId('library-view-activity')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('Activities')
    expect(screen.getByTestId('library-grid-activity')).toContainElement(
      screen.getByTestId('library-card-triage'),
    )

    await user.type(screen.getByTestId('library-search-activity'), 'nothing like it')
    expect(screen.getByTestId('library-no-match-activity')).toBeInTheDocument()
    await user.clear(screen.getByTestId('library-search-activity'))

    await user.click(screen.getByTestId('library-card-triage'))
    expect(screen.queryByTestId('library-view-activity')).not.toBeInTheDocument()
    expect(screen.getByTestId('activity-editor')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-triage')).toHaveTextContent('Triage')
  })

  it('opens the activities grid from the overview Info panel', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )

    const info = () => screen.getByTestId('project-info')
    expect(within(info()).queryByRole('button', { name: 'Segments' })).not.toBeInTheDocument()
    await user.click(within(info()).getByRole('button', { name: 'Activities' }))
    expect(screen.getByTestId('library-view-activity')).toBeInTheDocument()
    expect(screen.getByTestId('tab-activities')).toHaveAttribute('aria-selected', 'true')
  })

  it('goes back from an open table to the list by the breadcrumbs and Logic > Tables', async () => {
    const user = userEvent.setup()
    const project = seed()
    project.decisionTables = {
      dose: {
        id: 'dose',
        hitPolicy: 'first',
        inputs: [{ name: 'weight', type: 'decimal' }],
        outputs: [{ name: 'dose', type: 'decimal' }],
        rules: [['>= 20', '2.5']],
      },
    }
    const runtime = createTriccRuntime(
      memoryAdapters({
        persistence: new MemoryPersistence(),
        catalog: new MemoryCatalog(),
        identity: new MemoryIdentity(),
      }),
    )
    const open = await runtime.create('Test guideline', project)
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )

    expect(screen.queryByTestId('tab-tables')).toBeNull()
    await user.click(screen.getByTestId('tab-logic'))
    await user.click(screen.getByTestId('nav-logic-tables'))
    await user.click(screen.getByTestId('table-row-dose'))
    expect(screen.getByTestId('table-editor')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('dose')

    await user.click(screen.getByTestId('crumb-logic-tables'))
    expect(screen.queryByTestId('table-editor')).not.toBeInTheDocument()
    expect(screen.getByTestId('tables-list')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent('Tables')

    await user.click(screen.getByTestId('table-row-dose'))
    await user.click(screen.getByTestId('nav-logic-tables'))
    expect(screen.queryByTestId('table-editor')).not.toBeInTheDocument()
    expect(screen.getByTestId('tables-list')).toBeInTheDocument()

    // The overview's Decision tables link, which opened the old Tables tab, opens Logic > Tables.
    await user.click(screen.getByTestId('nav-overview'))
    await user.click(within(screen.getByTestId('info-tables')).getByRole('button'))
    expect(screen.getByTestId('tables-list')).toBeInTheDocument()
    expect(screen.getByTestId('tab-logic')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('nav-logic-tables')).toHaveAttribute('aria-current', 'true')
  })

  it('opens the building blocks and names them in the breadcrumbs', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )

    await user.click(screen.getByTestId('tab-blocks'))
    expect(screen.getByTestId('blocks-view')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-extra')).toHaveTextContent(TERMS.blocks)

    // An activity opened from the Activities grid leaves the blocks view.
    await user.click(screen.getByTestId('tab-activities'))
    await user.click(screen.getByTestId('library-card-triage'))
    expect(screen.queryByTestId('blocks-view')).not.toBeInTheDocument()
    expect(screen.getByTestId('activity-editor')).toBeInTheDocument()
  })

  it('hands the host showDiscussion, which opens the activity on its discussion', async () => {
    const { runtime, open } = await openProject()
    let show: ProjectWorkspaceFrame['showDiscussion'] | undefined
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          frame={({ crumbs, body, showDiscussion }) => {
            show = showDiscussion
            return (
              <div>
                <header>{crumbs}</header>
                <main>{body}</main>
              </div>
            )
          }}
        />
      </TriccRuntimeProvider>,
    )
    expect(screen.getByTestId('project-overview')).toBeInTheDocument()

    act(() => show!({ kind: 'node', activityId: 'triage', nodeId: 's' }, 'thread-1'))
    expect(screen.getByTestId('activity-editor')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-triage')).toBeInTheDocument()
    expect(screen.getByTestId('tab-discussion')).toHaveAttribute('aria-selected', 'true')
  })

  it('keeps the open activity while the host has no project, then shows it again', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    const { rerender } = render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          onHome={() => {}}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )
    await user.click(screen.getByTestId('tab-activities'))
    await user.click(screen.getByTestId('library-card-triage'))

    rerender(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          onHome={() => {}}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )
    expect(screen.queryByTestId('activity-editor')).not.toBeInTheDocument()

    rerender(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          onHome={() => {}}
          frame={({ crumbs, body }) => (
            <div>
              <header>{crumbs}</header>
              <main>{body}</main>
            </div>
          )}
        />
      </TriccRuntimeProvider>,
    )
    expect(screen.getByTestId('activity-editor')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-triage')).toBeInTheDocument()
  })

  it('shows the host commands in Project settings, and their dialogs do not save it', async () => {
    const user = userEvent.setup()
    const { runtime, open } = await openProject()
    let submitted = 0
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <ProjectWorkspace
          project={open}
          initialSettingsOpen
          settingsActions={
            <form
              onSubmit={(e) => {
                e.preventDefault()
                submitted++
              }}
            >
              <button type="submit" data-testid="host-command">
                Export
              </button>
            </form>
          }
          frame={({ body }) => <main>{body}</main>}
        />
      </TriccRuntimeProvider>,
    )
    const settings = screen.getByTestId('project-settings')
    const actions = within(settings).getByTestId('project-settings-actions')
    await user.clear(within(settings).getByTestId('project-title'))
    await user.type(within(settings).getByTestId('project-title'), 'Renamed')
    await user.click(within(actions).getByTestId('host-command'))
    expect(submitted).toBe(1)
    // The host's submit did not save and close the settings.
    expect(screen.getByTestId('project-settings')).toBeInTheDocument()
    expect(open.document.snapshot().title).toEqual({ en: 'Test guideline' })
  })
})
