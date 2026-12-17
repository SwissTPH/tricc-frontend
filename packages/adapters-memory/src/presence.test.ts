import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { readPresence } from '@tricc/core'
import { MemoryCollaboration, MemoryPresenceHub } from './index.js'

const ref = { id: 'p1', name: 'P1' }

async function two() {
  const hub = new MemoryPresenceHub()
  const ana = await new MemoryCollaboration({
    hub,
    participant: { id: 'ana', displayName: 'Ana', colour: '#ff0000' },
  }).connect(new Y.Doc(), ref)
  const bo = await new MemoryCollaboration({
    hub,
    participant: { id: 'bo', displayName: 'Bo' },
  }).connect(new Y.Doc(), ref)
  return { hub, ana, bo }
}

describe('MemoryCollaboration presence (live-presence §3)', () => {
  it('two sessions on one project see each other, never themselves', async () => {
    const { ana, bo } = await two()
    expect(ana.participants().map((p) => p.id)).toEqual(['bo'])
    expect(bo.participants()).toEqual([{ id: 'ana', displayName: 'Ana', colour: '#ff0000' }])
  })

  it("shows one person's presence to the other and notifies on every change", async () => {
    const { ana, bo } = await two()
    const changed = vi.fn()
    bo.onParticipantsChange(changed)
    ana.setPresence?.({ activityId: 'a1', pointer: { x: 10, y: 20 } })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(bo.participants()[0]?.presence).toEqual({ activityId: 'a1', pointer: { x: 10, y: 20 } })
  })

  it('merges a patch and clears the fields given as undefined', async () => {
    const { ana, bo } = await two()
    ana.setPresence?.({ activityId: 'a1', pointer: { x: 1, y: 2 } })
    ana.setPresence?.({ selection: { nodeIds: ['n1'], edgeIds: [] } })
    ana.setPresence?.({ pointer: undefined })
    expect(bo.participants()[0]?.presence).toEqual({
      activityId: 'a1',
      selection: { nodeIds: ['n1'], edgeIds: [] },
    })
  })

  it('keeps projects apart', async () => {
    const hub = new MemoryPresenceHub()
    const a = await new MemoryCollaboration({ hub }).connect(new Y.Doc(), ref)
    const b = await new MemoryCollaboration({ hub }).connect(new Y.Doc(), { id: 'p2', name: 'P2' })
    expect(a.participants()).toEqual([])
    expect(b.participants()).toEqual([])
  })

  it('removes a person who disconnects at once', async () => {
    const { ana, bo } = await two()
    const changed = vi.fn()
    bo.onParticipantsChange(changed)
    await ana.disconnect()
    expect(changed).toHaveBeenCalled()
    expect(bo.participants()).toEqual([])
    expect(ana.participants()).toEqual([])
  })

  it('a copy is returned: changing it does not change the other person', async () => {
    const { ana, bo } = await two()
    ana.setPresence?.({ pointer: { x: 1, y: 1 } })
    bo.participants()[0]!.presence!.pointer!.x = 99
    expect(bo.participants()[0]?.presence?.pointer).toEqual({ x: 1, y: 1 })
  })
})

describe('readPresence (untrusted presence)', () => {
  it('keeps well-formed fields and drops the rest', () => {
    expect(
      readPresence({
        activityId: 'a1',
        pointer: { x: 1, y: 'no' },
        selection: { nodeIds: ['n1', 3], edgeIds: 'e1' },
        text: { field: 'f', anchor: -4, head: 2.7 },
        extra: '<b>x</b>',
      }),
    ).toEqual({
      activityId: 'a1',
      selection: { nodeIds: ['n1'], edgeIds: [] },
      text: { field: 'f', anchor: 0, head: 2 },
    })
  })

  it('returns undefined for anything without a usable field', () => {
    for (const bad of [null, 1, 'x', [], {}, { pointer: { x: Infinity, y: 0 } }]) {
      expect(readPresence(bad)).toBeUndefined()
    }
  })
})
