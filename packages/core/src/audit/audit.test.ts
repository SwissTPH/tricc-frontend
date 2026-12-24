import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { ProjectDocument } from '../document/doc.js'
import { sampleProject } from '../format/__fixtures__.js'
import {
  createProject,
  readProject,
  writeChanged,
  writeProject,
} from '../format/serialize/index.js'
import { elementKey } from '../changes/keys.js'
import type { Project } from '../model/types.js'
import {
  auditEntryHash,
  auditHeads,
  auditPath,
  checkAuditFiles,
  decodeAuditEntry,
  encodeAuditEntry,
  makeAuditEntry,
  readAuditEntries,
} from './files.js'
import { FileAuditStore, MemoryAuditStore } from './port.js'
import { AuditRecorder, type AuditRecorderState } from './recorder.js'
import type { AuditAuthor, AuditEntry } from './types.js'

const A = 'triage-danger-signs'
const URL = 'http://tricc.org/CodeSystem/tricc'
const ADA: AuditAuthor = { kind: 'person', id: 'u-ada', name: 'Ada' }
const BOB: AuditAuthor = { kind: 'person', id: 'u-bob', name: 'Bob' }

/** Two peers, connected so every update flows both ways (as document.test.ts). */
function connectedPair(project: Project): [ProjectDocument, ProjectDocument] {
  const a = ProjectDocument.fromProject(project)
  const b = ProjectDocument.fromDoc(new Y.Doc())
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc))
  a.doc.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin !== 'sync') Y.applyUpdate(b.doc, u, 'sync')
  })
  b.doc.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin !== 'sync') Y.applyUpdate(a.doc, u, 'sync')
  })
  return [a, b]
}

function recorder(
  doc: ProjectDocument,
  author: AuditAuthor,
  opts: { includeLayout?: boolean } = {},
) {
  const entries: AuditEntry[] = []
  const rec = new AuditRecorder(doc, {
    author: () => author,
    onEntry: (e) => void entries.push(e),
    ...opts,
  })
  return { rec, entries }
}

function keys(entry: AuditEntry | undefined) {
  return entry?.changes.map((c) => c.key)
}

describe('audit entries and files', () => {
  const entry = makeAuditEntry({
    id: 'a-0000000001',
    at: '2026-12-13T14:24:11.123Z',
    author: ADA,
    note: 'Weight in kg',
    parents: [],
    changes: [
      {
        key: elementKey.concept(URL, 'weight'),
        status: 'changed',
        before: { code: 'weight', display: 'Weight' },
        after: { code: 'weight', display: 'Weight (kg)' },
      },
    ],
  })

  it('is written under audit/<year>/<month>/', () => {
    expect(auditPath(entry)).toBe('audit/2026/12/20261213T142411Z-a-0000000001.audit.yaml')
  })

  it('round-trips through its file with a matching hash', () => {
    const back = decodeAuditEntry(encodeAuditEntry(entry))
    expect(back).toEqual(entry)
    expect(auditEntryHash(back!)).toBe(entry.hash)
  })

  it('reports a changed entry, an unknown parent and an unreadable file', () => {
    const tampered = { ...entry, note: 'Weight in g' }
    const orphan = makeAuditEntry({ author: BOB, parents: ['a-missing'], changes: [] })
    const files = {
      [auditPath(tampered)]: encodeAuditEntry(tampered),
      [auditPath(orphan)]: encodeAuditEntry(orphan),
      'audit/2026/12/broken.audit.yaml': 'id: [',
    }
    expect(
      checkAuditFiles(files)
        .map((i) => i.rule)
        .sort(),
    ).toEqual(['audit.hash-mismatch', 'audit.unknown-parent', 'audit.unreadable-entry'])
    expect(checkAuditFiles({ [auditPath(entry)]: encodeAuditEntry(entry) })).toEqual([])
  })

  it('finds the heads of the entry graph', () => {
    const first = makeAuditEntry({ author: ADA, parents: [], changes: [] })
    const left = makeAuditEntry({ author: ADA, parents: [first.id], changes: [] })
    const right = makeAuditEntry({ author: BOB, parents: [first.id], changes: [] })
    expect(auditHeads([first, left, right]).sort()).toEqual([left.id, right.id].sort())
  })
})

describe('project files', () => {
  it('new projects switch audit on; tricc.yaml carries the switch', () => {
    const project = createProject({ id: 'p', title: 'P' })
    expect(project.audit).toBe(true)
    const files = writeProject(project)
    expect(files['tricc.yaml']).toMatch(/^audit: true$/m)
    expect(readProject(files).project.audit).toBe(true)
    expect(ProjectDocument.fromProject(project).snapshot().audit).toBe(true)
  })

  it('a project without the switch has audit off', () => {
    expect(readProject(writeProject(sampleProject())).project.audit).toBeUndefined()
  })

  it('setAudit switches it', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    doc.transact((tx) => tx.setAudit(true))
    expect(doc.snapshot().audit).toBe(true)
  })

  it('a save never removes audit files and a read leaves them out of the project', () => {
    const project = sampleProject()
    const entry = makeAuditEntry({ author: ADA, parents: [], changes: [] })
    const previous = { ...writeProject(project), [auditPath(entry)]: encodeAuditEntry(entry) }
    expect(writeChanged(project, previous).removed).toEqual([])
    expect(readProject(previous).project).toEqual(readProject(writeProject(project)).project)
    expect(readAuditEntries(previous)).toEqual([entry])
  })
})

describe('stores', () => {
  const ref = { id: 'p', name: 'P' }

  it('memory: appends and filters by element, author and date', async () => {
    const store = new MemoryAuditStore()
    const e1 = makeAuditEntry({
      at: '2026-12-01T00:00:00Z',
      author: ADA,
      parents: [],
      changes: [{ key: elementKey.node(A, 'n-weight'), status: 'changed' }],
    })
    const e2 = makeAuditEntry({
      at: '2026-12-02T00:00:00Z',
      author: BOB,
      parents: [e1.id],
      changes: [{ key: elementKey.layout(elementKey.node(A, 'n-score')), status: 'changed' }],
    })
    await store.append(ref, e2)
    await store.append(ref, e1)
    expect((await store.list(ref)).map((e) => e.id)).toEqual([e1.id, e2.id])
    expect(await store.list(ref, { key: elementKey.node(A, 'n-score') })).toEqual([e2])
    expect(await store.list(ref, { author: 'u-ada' })).toEqual([e1])
    expect(await store.list(ref, { from: '2026-12-02T00:00:00Z' })).toEqual([e2])
  })

  it('files: writes one file per entry through the persistence port', async () => {
    const files: Record<string, string | Uint8Array> = {}
    const store = new FileAuditStore({
      id: 'mem',
      capabilities: () => ({ canWatch: false, canWriteIncrementally: true }),
      read: async () => files,
      write: async (_ref, req) => {
        for (const p of req.changed) files[p] = req.files[p]!
      },
    })
    const entry = makeAuditEntry({ author: ADA, parents: [], changes: [] })
    await store.append(ref, entry)
    expect(Object.keys(files)).toEqual([auditPath(entry)])
    expect(await store.list(ref)).toEqual([entry])
  })
})

describe('AuditRecorder', () => {
  it('writes nothing until a trigger, then one entry with the note', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const { rec, entries } = recorder(doc, ADA)
    doc.transact((tx) => tx.setActivityTitle(A, { en: 'Danger signs' }))
    doc.transact((tx) => tx.setMeta('version', '0.4.0'))
    expect(entries).toEqual([])
    expect(rec.hasPending).toBe(true)
    const entry = rec.record('Rename and bump')
    expect(entry?.note).toBe('Rename and bump')
    expect(entry?.author).toEqual(ADA)
    expect(keys(entry)).toEqual([elementKey.activity(A), elementKey.project('version')])
    expect(entries).toEqual([entry])
    expect(rec.hasPending).toBe(false)
    expect(rec.record()).toBeUndefined()
  })

  it('chains entries through parents', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const { rec } = recorder(doc, ADA)
    doc.transact((tx) => tx.setMeta('version', '1'))
    const first = rec.record()!
    doc.transact((tx) => tx.setMeta('version', '2'))
    const second = rec.record()!
    expect(first.parents).toEqual([])
    expect(second.parents).toEqual([first.id])
    expect(second.changes[0]).toMatchObject({ before: '1', after: '2' })
  })

  it('leaves layout out unless asked', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const { rec } = recorder(doc, ADA)
    doc.transact((tx) => tx.moveNode(A, 'n-weight', 999, 111))
    expect(rec.record()).toBeUndefined()

    const doc2 = ProjectDocument.fromProject(sampleProject())
    const { rec: rec2 } = recorder(doc2, ADA, { includeLayout: true })
    doc2.transact((tx) => tx.moveNode(A, 'n-weight', 999, 111))
    expect(rec2.record()?.changes[0]).toMatchObject({ layout: true })
  })

  it("logs A's changes when B edits the same activity, and keeps B's out of them", () => {
    const [a, b] = connectedPair(sampleProject())
    const ra = recorder(a, ADA)
    const rb = recorder(b, BOB)
    a.transact((tx) => tx.setActivityTitle(A, { en: 'Danger signs' }))
    expect(ra.entries).toEqual([])
    // B touches the same activity: A's pending change is written first, as A left it.
    b.transact((tx) => tx.setActivityLabels(A, ['assess']))
    expect(ra.entries).toHaveLength(1)
    expect(keys(ra.entries[0])).toEqual([elementKey.activity(A)])
    expect(ra.entries[0]!.changes[0]!.after).toMatchObject({
      title: { en: 'Danger signs' },
      labels: ['triage'],
    })
    // A's later entry does not claim B's change.
    a.transact((tx) => tx.setMeta('version', '9'))
    const later = ra.rec.record()!
    expect(keys(later)).toEqual([elementKey.project('version')])
    // B's own entry has B's change only (A's title arrived before B edited).
    const bob = rb.rec.record()!
    expect(bob.author).toEqual(BOB)
    expect(bob.changes).toHaveLength(1)
    expect(bob.changes[0]!.before).toMatchObject({
      title: { en: 'Danger signs' },
      labels: ['triage'],
    })
    expect(bob.changes[0]!.after).toMatchObject({ labels: ['assess'] })
  })

  it('does not flush when someone edits another part of the guideline', () => {
    const [a, b] = connectedPair(sampleProject())
    const ra = recorder(a, ADA)
    a.transact((tx) => tx.setActivityTitle(A, { en: 'Danger signs' }))
    b.transact((tx) => tx.setActivityTitle('hp-cough', { en: 'Cough' }))
    expect(ra.entries).toEqual([])
    expect(keys(ra.rec.record())).toEqual([elementKey.activity(A)])
  })

  it('counts undo as the author’s own change', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const { rec } = recorder(doc, ADA)
    doc.transact((tx) => tx.setMeta('version', '1'))
    rec.record()
    doc.undo.breakGesture()
    doc.undo.undo()
    expect(rec.record()?.changes[0]).toMatchObject({ before: '1', after: '0.3.0' })
  })

  it('pairs a concept code change', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const { rec } = recorder(doc, ADA)
    const concept = doc.snapshot().codeSystems[URL]!.concepts['convulsions']!
    doc.transact((tx) => {
      tx.removeConcept(URL, 'convulsions')
      tx.upsertConcept(URL, { ...concept, code: 'seizures' })
    })
    expect(rec.record()?.changes).toEqual([
      expect.objectContaining({
        key: elementKey.concept(URL, 'seizures'),
        renamedFrom: elementKey.concept(URL, 'convulsions'),
      }),
    ])
  })

  it('close writes what is pending and stops listening', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const { rec, entries } = recorder(doc, ADA)
    doc.transact((tx) => tx.setMeta('version', '1'))
    expect(rec.close()).toBeDefined()
    doc.transact((tx) => tx.setMeta('version', '2'))
    expect(rec.record()).toBeUndefined()
    expect(entries).toHaveLength(1)
  })

  it('recovers changes not written before the editor closed', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    let saved: AuditRecorderState | undefined
    new AuditRecorder(doc, { author: () => ADA, onEntry: () => {}, onState: (s) => (saved = s) })
    doc.transact((tx) => tx.setMeta('version', '0.4.0'))
    expect(saved?.dirty).toEqual(['meta'])
    // The editor closes without writing; the edit log brings the document back on reopen.
    const reopened = ProjectDocument.fromDoc(new Y.Doc())
    Y.applyUpdate(reopened.doc, doc.encodeState())
    const { rec, entries } = recorder(reopened, ADA)
    rec.follow(['a-previous'])
    rec.recover(saved!)
    expect(rec.record()?.changes).toEqual([
      expect.objectContaining({
        key: elementKey.project('version'),
        before: '0.3.0',
        after: '0.4.0',
      }),
    ])
    expect(entries[0]!.parents).toEqual(['a-previous'])
  })
})
