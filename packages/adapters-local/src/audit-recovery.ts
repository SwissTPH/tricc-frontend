import { openDB, type IDBPDatabase } from 'idb'
import type { AuditRecorderState, ProjectRef } from '@tricc/core'

const DB_NAME = 'tricc-audit-recovery'
const STORE = 'state'

/**
 * The audit recorder's pending state per project, in IndexedDB (feature/20261213-audit-log.md
 * §2): changes not written to an entry before the editor closed are written on the next open.
 * Same shape as `AuditRecovery` in `@tricc/editor`.
 */
export class BrowserAuditRecovery {
  private db: Promise<IDBPDatabase> | undefined

  private connect(): Promise<IDBPDatabase> {
    this.db ??= openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
      },
    })
    return this.db
  }

  async load(ref: ProjectRef): Promise<AuditRecorderState | undefined> {
    const db = await this.connect()
    return (await db.get(STORE, ref.id)) as AuditRecorderState | undefined
  }

  async save(ref: ProjectRef, state: AuditRecorderState): Promise<void> {
    const db = await this.connect()
    if (state.dirty.length === 0) await db.delete(STORE, ref.id)
    else await db.put(STORE, state, ref.id)
  }
}
