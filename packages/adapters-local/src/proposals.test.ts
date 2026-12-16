import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { Proposal } from '@tricc/core'
import { BrowserProposals } from './proposals.js'

function proposal(id: string, updatedAt: string): Proposal {
  return {
    id,
    tag: id,
    title: `Proposal ${id}`,
    authors: [{ kind: 'person', id: 'u', name: 'Ada' }],
    createdAt: updatedAt,
    updatedAt,
    base: '',
    status: 'open',
  }
}

describe('BrowserProposals', () => {
  it('keeps proposals per project with their branch state, newest first', async () => {
    const store = new BrowserProposals()
    const a = { id: 'proj-a', name: 'A' }
    const b = { id: 'proj-b', name: 'B' }
    const state = new Uint8Array([1, 2, 3])
    const base = new Uint8Array([4, 5])
    await store.save(a, proposal('p-1', '2026-12-01T00:00:00Z'), { state, base })
    await store.save(a, proposal('p-2', '2026-12-02T00:00:00Z'))
    await store.save(b, proposal('p-1', '2026-12-03T00:00:00Z'))

    expect((await store.list(a)).map((p) => p.id)).toEqual(['p-2', 'p-1'])
    expect((await store.list(b)).map((p) => p.id)).toEqual(['p-1'])
    const loaded = await store.load(a, 'p-1')
    expect(loaded?.state).toEqual(state)
    expect(loaded?.base).toEqual(base)
    expect((await store.load(a, 'p-2'))?.state).toBeUndefined()

    // Metadata only: the stored documents stay.
    await store.save(a, { ...proposal('p-1', '2026-12-04T00:00:00Z'), status: 'merged' })
    const again = await store.load(a, 'p-1')
    expect(again?.proposal.status).toBe('merged')
    expect(again?.state).toEqual(state)

    await store.remove(a, 'p-1')
    expect((await store.list(a)).map((p) => p.id)).toEqual(['p-2'])
    expect(await store.load(b, 'p-1')).toBeDefined()
  })
})
