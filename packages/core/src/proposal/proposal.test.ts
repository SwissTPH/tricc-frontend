import { describe, expect, it } from 'vitest'
import { ProjectDocument } from '../document/doc.js'
import { sampleProject } from '../format/__fixtures__.js'
import { elementKey } from '../changes/keys.js'
import { AuditRecorder } from '../audit/recorder.js'
import type { AuditAuthor, AuditEntry } from '../audit/types.js'
import type { Project } from '../model/types.js'
import {
  branchSource,
  changedSince,
  forkProposal,
  openBranch,
  proposalChanges,
  withAuthor,
} from './branch.js'
import {
  applyMerge,
  markMerged,
  mergeGroups,
  planMerge,
  rebase,
  resolveInProposal,
} from './merge.js'
import { mergeAllowed } from './policy.js'
import { MemoryProposals } from './port.js'
import {
  decodeProposalFile,
  encodeProposalFile,
  ProposalFormatError,
  proposalPath,
} from './codec.js'
import { ALL_CAPABILITIES, READ_ONLY_CAPABILITIES } from '../document/doc.js'
import { branchFromSource, ProposalFiles, proposalFromFiles, readProposalFiles } from './files.js'
import { writeProject } from '../format/serialize/index.js'
import type { PersistencePort, ProjectRef, WriteRequest } from '../ports/persistence.js'
import type { ProjectFiles } from '../format/serialize/index.js'

/** Files in memory, written incrementally (like `MemoryPersistence` in adapters-memory). */
class MemoryPersistence implements PersistencePort {
  readonly id = 'memory'
  private readonly files = new Map<string, ProjectFiles>()
  capabilities() {
    return { canWatch: false, canWriteIncrementally: true }
  }
  async read(ref: ProjectRef): Promise<ProjectFiles> {
    return { ...(this.files.get(ref.id) ?? {}) }
  }
  async write(ref: ProjectRef, req: WriteRequest): Promise<void> {
    const store = this.files.get(ref.id) ?? {}
    for (const path of req.changed) store[path] = req.files[path]!
    for (const path of req.removed) delete store[path]
    this.files.set(ref.id, store)
  }
}

const A = 'triage-danger-signs'
const URL = 'http://tricc.org/CodeSystem/tricc'
const ADA: AuditAuthor = { kind: 'person', id: 'u-ada', name: 'Ada' }
const BOT: AuditAuthor = {
  kind: 'assistant',
  id: 'claude',
  name: 'Claude',
  model: 'claude-opus-5-5',
}

function setup(project: Project = sampleProject()) {
  const main = ProjectDocument.fromProject(project)
  const branch = forkProposal(main, { tag: 'weight-kg', title: 'Weight in kg', author: ADA })
  return { main, branch }
}

describe('branch', () => {
  it('edits the branch and leaves the guideline unchanged', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => tx.setActivityTitle(A, { en: 'Danger signs' }))
    expect(main.snapshot().activities[A]!.title).toEqual(sampleProject().activities[A]!.title)
    expect(branch.document.snapshot().activities[A]!.title).toEqual({ en: 'Danger signs' })
    expect(branchSource(branch).changes.map((c) => c.key)).toEqual([elementKey.activity(A)])
  })

  it('collects authors once', () => {
    const { branch } = setup()
    const p = withAuthor(withAuthor(withAuthor(branch.proposal, BOT), ADA), BOT)
    expect(p.authors).toEqual([ADA, BOT])
    expect(p.status).toBe('open')
    expect(proposalPath(p)).toBe('proposals/weight-kg.proposal.json')
  })

  it('knows when the guideline changed since the fork', () => {
    const { main, branch } = setup()
    expect(changedSince(main, branch.proposal)).toBe(false)
    main.transact((tx) => tx.setMeta('version', '9'))
    expect(changedSince(main, branch.proposal)).toBe(true)
  })

  it('reopens from stored state', async () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => tx.setMeta('version', '2'))
    const store = new MemoryProposals()
    const ref = { id: 'p', name: 'P' }
    await store.save(ref, branch.proposal, {
      state: branch.document.encodeState(),
      base: main.encodeState(),
    })
    const stored = await store.load(ref, branch.proposal.id)
    const back = openBranch(stored!.proposal, stored!.state!, stored!.base!)
    expect(back.document.snapshot().version).toBe('2')
    expect(back.base.version).toBe('0.3.0')
    expect((await store.list(ref)).map((p) => p.id)).toEqual([branch.proposal.id])
    await store.remove(ref, branch.proposal.id)
    expect(await store.list(ref)).toEqual([])
  })
})

describe('three-way merge', () => {
  it('takes what the guideline did not change, as one undo step', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => {
      tx.setActivityTitle(A, { en: 'Danger signs' })
      tx.addNode(A, { id: 'n-muac', type: 'decimal', name: 'muac', ui: { x: 10, y: 20 } })
      tx.addEdge(A, { id: 'e-muac', source: 'n-weight', target: 'n-muac' })
      tx.upsertConcept(URL, { system: URL, code: 'muac', display: 'MUAC' } as never)
      tx.setMeta('version', '0.4.0')
    })
    const result = applyMerge(main, branchSource(branch), {})
    expect(result.ok).toBe(true)
    const after = main.snapshot()
    expect(after.activities[A]!.title).toEqual({ en: 'Danger signs' })
    expect(after.activities[A]!.nodes['n-muac']).toMatchObject({
      name: 'muac',
      ui: { x: 10, y: 20 },
    })
    expect(after.activities[A]!.edges['e-muac']).toBeDefined()
    expect(after.codeSystems[URL]!.concepts['muac']).toMatchObject({ display: 'MUAC' })
    expect(after.version).toBe('0.4.0')
    expect(proposalChanges(branch.document.snapshot(), after)).toEqual([])

    main.undo.undo()
    expect(proposalChanges(sampleProject(), main.snapshot())).toEqual([])
  })

  it('reports a conflict when both changed the same element, and merges the chosen side', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => tx.setMeta('version', 'branch'))
    main.transact((tx) => tx.setMeta('version', 'main'))
    const source = branchSource(branch)
    const plan = planMerge(main, source)
    expect(plan.open.map((i) => i.key)).toEqual([elementKey.project('version')])
    expect(plan.blocked).toMatch(/1 conflict/)
    expect(applyMerge(main, source, {}).ok).toBe(false)
    expect(main.snapshot().version).toBe('main')

    expect(applyMerge(main, source, { [elementKey.project('version')]: 'proposal' }).ok).toBe(true)
    expect(main.snapshot().version).toBe('branch')
  })

  describe('resolving a conflict in the proposal (feature/20261226-merge-conflicts.md)', () => {
    const conflict = () => {
      const { main, branch } = setup()
      const node = branch.document.snapshot().activities[A]!.nodes['n-weight']!
      branch.document.transact((tx) => tx.updateNode(A, { ...node, label: { en: 'Weight (kg)' } }))
      main.transact((tx) => tx.updateNode(A, { ...node, label: { en: 'Body weight' } }))
      const key = elementKey.node(A, 'n-weight')
      expect(planMerge(main, branchSource(branch)).items.find((i) => i.key === key)!.state).toBe(
        'conflict',
      )
      return { main, branch, key, node }
    }

    it("an edit to the guideline's value removes the conflict from the plan", () => {
      const { main, branch, key, node } = conflict()
      const value = { ...node, label: { en: 'Body weight' } }
      delete (value as { ui?: unknown }).ui
      const next = resolveInProposal(main, branch, key, value)
      const plan = planMerge(main, branchSource(next))
      // Rebased on the guideline and equal to it: the proposal no longer changes the element.
      expect(plan.items.find((i) => i.key === key)).toBeUndefined()
      expect(plan.open).toEqual([])
      expect(next.document.snapshot().activities[A]!.nodes['n-weight']!.label).toEqual({
        en: 'Body weight',
      })
      expect(main.snapshot().activities[A]!.nodes['n-weight']!.label).toEqual({
        en: 'Body weight',
      })
    })

    it('an edit to another value turns it into a plain change, merged as written', () => {
      const { main, branch, key, node } = conflict()
      const { ui: _ui, ...value } = { ...node, label: { en: 'Body weight (kg)' } }
      const next = resolveInProposal(main, branch, key, value)
      const plan = planMerge(main, branchSource(next))
      expect(plan.items.find((i) => i.key === key)!.state).toBe('take')
      expect(plan.blocked).toBeUndefined()
      // The guideline is untouched until the merge, which writes the edited value.
      expect(main.snapshot().activities[A]!.nodes['n-weight']!.label).toEqual({
        en: 'Body weight',
      })
      expect(applyMerge(main, branchSource(next), {}).ok).toBe(true)
      expect(main.snapshot().activities[A]!.nodes['n-weight']!.label).toEqual({
        en: 'Body weight (kg)',
      })
      // The node kept its place on the canvas.
      expect(main.snapshot().activities[A]!.nodes['n-weight']!.ui).toEqual(node.ui)
    })

    it('is one undo step of the proposal', () => {
      const { main, branch, key, node } = conflict()
      const { ui: _ui, ...value } = { ...node, label: { en: 'Body weight (kg)' } }
      resolveInProposal(main, branch, key, value)
      branch.document.undo.undo()
      expect(branch.document.snapshot().activities[A]!.nodes['n-weight']!.label).toEqual({
        en: 'Weight (kg)',
      })
    })
  })

  it('sees a change the guideline already has as the same', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => tx.setMeta('version', '1'))
    main.transact((tx) => tx.setMeta('version', '1'))
    expect(planMerge(main, branchSource(branch)).items[0]!.state).toBe('same')
  })

  it('never makes a conflict of layout: the guideline keeps its own', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => tx.moveNode(A, 'n-weight', 1, 1))
    main.transact((tx) => tx.moveNode(A, 'n-weight', 500, 500))
    const plan = planMerge(main, branchSource(branch))
    expect(plan.items.map((i) => i.state)).toEqual(['kept'])
    expect(plan.blocked).toBeUndefined()
    applyMerge(main, branchSource(branch), {})
    expect(main.snapshot().activities[A]!.nodes['n-weight']!.ui).toMatchObject({ x: 500, y: 500 })
  })

  it('a step on a node removed in the guideline is a conflict, and main is untouched', () => {
    const { main, branch } = setup()
    const node = branch.document.snapshot().activities[A]!.nodes['n-weight']!
    branch.document.transact((tx) => tx.updateNode(A, { ...node, name: 'weight_kg' }))
    main.transact((tx) => tx.removeNode(A, 'n-weight'))
    const before = main.snapshot()
    const result = applyMerge(main, branchSource(branch), {})
    expect(result.ok).toBe(false)
    expect(result.plan.open.map((i) => i.key)).toEqual([elementKey.node(A, 'n-weight')])
    expect(main.snapshot()).toBe(before)
  })

  it('merges a removed node and a removed activity', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => {
      tx.removeNode(A, 'n-score')
      tx.removeActivity('hp-cough')
    })
    expect(applyMerge(main, branchSource(branch), {}).ok).toBe(true)
    expect(main.snapshot().activities[A]!.nodes['n-score']).toBeUndefined()
    expect(main.snapshot().activities['hp-cough']).toBeUndefined()
  })

  it('merges a new activity whole', () => {
    const { main, branch } = setup()
    const page = structuredClone(sampleProject().activities['hp-cough']!)
    page.id = 'hp-fever'
    branch.document.transact((tx) => tx.addActivity(page))
    expect(applyMerge(main, branchSource(branch), {}).ok).toBe(true)
    expect(main.snapshot().activities['hp-fever']).toBeDefined()
  })

  it('merges a library entry next to an entry the guideline changed', () => {
    const project = sampleProject()
    project.libraries['Shared'] =
      `library Shared version '1.0.0'\n\ndefine "A": 1\n\ndefine "B": 2\n`
    const { main, branch } = setup(project)
    branch.document.transact((tx) => tx.setLibraryEntry('Shared', 'B', 'define "B": 20'))
    main.transact((tx) => tx.setLibraryEntry('Shared', 'A', 'define "A": 10'))
    expect(applyMerge(main, branchSource(branch), {}).ok).toBe(true)
    expect(main.snapshot().libraries['Shared']).toContain('define "A": 10')
    expect(main.snapshot().libraries['Shared']).toContain('define "B": 20')
  })

  it('merges a concept code change', () => {
    const { main, branch } = setup()
    const concept = branch.document.snapshot().codeSystems[URL]!.concepts['convulsions']!
    branch.document.transact((tx) => {
      tx.removeConcept(URL, 'convulsions')
      tx.upsertConcept(URL, { ...concept, code: 'seizures' })
    })
    expect(applyMerge(main, branchSource(branch), {}).ok).toBe(true)
    const concepts = main.snapshot().codeSystems[URL]!.concepts
    expect(concepts['convulsions']).toBeUndefined()
    expect(concepts['seizures']).toBeDefined()
  })

  it('refuses a change no mutation can write, and says why', () => {
    const { main } = setup()
    const plan = planMerge(main, {
      changes: [
        { key: elementKey.project('id'), status: 'changed', before: 'smart-imci', after: 'other' },
      ],
      blobs: {},
    })
    expect(plan.items[0]!.state).toBe('unsupported')
    expect(plan.blocked).toMatch(/cannot be changed/)
  })

  it('lists the problems the merge adds', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) =>
      tx.addNode(A, { id: 'n-orphan', type: 'integer', ui: { x: 0, y: 0 } }),
    )
    const plan = planMerge(main, branchSource(branch))
    expect(plan.addedIssues.length).toBeGreaterThan(0)
    expect(
      plan.addedIssues.every((i) => i.location.nodeId === 'n-orphan' || !i.location.nodeId),
    ).toBe(true)
  })

  it('writes one audit entry naming the proposal and its authors', () => {
    const { main, branch } = setup()
    const entries: AuditEntry[] = []
    const recorder = new AuditRecorder(main, {
      author: () => ADA,
      onEntry: (e) => void entries.push(e),
    })
    main.transact((tx) => tx.setMeta('code', 'mine'))
    branch.document.transact((tx) => tx.setMeta('version', '0.4.0'))
    const proposal = withAuthor(branch.proposal, BOT)
    const result = applyMerge(
      main,
      branchSource(branch),
      {},
      {
        proposal,
        note: 'Approved in the review',
        recorder,
      },
    )
    expect(entries).toHaveLength(2)
    expect(entries[0]!.changes.map((c) => c.key)).toEqual([elementKey.project('code')])
    expect(entries[1]).toMatchObject({
      note: 'Approved in the review',
      author: ADA,
      proposal: { id: proposal.id, title: 'Weight in kg', authors: [ADA, BOT] },
    })
    expect(entries[1]!.changes.map((c) => c.key)).toEqual([elementKey.project('version')])
    const merged = markMerged(proposal, ADA, result.entry)
    expect(merged).toMatchObject({
      status: 'merged',
      merged: { by: ADA, auditEntry: entries[1]!.id },
    })
  })
})

describe('rebase and comparing proposals', () => {
  it('moves a proposal onto the guideline as it is now', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => tx.setMeta('version', '0.4.0'))
    main.transact((tx) => tx.setMeta('code', 'new-code'))
    const moved = rebase(main, branch, branchSource(branch))
    const now = moved.document.snapshot()
    expect(now.code).toBe('new-code')
    expect(now.version).toBe('0.4.0')
    expect(changedSince(main, moved.proposal)).toBe(false)
    expect(branchSource(moved).changes.map((c) => c.key)).toEqual([elementKey.project('version')])
  })

  it('compares two proposals rebased on the same guideline', () => {
    const { main, branch } = setup()
    const other = forkProposal(main, { tag: 'other', title: 'Other', author: BOT })
    branch.document.transact((tx) => tx.setMeta('version', '1'))
    other.document.transact((tx) => tx.setMeta('version', '2'))
    const a = rebase(main, branch, branchSource(branch)).document.snapshot()
    const b = rebase(main, other, branchSource(other)).document.snapshot()
    expect(proposalChanges(a, b)).toEqual([
      expect.objectContaining({ key: elementKey.project('version'), before: '1', after: '2' }),
    ])
  })
})

describe('proposal files', () => {
  it('round-trips with a picture and merges from the file alone', () => {
    const { main, branch } = setup()
    const data = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
    branch.document.transact((tx) => {
      tx.addImage({ id: 'logo', contentType: 'image/png', data })
      tx.setMeta('version', '0.5.0')
    })
    const text = encodeProposalFile(branch.proposal, branchSource(branch))
    const { proposal, source } = decodeProposalFile(text)
    expect(proposal).toEqual(branch.proposal)
    expect(source.blobs.images?.['logo']?.data).toEqual(data)
    expect(applyMerge(main, source, {}).ok).toBe(true)
    expect(main.snapshot().images?.['logo']?.data).toEqual(data)
    expect(main.snapshot().version).toBe('0.5.0')
  })

  it('refuses an unknown element, a missing field and a foreign file', () => {
    const { branch } = setup()
    const good = JSON.parse(encodeProposalFile(branch.proposal, branchSource(branch)))
    const bad = (f: unknown) => () => decodeProposalFile(JSON.stringify(f))
    expect(bad({ ...good, changes: [{ key: 'evil:x', status: 'added', after: 1 }] })).toThrow(
      /Unknown element evil:x/,
    )
    const { title: _t, ...noTitle } = good.proposal
    expect(bad({ ...good, proposal: noTitle })).toThrow(ProposalFormatError)
    expect(bad({ hello: 1 })).toThrow(/not a TRICC proposal/)
    expect(() => decodeProposalFile('{')).toThrow(/not JSON/)
    expect(bad({ ...good, version: 2 })).toThrow(/version 2/)
  })
})

describe('branch from a proposal file', () => {
  it('rebuilds the branch on the guideline as it is now, with the same changes', () => {
    const { main, branch } = setup()
    const concept = branch.document.snapshot().codeSystems[URL]!.concepts['convulsions']!
    const data = new Uint8Array([137, 80, 78, 71, 9])
    branch.document.transact((tx) => {
      tx.setActivityTitle(A, { en: 'Danger signs' })
      tx.removeConcept(URL, 'convulsions')
      tx.upsertConcept(URL, { ...concept, code: 'seizures' })
      tx.addImage({ id: 'logo', contentType: 'image/png', data })
    })
    main.transact((tx) => tx.setMeta('version', '9'))
    const { proposal, source } = decodeProposalFile(
      encodeProposalFile(branch.proposal, branchSource(branch)),
    )
    const rebuilt = branchFromSource(main, proposal, source)
    const keys = (s: ReturnType<typeof branchSource>) => s.changes.map((c) => c.key).sort()
    expect(keys(branchSource(rebuilt))).toEqual(keys(branchSource(branch)))
    // The guideline's own later change is in both base and branch: not a change of the proposal.
    expect(rebuilt.document.snapshot().version).toBe('9')
    expect(rebuilt.base.version).toBe('9')
    expect(rebuilt.document.undo.canUndo).toBe(false)
    expect(applyMerge(main, branchSource(rebuilt), {}).ok).toBe(true)
    expect(main.snapshot().codeSystems[URL]!.concepts['seizures']).toBeDefined()
    expect(main.snapshot().images?.['logo']?.data).toEqual(data)
  })

  it('shows a later guideline change of the same element as a conflict', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => tx.setActivityTitle(A, { en: 'Proposal' }))
    const { proposal, source } = decodeProposalFile(
      encodeProposalFile(branch.proposal, branchSource(branch)),
    )
    main.transact((tx) => tx.setActivityTitle(A, { en: 'Guideline' }))
    const rebuilt = branchFromSource(main, proposal, source)
    const plan = planMerge(main, branchSource(rebuilt))
    expect(plan.open.map((i) => i.key)).toEqual([elementKey.activity(A)])
  })

  it('writes, reads and removes proposal files with the project', async () => {
    const { branch } = setup()
    branch.document.transact((tx) => tx.setMeta('version', '0.5.0'))
    const persistence = new MemoryPersistence()
    const ref = { id: 'p', name: 'P' }
    const files = new ProposalFiles(persistence)
    await files.write(ref, branch.proposal, branchSource(branch))
    await persistence.write(ref, {
      files: { 'proposals/broken.proposal.json': '{' },
      changed: ['proposals/broken.proposal.json'],
      removed: [],
    })
    const read = await files.read(ref)
    expect(read.proposals.map((p) => p.proposal.id)).toEqual([branch.proposal.id])
    expect(read.unreadable.map((u) => u.path)).toEqual(['proposals/broken.proposal.json'])
    await files.remove(ref, branch.proposal)
    expect(readProposalFiles(await persistence.read(ref)).proposals).toEqual([])
  })
})

describe('partial merge', () => {
  it('merges the picked items and leaves the rest in the proposal', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => {
      tx.setActivityTitle(A, { en: 'Danger signs' })
      tx.setMeta('version', '0.9.0')
    })
    const source = branchSource(branch)
    const result = applyMerge(main, source, {}, { only: [elementKey.project('version')] })
    expect(result.ok).toBe(true)
    expect(main.snapshot().version).toBe('0.9.0')
    expect(main.snapshot().activities[A]!.title).toEqual(sampleProject().activities[A]!.title)
    // The rest is still to merge; the merged item is now the same as the guideline.
    const after = planMerge(main, source)
    const state = (key: string) => after.items.find((i) => i.key === key)?.state
    expect(state(elementKey.project('version'))).toBe('same')
    expect(state(elementKey.activity(A))).toBe('take')
  })

  it('a conflict outside the picked items does not block, and nothing picked does', () => {
    const { main, branch } = setup()
    branch.document.transact((tx) => {
      tx.setActivityTitle(A, { en: 'Proposal' })
      tx.setMeta('version', '0.9.0')
    })
    main.transact((tx) => tx.setActivityTitle(A, { en: 'Guideline' }))
    const source = branchSource(branch)
    expect(planMerge(main, source).blocked).toMatch(/1 conflict/)
    const plan = planMerge(main, source, {}, { only: [elementKey.project('version')] })
    expect(plan.blocked).toBeUndefined()
    expect(plan.items.find((i) => i.key === elementKey.activity(A))?.included).toBe(false)
    expect(planMerge(main, source, {}, { only: [] }).blocked).toMatch(/Pick at least one/)
  })

  it('takes a new node with the link to it, and a new activity with what it holds', () => {
    const { main, branch } = setup()
    const snap = branch.document.snapshot().activities[A]!
    const from = snap.nodeOrder[0]!
    const node = { ...structuredClone(snap.nodes['n-weight']!), id: 'n-height', name: 'height' }
    const page = structuredClone(sampleProject().activities['hp-cough']!)
    page.id = 'hp-fever'
    branch.document.transact((tx) => {
      tx.addNode(A, node)
      tx.addEdge(A, { id: 'e-height', source: from, target: 'n-height' })
      tx.addActivity(page)
    })
    const source = branchSource(branch)
    const groups = mergeGroups(source.changes)
    const withEdge = groups.find((g) => g.includes(elementKey.edge(A, 'e-height')))
    expect(withEdge).toContain(elementKey.node(A, 'n-height'))
    const withPage = groups.find((g) => g.includes(elementKey.activity('hp-fever')))
    expect(withPage!.length).toBeGreaterThan(1)

    expect(applyMerge(main, source, {}, { only: [elementKey.edge(A, 'e-height')] }).ok).toBe(true)
    expect(main.snapshot().activities[A]!.nodes['n-height']).toBeDefined()
    expect(main.snapshot().activities[A]!.edges['e-height']).toBeDefined()
    expect(main.snapshot().activities['hp-fever']).toBeUndefined()
  })
})

describe('proposal from files (a git branch)', () => {
  it('turns two file sets into a proposal that merges', () => {
    const { main } = setup()
    const baseFiles = writeProject(main.snapshot())
    const changed = ProjectDocument.fromProject(main.snapshot())
    changed.transact((tx) => tx.setActivityTitle(A, { en: 'From the branch' }))
    const { proposal, source } = proposalFromFiles(baseFiles, writeProject(changed.snapshot()), {
      tag: 'branch-fix',
      title: 'Branch fix',
      authors: [ADA],
    })
    expect(proposal.status).toBe('open')
    expect(source.changes.map((c) => c.key)).toEqual([elementKey.activity(A)])
    // The file round-trips, and the merge takes the branch's value.
    const back = decodeProposalFile(encodeProposalFile(proposal, source))
    expect(applyMerge(main, back.source, {}).ok).toBe(true)
    expect(main.snapshot().activities[A]!.title).toEqual({ en: 'From the branch' })
  })
})

describe('mergeAllowed', () => {
  it('needs an open proposal and permission to edit', () => {
    const { branch } = setup()
    expect(mergeAllowed(branch.proposal, { capabilities: ALL_CAPABILITIES })).toEqual({ ok: true })
    expect(mergeAllowed(branch.proposal, { capabilities: READ_ONLY_CAPABILITIES }).ok).toBe(false)
    expect(mergeAllowed({ status: 'merged' }, { capabilities: ALL_CAPABILITIES })).toEqual({
      ok: false,
      reason: 'The proposal is merged.',
    })
  })
})
