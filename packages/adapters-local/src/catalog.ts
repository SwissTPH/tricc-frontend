import { openDB, type IDBPDatabase } from 'idb'
import type {
  ProjectCatalogPort,
  ProjectDescription,
  ProjectRef,
  ProjectSummary,
} from '@tricc/core'

/**
 * Recently-opened projects, kept in IndexedDB.
 *
 * Directory handles are stored alongside the summary so reopening restores a project
 * without a second folder prompt. `localStorage` is deliberately not used: it is
 * synchronous, roughly 5 MB, throws on quota, and cannot hold a handle at all.
 */

const DB_NAME = 'tricc-catalog'
const STORE = 'projects'

interface StoredProject extends ProjectSummary {
  handle?: unknown
}

export class LocalProjectCatalog implements ProjectCatalogPort {
  private db: Promise<IDBPDatabase> | undefined

  constructor(private readonly newId: () => string = defaultId) {}

  private connect(): Promise<IDBPDatabase> {
    this.db ??= openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
      },
    })
    return this.db
  }

  async list(): Promise<ProjectSummary[]> {
    const db = await this.connect()
    const all = (await db.getAll(STORE)) as StoredProject[]
    return all
      .map(({ handle: _handle, ...summary }) => summary)
      .sort((a, b) => (b.lastOpened ?? 0) - (a.lastOpened ?? 0) || a.name.localeCompare(b.name))
  }

  async create(name: string): Promise<ProjectRef> {
    const ref: ProjectRef = { id: this.newId(), name }
    const db = await this.connect()
    await db.put(STORE, { ...ref, lastOpened: Date.now() } satisfies StoredProject)
    return ref
  }

  /**
   * Prompts for a folder. Resolves undefined when the user cancels, which is a normal
   * outcome and not an error.
   *
   * A folder is known by its directory handle (`isSameEntry`), never by its name: the name
   * is only a label, and two projects may share it. An unmatched folder gets a new
   * generated id, so it is always its own entry; an entry without a handle (a project kept
   * in the browser) is never matched.
   */
  async open(): Promise<ProjectRef | undefined> {
    const picker = (globalThis as { showDirectoryPicker?: () => Promise<unknown> })
      .showDirectoryPicker
    if (!picker) return undefined
    let handle: unknown
    try {
      handle = await picker()
    } catch {
      return undefined
    }
    const name = (handle as { name?: string }).name ?? 'Project'
    const db = await this.connect()
    const existing = await findSameFolder((await db.getAll(STORE)) as StoredProject[], handle)
    const ref: ProjectRef = existing
      ? { id: existing.id, name: existing.name, handle }
      : { id: this.newId(), name, handle }
    // Reopening a known folder keeps what the list already shows about it.
    await db.put(STORE, { ...existing, id: ref.id, name: ref.name, handle, lastOpened: Date.now() })
    return ref
  }

  async remove(ref: ProjectRef): Promise<void> {
    const db = await this.connect()
    await db.delete(STORE, ref.id)
  }

  async rename(ref: ProjectRef, name: string): Promise<void> {
    const db = await this.connect()
    const existing = (await db.get(STORE, ref.id)) as StoredProject | undefined
    if (!existing) return
    await db.put(STORE, { ...existing, name })
  }

  async touch(ref: ProjectRef): Promise<void> {
    const db = await this.connect()
    const existing = (await db.get(STORE, ref.id)) as StoredProject | undefined
    if (!existing) return
    await db.put(STORE, { ...existing, lastOpened: Date.now() })
  }

  async describe(ref: ProjectRef, description: ProjectDescription): Promise<void> {
    const db = await this.connect()
    const existing = (await db.get(STORE, ref.id)) as StoredProject | undefined
    if (!existing) return
    const { id, name, handle, lastOpened } = existing
    const next: StoredProject = { id, name, ...structuredClone(description) }
    if (handle !== undefined) next.handle = handle
    if (lastOpened !== undefined) next.lastOpened = lastOpened
    await db.put(STORE, next)
  }

  /** Retrieve the stored directory handle, if the browser kept one. */
  async handleFor(ref: ProjectRef): Promise<unknown> {
    const db = await this.connect()
    const existing = (await db.get(STORE, ref.id)) as StoredProject | undefined
    return existing?.handle
  }
}

/** The stored entry whose directory handle points at the same folder as `picked`. */
async function findSameFolder(
  entries: StoredProject[],
  picked: unknown,
): Promise<StoredProject | undefined> {
  const isSameEntry = (picked as { isSameEntry?: (other: unknown) => Promise<boolean> }).isSameEntry
  if (typeof isSameEntry !== 'function') return undefined
  for (const entry of entries) {
    if (entry.handle === undefined) continue
    try {
      if (await isSameEntry.call(picked, entry.handle)) return entry
    } catch {
      // A handle the browser can no longer resolve is simply not this folder.
    }
  }
  return undefined
}

function defaultId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `p-${Math.random().toString(36).slice(2, 10)}`
}
