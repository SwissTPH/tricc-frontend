import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  ALL_CAPABILITIES,
  REVIEW_CAPABILITIES,
  ProjectDocument,
  branchCapabilities,
  canPropose,
  createProject,
  createTriccRuntime,
  cqlViewFor,
  normalizePreferences,
  parseCommentText,
  type CapabilitySet,
  type DiscussionPort,
  type TriccRuntimeConfig,
} from './index.js'
import { MemorySharing, testSharingPort } from './testing/index.js'

// tricc_platform feature/20261216-organisations-sharing.md: the library side.

testSharingPort({
  name: 'MemorySharing',
  create: async () => ({
    port: new MemorySharing('p1', {
      organisation: { id: 'o1', name: 'Org' },
      members: [
        { id: 'me', name: 'Me', role: 'owner' },
        { id: 'u2', name: 'Bea', role: 'reviewer' },
      ],
      directory: [{ id: 'u3', name: 'Dora', email: 'dora@example.org' }],
    }),
    projectId: 'p1',
    memberId: 'u2',
    directoryQuery: 'Do',
  }),
})

describe('proposal.write', () => {
  const contributor = new Set([...REVIEW_CAPABILITIES, 'proposal.write']) as CapabilitySet

  it('is granted locally and never in Viewing', () => {
    expect(ALL_CAPABILITIES.has('proposal.write')).toBe(true)
    expect(REVIEW_CAPABILITIES.has('proposal.write')).toBe(false)
  })

  it('lets a contributor propose and edit a branch, not the guideline', () => {
    expect(canPropose(contributor)).toBe(true)
    expect(canPropose(REVIEW_CAPABILITIES)).toBe(false)
    const inBranch = branchCapabilities(contributor)
    expect(inBranch.has('project.write')).toBe(true)
    expect(contributor.has('project.write')).toBe(false)
    expect(branchCapabilities(REVIEW_CAPABILITIES)).toBe(REVIEW_CAPABILITIES)
  })
})

describe('runtime injection (hosted-platform §7)', () => {
  const base = (): TriccRuntimeConfig => ({
    persistence: {
      id: 'none',
      capabilities: () => ({ canWatch: false, canWriteIncrementally: false }),
      read: async () => ({}),
      write: async () => undefined,
    },
    catalog: {
      list: async () => [],
      create: async (name) => ({ id: name, name }),
      open: async () => undefined,
      remove: async () => undefined,
      rename: async () => undefined,
      touch: async () => undefined,
      describe: async () => undefined,
    },
    identity: {
      current: () => ({ id: 'me', displayName: 'Me' }),
      capabilities: () => ALL_CAPABILITIES,
      onChange: () => () => undefined,
    },
  })

  it('uses LocalDiscussions and no sharing by default', () => {
    const runtime = createTriccRuntime(base())
    expect(runtime.discussion.id).toBe('local')
    expect(runtime.sharing).toBeUndefined()
  })

  it('takes a discussion port factory and a sharing port', () => {
    const sharing = new MemorySharing('p1')
    const runtime = createTriccRuntime({
      ...base(),
      sharing,
      discussion: (rt) => ({ ...rt.discussion, id: 'hosted', people: true }) as DiscussionPort,
    })
    expect(runtime.discussion.id).toBe('hosted')
    expect(runtime.discussion.people).toBe(true)
    expect(runtime.sharing).toBe(sharing)
  })
})

describe('ProjectDocument.fromDoc with a synced discussion document', () => {
  it('reads discussions from the given document and leaves it open on destroy', () => {
    const seeded = ProjectDocument.fromProject(createProject({ id: 'p', title: 'P' }))
    seeded.discuss(
      { by: { id: 'u', name: 'U' }, at: '2026-12-16T00:00:00Z', canModerate: false },
      (tx) => tx.start({ kind: 'project' }, 'P', 'hello'),
    )
    const discussions = new Y.Doc()
    Y.applyUpdate(discussions, Y.encodeStateAsUpdate(seeded.discussionDoc))
    const guideline = new Y.Doc()
    Y.applyUpdate(guideline, seeded.encodeState())
    const doc = ProjectDocument.fromDoc(guideline, {}, discussions)
    expect(doc.discussionDoc).toBe(discussions)
    expect(Object.keys(doc.snapshot().discussions ?? {})).toHaveLength(1)
    doc.destroy()
    expect(() => discussions.getMap('x')).not.toThrow()
  })
})

describe('pending people in tags', () => {
  it('reads `user:pending:<id>` as a mention', () => {
    expect(parseCommentText('ask @[Ext Person](user:pending:abc) please')).toEqual([
      { type: 'text', text: 'ask ' },
      { type: 'mention', name: 'Ext Person', id: 'pending:abc' },
      { type: 'text', text: ' please' },
    ])
  })
})

describe('profile preferences', () => {
  it('defaults to both views and no roles, and keeps only known roles', () => {
    const prefs = normalizePreferences({
      cqlView: 'nope' as never,
      authoringRoles: ['clinical', 'x' as never],
    })
    expect(prefs.cqlView).toBe('both')
    expect(prefs.authoringRoles).toEqual(['clinical'])
    expect(normalizePreferences({ cqlView: 'readable' }).cqlView).toBe('readable')
  })

  it('suggests the readable view to a clinician only', () => {
    expect(cqlViewFor(['clinical'])).toBe('readable')
    expect(cqlViewFor(['clinical', 'technical'])).toBe('both')
    expect(cqlViewFor([])).toBe('both')
  })
})
