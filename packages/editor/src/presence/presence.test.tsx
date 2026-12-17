import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrictMode, useEffect } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { CollaborationSession } from '@tricc/core'
import { MemoryCollaboration, MemoryPresenceHub } from '@tricc/adapters-memory'
import {
  PRESENCE_THROTTLE_MS,
  PresenceProvider,
  throttledWriter,
  usePeers,
  usePresenceWriter,
} from './PresenceProvider.js'

/** Two people on one project through the in-memory adapter: Ana (red) and Bo (no colour). */
async function twoSessions() {
  const hub = new MemoryPresenceHub()
  const ref = { id: 'p1', name: 'P1' }
  // The memory adapter keeps no document: it is never read.
  const doc = undefined as unknown as Parameters<MemoryCollaboration['connect']>[0]
  const ana = await new MemoryCollaboration({
    hub,
    participant: { id: 'ana', displayName: 'Ana', colour: '#ff0000' },
  }).connect(doc, ref)
  const bo = await new MemoryCollaboration({
    hub,
    participant: { id: 'bo', displayName: 'Bo' },
  }).connect(doc, ref)
  return { ana, bo }
}

function Peers() {
  const peers = usePeers()
  return (
    <ul>
      {peers.map((p) => (
        <li key={p.id} data-testid={`peer-${p.id}`} data-colour={p.colour}>
          {p.displayName} {p.presence?.activityId ?? '-'}
        </li>
      ))}
    </ul>
  )
}

type Write = ReturnType<typeof usePresenceWriter>
let write: Write = () => undefined
const keep = (w: Write) => {
  write = w
}
function Writer({ onWriter }: { onWriter: (w: Write) => void }) {
  const w = usePresenceWriter()
  useEffect(() => onWriter(w), [w, onWriter])
  return null
}

afterEach(cleanup)

describe('throttledWriter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('sends the first patch at once and merges the rest into one trailing call', () => {
    const sent: unknown[] = []
    const t = throttledWriter(
      (p) => sent.push(p),
      50,
      () => Date.now(),
    )
    t.write({ pointer: { x: 1, y: 1 } })
    t.write({ pointer: { x: 2, y: 2 } })
    t.write({ activityId: 'a1' })
    t.write({ pointer: { x: 3, y: 3 } })
    expect(sent).toEqual([{ pointer: { x: 1, y: 1 } }])
    vi.advanceTimersByTime(50)
    expect(sent).toEqual([
      { pointer: { x: 1, y: 1 } },
      { pointer: { x: 3, y: 3 }, activityId: 'a1' },
    ])
  })

  it('keeps at most one message per window while the pointer moves', () => {
    const sent: unknown[] = []
    const t = throttledWriter(
      (p) => sent.push(p),
      50,
      () => Date.now(),
    )
    for (let i = 0; i < 100; i++) {
      t.write({ pointer: { x: i, y: i } })
      vi.advanceTimersByTime(5)
    }
    vi.advanceTimersByTime(50)
    // 500 ms of movement: about 10 messages, and the last position arrives.
    expect(sent.length).toBeLessThanOrEqual(11)
    expect(sent.at(-1)).toEqual({ pointer: { x: 99, y: 99 } })
  })

  it('keeps a clear (undefined) in the merged patch', () => {
    const sent: Record<string, unknown>[] = []
    const t = throttledWriter(
      (p) => sent.push(p),
      50,
      () => Date.now(),
    )
    t.write({ activityId: 'a' })
    t.write({ pointer: { x: 1, y: 1 } })
    t.write({ pointer: undefined })
    vi.advanceTimersByTime(50)
    expect('pointer' in sent[1]!).toBe(true)
    expect(sent[1]!.pointer).toBeUndefined()
  })
})

describe('PresenceProvider', () => {
  it('shows nobody and writes nothing without a provider', () => {
    render(
      <>
        <Peers />
        <Writer onWriter={keep} />
      </>,
    )
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(() => write({ activityId: 'a' })).not.toThrow()
  })

  it('lists the other people, with a colour, and follows their changes', async () => {
    const { ana, bo } = await twoSessions()
    render(
      <PresenceProvider session={bo}>
        <Peers />
      </PresenceProvider>,
    )
    expect(screen.getByTestId('peer-ana')).toHaveTextContent('Ana -')
    expect(screen.getByTestId('peer-ana')).toHaveAttribute('data-colour', '#ff0000')
    act(() => ana.setPresence?.({ activityId: 'a1' }))
    expect(screen.getByTestId('peer-ana')).toHaveTextContent('Ana a1')
    await act(() => ana.disconnect())
    expect(screen.queryByTestId('peer-ana')).toBeNull()
  })

  it('keeps following changes under StrictMode (effects run twice)', async () => {
    const { ana, bo } = await twoSessions()
    render(
      <StrictMode>
        <PresenceProvider session={bo}>
          <Peers />
        </PresenceProvider>
      </StrictMode>,
    )
    act(() => ana.setPresence?.({ activityId: 'a1' }))
    expect(screen.getByTestId('peer-ana')).toHaveTextContent('Ana a1')
    act(() => ana.setPresence?.({ activityId: 'a2' }))
    expect(screen.getByTestId('peer-ana')).toHaveTextContent('Ana a2')
  })

  it('writes through the session, throttled, to the other person', async () => {
    vi.useFakeTimers()
    try {
      const { ana, bo } = await twoSessions()
      render(
        <PresenceProvider session={ana}>
          <Writer onWriter={keep} />
        </PresenceProvider>,
      )
      act(() => {
        write({ activityId: 'a1', pointer: { x: 1, y: 1 } })
        write({ pointer: { x: 5, y: 5 } })
      })
      expect(bo.participants()[0]?.presence?.pointer).toEqual({ x: 1, y: 1 })
      act(() => {
        vi.advanceTimersByTime(PRESENCE_THROTTLE_MS)
      })
      expect(bo.participants()[0]?.presence).toEqual({ activityId: 'a1', pointer: { x: 5, y: 5 } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores a participant whose presence has the wrong shape', () => {
    const session: CollaborationSession = {
      connected: true,
      participants: () =>
        [
          { id: 'x', displayName: 'X', presence: { pointer: 'here', activityId: 'a1' } },
          { id: 7, displayName: 'bad' },
        ] as never,
      onParticipantsChange: () => () => undefined,
      whenSynced: async () => undefined,
      disconnect: async () => undefined,
    }
    render(
      <PresenceProvider session={session}>
        <Peers />
      </PresenceProvider>,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByTestId('peer-x')).toHaveTextContent('X a1')
  })
})
