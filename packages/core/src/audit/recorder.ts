import * as Y from 'yjs'
import type { ProjectDocument } from '../document/doc.js'
import { LOCAL_ORIGIN, collectChanges, noChanges, type DocChanges } from '../document/codec.js'
import { elementsOf, type ElementValue } from '../changes/elements.js'
import { elementChanges, withoutLayout } from '../changes/element-changes.js'
import { entryOf, type ElementKey } from '../changes/keys.js'
import { makeAuditEntry } from './files.js'
import type { AuditAuthor, AuditEntry } from './types.js'

export interface AuditRecorderOptions {
  /** Who the entries are for; read at every flush, so a name change is picked up. */
  author: () => AuditAuthor
  /** Called with every entry written, in order (an `AuditStore.append`). */
  onEntry: (entry: AuditEntry) => void | Promise<void>
  /** The entries a first new entry follows (`auditHeads` of the project's entries). */
  parents?: string[]
  /** Keep layout-only changes (`audit: { layout: true }`, later). Default: left out. */
  includeLayout?: boolean
  /** The origin of this author's transactions. Default `LOCAL_ORIGIN`. */
  localOrigin?: unknown
}

/** Every entry of the project, as a set of touched entries (`collectChanges` says `all`). */
const ALL = '*'

/**
 * Writes audit entries for one author's changes to a document (feature/20261213-audit-log.md
 * §2). Event-driven, never on a timer:
 *
 * - each of the author's transactions marks the entries it touched (an activity, a code system,
 *   the project settings) dirty;
 * - a transaction from anyone else that touches a dirty entry first writes an entry with the
 *   author's changes to it, as they were just before, so each person's changes stay their own;
 * - `record(note)`, `close()` and the shells' save, export and merge hooks write the rest.
 *
 * The comparison runs between a checkpoint (the elements at the last entry, kept up to date
 * with other people's changes) and the document, limited to the dirty entries.
 */
export class AuditRecorder {
  private checkpoint: Map<ElementKey, ElementValue>
  private readonly dirty = new Set<string>()
  /** The elements just before a transaction from someone else, while entries are dirty. */
  private beforeRemote: Map<ElementKey, ElementValue> | undefined
  private parents: string[]
  private closed = false
  private writes: Promise<void> = Promise.resolve()
  private readonly localOrigin: unknown

  constructor(
    private readonly document: ProjectDocument,
    private readonly options: AuditRecorderOptions,
  ) {
    this.localOrigin = options.localOrigin ?? LOCAL_ORIGIN
    this.parents = [...(options.parents ?? [])]
    this.checkpoint = new Map(elementsOf(document.snapshot()))
    document.doc.on('beforeTransaction', this.onBefore)
    document.doc.on('afterTransaction', this.onAfter)
  }

  /** Whether the author has changes not written to an entry yet. */
  get hasPending(): boolean {
    return this.dirty.size > 0
  }

  /** The entries a next entry follows. */
  get heads(): string[] {
    return [...this.parents]
  }

  /** Write the author's pending changes as one entry, with a note. */
  record(note?: string): AuditEntry | undefined {
    return this.flush(new Set(this.dirty), this.elementsNow(), note)
  }

  /** Write what is pending and stop listening. */
  close(note?: string): AuditEntry | undefined {
    if (this.closed) return undefined
    const entry = this.record(note)
    this.closed = true
    this.document.doc.off('beforeTransaction', this.onBefore)
    this.document.doc.off('afterTransaction', this.onAfter)
    return entry
  }

  /** Resolves once every entry handed to `onEntry` is written. */
  whenWritten(): Promise<void> {
    return this.writes
  }

  private isLocal(origin: unknown): boolean {
    return origin === this.localOrigin || origin instanceof Y.UndoManager
  }

  private readonly onBefore = (tx: Y.Transaction) => {
    // The snapshot is still the state after the last transaction: for the dirty entries, the
    // author's own values.
    if (!this.isLocal(tx.origin) && this.dirty.size > 0) this.beforeRemote = this.elementsNow()
  }

  private readonly onAfter = (tx: Y.Transaction) => {
    const touched = touchedEntries(this.document.doc, tx)
    if (touched.size === 0) {
      this.beforeRemote = undefined
      return
    }
    if (this.isLocal(tx.origin)) {
      for (const entry of touched) this.dirty.add(entry)
      return
    }
    const before = this.beforeRemote
    this.beforeRemote = undefined
    if (before) {
      const hit = touched.has(ALL)
        ? new Set(this.dirty)
        : new Set([...this.dirty].filter((e) => touched.has(e) || this.dirty.has(ALL)))
      if (hit.size > 0) this.flush(hit, before)
    }
    // Other people's changes are theirs: the checkpoint takes them, so they are never written
    // to this author's entries.
    this.refreshCheckpoint(touched, this.elementsNow())
  }

  private elementsNow(): Map<ElementKey, ElementValue> {
    return elementsOf(this.document.snapshot())
  }

  /**
   * One entry for the dirty `entries`, comparing the checkpoint with `now`. The checkpoint then
   * takes those entries' values from `now`, and they stop being dirty.
   */
  private flush(
    entries: Set<string>,
    now: Map<ElementKey, ElementValue>,
    note?: string,
  ): AuditEntry | undefined {
    if (this.closed || entries.size === 0) return undefined
    const keys = keysIn(entries, this.checkpoint, now)
    let changes = elementChanges(this.checkpoint, now, keys)
    if (!this.options.includeLayout) changes = withoutLayout(changes)
    this.refreshCheckpoint(entries, now)
    for (const e of entries) this.dirty.delete(e)
    if (entries.has(ALL)) this.dirty.clear()
    if (changes.length === 0) return undefined
    const entry = makeAuditEntry({
      author: this.options.author(),
      ...(note ? { note } : {}),
      parents: this.parents,
      changes,
    })
    this.parents = [entry.id]
    const written = this.options.onEntry(entry)
    this.writes = this.writes.then(() => written)
    return entry
  }

  private refreshCheckpoint(entries: Set<string>, now: Map<ElementKey, ElementValue>): void {
    for (const key of keysIn(entries, this.checkpoint, now)) {
      const value = now.get(key)
      if (value === undefined) this.checkpoint.delete(key)
      else this.checkpoint.set(key, value)
    }
  }
}

function keysIn(
  entries: Set<string>,
  a: Map<ElementKey, ElementValue>,
  b: Map<ElementKey, ElementValue>,
): ElementKey[] {
  const all = entries.has(ALL)
  const keys = new Set<ElementKey>()
  for (const map of [a, b]) {
    for (const key of map.keys()) if (all || entries.has(entryOf(key))) keys.add(key)
  }
  return [...keys]
}

/** The project entries a transaction touched, named as `entryOf` names them. */
function touchedEntries(doc: Y.Doc, tx: Y.Transaction): Set<string> {
  const changes: DocChanges = noChanges()
  collectChanges(doc, tx, changes)
  if (changes.all) return new Set([ALL])
  const out = new Set<string>()
  for (const root of changes.roots) {
    const keys = changes.entries.get(root)
    if (keys) for (const key of keys) out.add(`${root}/${key}`)
    else out.add(root)
  }
  return out
}
