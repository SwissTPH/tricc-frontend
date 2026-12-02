import { describe, expect, it } from 'vitest'
import { createProject, createTriccRuntime, type OpenProject } from '@tricc/core'
import { MemoryIdentity, memoryAdapters } from './index.js'

function runtime(identity = new MemoryIdentity({ id: 'ana', displayName: 'Ana' })) {
  const adapters = memoryAdapters({ identity })
  return { adapters, runtime: createTriccRuntime(adapters) }
}

describe('TriccRuntime over the memory adapters', () => {
  it('creates a project owned by its author and writes it through the persistence port', async () => {
    const { adapters, runtime: rt } = runtime()
    const open = await rt.create('Demo', createProject({ id: 'demo', title: 'Demo project' }))
    expect(open.document.snapshot().owner).toEqual({ id: 'ana', name: 'Ana' })
    const stored = await adapters.persistence.read(open.ref)
    expect(Object.keys(stored)).toContain('tricc.yaml')
    expect(open.baseline).toEqual(stored)
    const [summary] = await adapters.catalog.list()
    expect(summary).toMatchObject({ name: 'Demo', title: 'Demo project', owner: { id: 'ana' } })
  })

  it('keeps an owner the project already has', async () => {
    const { runtime: rt } = runtime()
    const created = { ...createProject({ id: 'p' }), owner: { id: 'bo', name: 'Bo' } }
    const open = await rt.create('P', created)
    expect(open.document.snapshot().owner).toEqual({ id: 'bo', name: 'Bo' })
  })

  it('opens what was saved, with the same content', async () => {
    const { runtime: rt } = runtime()
    const created = await rt.create('Demo', createProject({ id: 'demo', title: 'Demo project' }))
    const reopened = await rt.open(created.ref)
    expect(reopened.document.snapshot()).toEqual(created.document.snapshot())
    expect(reopened.migratedFrom).toBeUndefined()
    expect(rt.hasUnsavedChanges(reopened)).toBe(false)
  })

  it('saves only what changed, and nothing when nothing did', async () => {
    const { adapters, runtime: rt } = runtime()
    const open: OpenProject = await rt.create('Demo', createProject({ id: 'demo' }))
    expect(await rt.save(open)).toEqual({ baseline: open.baseline, changed: [] })

    open.document.transact((tx) => tx.setProjectTitle({ en: 'Renamed' }))
    expect(rt.hasUnsavedChanges(open)).toBe(true)
    const saved = await rt.save(open)
    expect(saved.changed).toEqual(['tricc.yaml'])
    expect(rt.hasUnsavedChanges(open)).toBe(false)
    expect(open.baseline).toBe(saved.baseline)

    const reread = await rt.open(open.ref)
    expect(reread.document.snapshot().title).toEqual({ en: 'Renamed' })
    expect((await adapters.catalog.list())[0]?.title).toBe('Renamed')
  })

  it('reports a project as read-only when the identity lacks the capability', async () => {
    const identity = new MemoryIdentity({ id: 'ana', displayName: 'Ana' })
    const { runtime: rt } = runtime(identity)
    const open = await rt.create('Demo', createProject({ id: 'demo' }))
    identity.setCapabilities([])
    expect(() => open.document.transact((tx) => tx.setProjectTitle({ en: 'No' }))).toThrow()
    expect(rt.hasUnsavedChanges(open)).toBe(false)
  })

  it('describes a project without code, title or labels as an empty description', () => {
    const { runtime: rt } = runtime()
    expect(rt.describe({ id: 'x', name: 'x' }, createProject({ id: 'x' }))).toEqual({})
    const described = rt.describe(
      { id: 'x', name: 'x' },
      { ...createProject({ id: 'x' }), code: 'c', labels: ['a', 'b'] },
    )
    expect(described).toEqual({ code: 'c', labels: ['a', 'b'] })
  })
})
