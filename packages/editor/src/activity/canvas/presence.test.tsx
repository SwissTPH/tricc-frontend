import { beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { createProject, createTriccRuntime, type Project } from '@tricc/core'
import { MemoryCollaboration, MemoryPresenceHub, memoryAdapters } from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../../runtime/context.js'
import { PresenceProvider, type Peer } from '../../presence/PresenceProvider.js'
import { ActivityEditor } from '../ActivityEditor.js'
import { RemoteSelectionContext, remoteSelections, selectorsLabel } from './RemoteCursors.js'
import { TriccEdgeView, type TriccFlowEdge } from './BranchEdge.js'
import { Position, ReactFlowProvider, type EdgeProps } from '@xyflow/react'

/** Live presence on the canvas (feature/20261217-live-presence.md §3). */

function seed(): Project {
  const project = createProject({ id: 'p', title: 'P' })
  for (const id of ['a1', 'a2']) {
    project.activities[id] = {
      id,
      nodeOrder: ['s', 'q'],
      edgeOrder: ['e1'],
      nodes: {
        s: { id: 's', type: 'activity_start', ui: { x: 0, y: 0 } },
        q: { id: 'q', type: 'note', label: { en: 'Hello' }, ui: { x: 0, y: 100 } },
      },
      edges: { e1: { id: 'e1', source: 's', target: 'q' } },
    }
  }
  return project
}

async function setup() {
  const hub = new MemoryPresenceHub()
  const runtime = createTriccRuntime(memoryAdapters())
  const open = await runtime.create('P', seed())
  // The memory adapter keeps no document: it is never read.
  const doc = undefined as unknown as Parameters<MemoryCollaboration['connect']>[0]
  const ana = await new MemoryCollaboration({
    hub,
    participant: { id: 'ana', displayName: 'Ana', colour: '#ff0000' },
  }).connect(doc, open.ref)
  const bo = await new MemoryCollaboration({
    hub,
    participant: { id: 'bo', displayName: 'Bo', colour: '#0000ff' },
  }).connect(doc, open.ref)
  const view = render(
    <TriccRuntimeProvider runtime={runtime}>
      <OpenProjectProvider project={open}>
        <PresenceProvider session={bo}>
          <ActivityEditor activityId="a1" />
        </PresenceProvider>
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
  await screen.findByTestId('node-q')
  return { ana, bo, view }
}

beforeEach(cleanup)

describe('remote pointers', () => {
  it('shows the pointer of someone on the same activity, in flow coordinates', async () => {
    const { ana } = await setup()
    act(() => ana.setPresence?.({ activityId: 'a1', pointer: { x: 120, y: 40 } }))
    const cursor = await screen.findByTestId('remote-cursor-ana')
    expect(cursor).toHaveTextContent('Ana')
    expect(cursor.style.transform).toBe('translate(120px, 40px)')
    expect(cursor.style.color).toBe('rgb(255, 0, 0)')
  })

  it('shows nothing for someone on another activity, or off the canvas', async () => {
    const { ana } = await setup()
    act(() => ana.setPresence?.({ activityId: 'a2', pointer: { x: 1, y: 1 } }))
    expect(screen.queryByTestId('remote-cursor-ana')).toBeNull()
    act(() => ana.setPresence?.({ activityId: 'a1', pointer: undefined }))
    expect(screen.queryByTestId('remote-cursor-ana')).toBeNull()
  })

  it('tells the others which activity this person has open, and clears it on leaving', async () => {
    const { ana, view } = await setup()
    await waitFor(() => expect(ana.participants()[0]?.presence?.activityId).toBe('a1'))
    view.unmount()
    await waitFor(() => expect(ana.participants()[0]?.presence).toEqual({}))
  })
})

describe('remote selections', () => {
  it("outlines a node and a link someone else has selected, in that person's colour", async () => {
    const { ana } = await setup()
    act(() =>
      ana.setPresence?.({
        activityId: 'a1',
        selection: { nodeIds: ['q', 'unknown'], edgeIds: ['e1'] },
      }),
    )
    const outline = await screen.findByTestId('remote-selection-q')
    expect(outline).toHaveTextContent('Ana')
    expect(outline.style.borderColor).toBe('rgb(255, 0, 0)')
    // Not React Flow's own selection.
    expect(screen.getByTestId('node-q').closest('.react-flow__node')).not.toHaveClass('selected')
  })

  it('draws a link someone else has selected in their colour', async () => {
    const peer: Peer = {
      id: 'ana',
      displayName: 'Ana',
      colour: '#ff0000',
      presence: { activityId: 'a1', selection: { nodeIds: [], edgeIds: ['e1'] } },
    }
    // jsdom lays out no edges inside React Flow: the edge renderer is drawn on its own.
    const runtime = createTriccRuntime(memoryAdapters())
    const open = await runtime.create('P', seed())
    render(
      <TriccRuntimeProvider runtime={runtime}>
        <OpenProjectProvider project={open}>
          <ReactFlowProvider>
            <RemoteSelectionContext.Provider value={remoteSelections([peer], 'a1')}>
              <svg>
                <TriccEdgeView
                  {...({
                    id: 'e1',
                    source: 's',
                    target: 'q',
                    sourceX: 0,
                    sourceY: 0,
                    targetX: 0,
                    targetY: 100,
                    sourcePosition: Position.Bottom,
                    targetPosition: Position.Top,
                    data: { kind: 'unconditional' },
                  } as unknown as EdgeProps<TriccFlowEdge>)}
                />
              </svg>
            </RemoteSelectionContext.Provider>
          </ReactFlowProvider>
        </OpenProjectProvider>
      </TriccRuntimeProvider>,
    )
    const line = screen.getByTestId('remote-selection-e1')
    expect(line).toHaveAttribute('data-peer', 'ana')
    expect(line.style.stroke).toBe('#ff0000')
  })

  it('shows nothing for a selection on another activity', async () => {
    const { ana } = await setup()
    act(() => ana.setPresence?.({ activityId: 'a2', selection: { nodeIds: ['q'], edgeIds: [] } }))
    expect(screen.queryByTestId('remote-selection-q')).toBeNull()
  })

  it('names the first person and how many more', () => {
    const peer = (id: string): Peer => ({
      id,
      displayName: id.toUpperCase(),
      colour: '#000',
      presence: { activityId: 'a1', selection: { nodeIds: ['n'], edgeIds: [] } },
    })
    const map = remoteSelections([peer('a'), peer('b'), peer('c')], 'a1')
    expect(selectorsLabel(map.nodes.get('n') ?? [])).toBe('A +2')
    expect(remoteSelections([peer('a')], 'other').nodes.size).toBe(0)
  })
})
