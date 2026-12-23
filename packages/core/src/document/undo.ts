import * as Y from 'yjs'

/**
 * The root types of the project `Y.Doc` that undo covers, by kind. Every root type is listed:
 * discussions live in a separate `discussionDoc`, so nothing here is left out on purpose. A
 * test compares this list with `doc.share` so a new root type cannot miss undo (issue #85).
 */
export const UNDO_ROOTS: Readonly<Record<string, 'map' | 'array'>> = {
  meta: 'map',
  languages: 'map',
  title: 'map',
  description: 'map',
  interventions: 'map',
  interventionOrder: 'array',
  activities: 'map',
  codeSystems: 'map',
  libraries: 'map',
  decisionTables: 'map',
  contexts: 'array',
  images: 'map',
}

/**
 * Undo/redo.
 *
 * One stack over the whole document, tracking only local origins — so undo reverses your
 * change, never a collaborator's, and that falls out of origin tracking rather than needing
 * logic (feature/20260825-document-model.md §6).
 */
export class UndoController {
  private readonly manager: Y.UndoManager

  /** `before` runs ahead of every undo and redo and may throw to stop it (a held change). */
  constructor(
    doc: Y.Doc,
    localOrigin: unknown,
    captureTimeout = 500,
    private readonly before?: () => void,
  ) {
    const scope = Object.entries(UNDO_ROOTS).map(([name, kind]) =>
      kind === 'map' ? doc.getMap(name) : doc.getArray(name),
    )
    this.manager = new Y.UndoManager(scope, {
      trackedOrigins: new Set([localOrigin]),
      captureTimeout,
    })
  }

  undo(): void {
    if (this.canUndo) this.before?.()
    this.manager.undo()
  }

  redo(): void {
    if (this.canRedo) this.before?.()
    this.manager.redo()
  }

  get canUndo(): boolean {
    return this.manager.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.manager.redoStack.length > 0
  }

  /** Force the next change into a new stack entry, ending gesture coalescing. */
  breakGesture(): void {
    this.manager.stopCapturing()
  }

  clear(): void {
    this.manager.clear()
  }

  destroy(): void {
    this.manager.destroy()
  }
}
