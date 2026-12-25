import * as Y from 'yjs'
import type { Project } from '../model/types.js'
import type { Capability, CapabilitySet } from '../ports/identity.js'
import {
  readDiscussions,
  seedDiscussions,
  DiscussionMutations,
  type DiscussionActor,
} from '../discussion/store.js'
import {
  LOCAL_ORIGIN,
  collectChanges,
  noChanges,
  projectFromDoc,
  projectToDoc,
  type DocChanges,
} from './codec.js'
import { Mutations } from './mutations/index.js'
import { UndoController } from './undo.js'
import { CapabilityError, ChangeHeldError } from './errors.js'

export { CapabilityError }

export interface ProjectDocumentOptions {
  /** Consulted on every mutation. Defaults to full access. */
  capabilities?: () => CapabilitySet
  /**
   * Another document's discussions, shared rather than owned: a proposal's branch keeps the
   * guideline's discussions (feature/20261213-proposed-changes.md §5). `destroy` leaves it open.
   */
  discussionDoc?: Y.Doc
  /**
   * Consulted at the start of every change, after the capability check: `true` holds it back.
   * Nothing is applied, the `onHeld` listeners fire and `ChangeHeldError` is thrown, so the host
   * can ask the author how to work (offline: a proposal, reconnect or read only). `can()` ignores
   * it: controls stay enabled (feature/20261223-offline-building-blocks.md §1 B).
   */
  hold?: () => boolean
}

export type Unsubscribe = () => void

/**
 * The editing document.
 *
 * The only module that knows about Yjs. Everything downstream consumes plain snapshots,
 * which is what keeps the CRDT decision contained and reversible
 * (feature/20260825-document-model.md §12).
 */
export class ProjectDocument {
  readonly doc: Y.Doc
  /** Discussions live here, so Ctrl+Z on the guideline never removes a comment. */
  readonly discussionDoc: Y.Doc
  readonly undo: UndoController
  private readonly caps: () => CapabilitySet
  private readonly hold: (() => boolean) | undefined
  private readonly heldListeners = new Set<() => void>()
  private cached: { version: number; value: Project } | undefined
  /** The last snapshot built, and what changed in the document since (R1). */
  private last: Project | undefined
  private changes: DocChanges = noChanges()
  private version = 0
  private readonly listeners = new Set<() => void>()
  private readonly ownsDiscussions: boolean
  private readonly onDiscussion: () => void

  private constructor(doc: Y.Doc, discussionDoc: Y.Doc, opts: ProjectDocumentOptions) {
    this.doc = doc
    this.discussionDoc = discussionDoc
    this.ownsDiscussions = opts.discussionDoc === undefined
    this.caps = opts.capabilities ?? (() => ALL_CAPABILITIES)
    this.hold = opts.hold
    // Undo and redo change the guideline too: a held document holds them.
    this.undo = new UndoController(doc, LOCAL_ORIGIN, undefined, () => this.checkHold())
    const bump = () => {
      this.version++
      this.cached = undefined
      for (const l of this.listeners) l()
    }
    this.doc.on('afterTransaction', (tx: Y.Transaction) => {
      collectChanges(this.doc, tx, this.changes)
      bump()
    })
    this.onDiscussion = bump
    this.discussionDoc.on('afterTransaction', bump)
  }

  static fromProject(project: Project, opts: ProjectDocumentOptions = {}): ProjectDocument {
    const doc = new Y.Doc()
    projectToDoc(project, doc)
    const discussionDoc = new Y.Doc()
    seedDiscussions(project, discussionDoc)
    return new ProjectDocument(doc, discussionDoc, opts)
  }

  /**
   * A document the caller already holds, such as one synced from a server. `discussionDoc`
   * (or `opts.discussionDoc`) is the discussion document synced beside it; without one the
   * discussions start empty (hosted-platform §7).
   */
  static fromDoc(
    doc: Y.Doc,
    opts: ProjectDocumentOptions = {},
    discussionDoc?: Y.Doc,
  ): ProjectDocument {
    const shared = discussionDoc ?? opts.discussionDoc
    return new ProjectDocument(
      doc,
      shared ?? new Y.Doc(),
      shared ? { ...opts, discussionDoc: shared } : opts,
    )
  }

  /**
   * A plain, immutable view. Memoized per document version, so repeated reads between
   * edits are free and pure consumers never see a Y type. After a change only the entries it
   * touched (an activity, a code system, a table…) are read again: every other entry is the
   * same object as in the previous snapshot, so caches keyed on it keep hitting
   * (fix/20261204-project-rescans.md R1).
   */
  snapshot(): Project {
    if (this.cached?.version === this.version) return this.cached.value
    const value = projectFromDoc(
      this.doc,
      this.last ? { prev: this.last, changes: this.changes } : undefined,
    )
    this.changes = noChanges()
    this.last = value
    const extra = readDiscussions(this.discussionDoc)
    if (extra.discussions) value.discussions = extra.discussions
    if (extra.discussionLabels) value.discussionLabels = extra.discussionLabels
    if (extra.discussionKeep) value.discussionKeep = extra.discussionKeep
    this.cached = { version: this.version, value }
    return value
  }

  /**
   * Change a discussion. Requires `comment.write`. The guideline undo stack does not see it.
   */
  discuss<T>(actor: DiscussionActor, fn: (tx: DiscussionMutations) => T): T {
    this.require('comment.write')
    let result!: T
    this.discussionDoc.transact(() => {
      result = fn(new DiscussionMutations(this.discussionDoc, actor))
    })
    return result
  }

  /**
   * The only way to mutate. Enforces `project.write` at the document layer, so a component
   * that forgets to gate cannot corrupt a read-only session (§4).
   */
  transact<T>(fn: (tx: Mutations) => T, origin: unknown = LOCAL_ORIGIN): T {
    this.require('project.write')
    // Before anything is built, so a held change applies no part of itself.
    this.checkHold()
    // The snapshot before the change: what the first mutation reads as "before" (R2). After the
    // first call, the document has moved on from it.
    const tx = new Mutations(this.doc, this.snapshot())
    let calls = 0
    const scoped = new Proxy(tx, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          if (calls++ > 0) target.dropBase()
          return (value as (...a: unknown[]) => unknown).apply(target, args)
        }
      },
    })
    let result!: T
    this.doc.transact(() => {
      result = fn(scoped)
    }, origin)
    return result
  }

  /** Read without mutating; no capability required beyond having the document. */
  read<T>(fn: (project: Project) => T): T {
    return fn(this.snapshot())
  }

  require(capability: Capability): void {
    if (!this.caps().has(capability)) throw new CapabilityError(capability)
  }

  can(capability: Capability): boolean {
    return this.caps().has(capability)
  }

  /**
   * Called when a change is held (`ProjectDocumentOptions.hold`), before `ChangeHeldError` is
   * thrown: the host opens its question here.
   */
  onHeld(listener: () => void): Unsubscribe {
    this.heldListeners.add(listener)
    return () => this.heldListeners.delete(listener)
  }

  private checkHold(): void {
    if (!this.hold?.()) return
    for (const l of [...this.heldListeners]) l()
    throw new ChangeHeldError()
  }

  /** Fires after every transaction, local or remote. */
  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Monotonic; changes whenever the document does. Useful as a React store version. */
  getVersion(): number {
    return this.version
  }

  applyUpdate(update: Uint8Array, origin: unknown = 'remote'): void {
    Y.applyUpdate(this.doc, update, origin)
  }

  encodeState(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc)
  }

  destroy(): void {
    this.undo.destroy()
    this.listeners.clear()
    this.heldListeners.clear()
    this.doc.destroy()
    this.discussionDoc.off('afterTransaction', this.onDiscussion)
    if (this.ownsDiscussions) this.discussionDoc.destroy()
  }
}

export const ALL_CAPABILITIES: CapabilitySet = new Set([
  'project.read',
  'project.write',
  'project.export',
  'project.delete',
  'terminology.read',
  'terminology.write',
  'settings.write',
  'comment.read',
  'comment.write',
  'comment.moderate',
  'proposal.write',
]) as CapabilitySet

export const READ_ONLY_CAPABILITIES: CapabilitySet = new Set([
  'project.read',
  'project.export',
  'terminology.read',
  'comment.read',
]) as CapabilitySet

/** A reviewer can discuss and cannot change the guideline. */
export const REVIEW_CAPABILITIES: CapabilitySet = new Set([
  ...READ_ONLY_CAPABILITIES,
  'comment.write',
]) as CapabilitySet
