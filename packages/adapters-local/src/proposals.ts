import { openDB, type IDBPDatabase } from 'idb'
import type { Proposal, ProposalStore, ProjectRef, StoredProposal } from '@tricc/core'

const DB_NAME = 'tricc-proposals'
const STORE = 'proposals'

interface Row extends StoredProposal {
  projectId: string
}

/**
 * Proposals and their branch documents in IndexedDB (feature/20261213-proposed-changes.md §4),
 * one row per proposal, indexed by project. The proposal files go with the project's own files
 * (`ProposalFiles`); this keeps the live branch state for undo and editing.
 */
export class BrowserProposals implements ProposalStore {
  private db: Promise<IDBPDatabase> | undefined

  private connect(): Promise<IDBPDatabase> {
    this.db ??= openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: ['projectId', 'proposal.id'] })
          store.createIndex('project', 'projectId')
        }
      },
    })
    return this.db
  }

  async list(ref: ProjectRef): Promise<Proposal[]> {
    const db = await this.connect()
    const rows = (await db.getAllFromIndex(STORE, 'project', ref.id)) as Row[]
    return rows.map((r) => r.proposal).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async load(ref: ProjectRef, id: string): Promise<StoredProposal | undefined> {
    const db = await this.connect()
    const row = (await db.get(STORE, [ref.id, id])) as Row | undefined
    if (!row) return undefined
    return {
      proposal: row.proposal,
      ...(row.state ? { state: row.state } : {}),
      ...(row.base ? { base: row.base } : {}),
    }
  }

  async save(
    ref: ProjectRef,
    proposal: Proposal,
    docs?: { state: Uint8Array; base: Uint8Array },
  ): Promise<void> {
    const db = await this.connect()
    const tx = db.transaction(STORE, 'readwrite')
    const known = (await tx.store.get([ref.id, proposal.id])) as Row | undefined
    const row: Row = {
      projectId: ref.id,
      proposal,
      ...(docs
        ? { state: docs.state.slice(), base: docs.base.slice() }
        : known?.state && known.base
          ? { state: known.state, base: known.base }
          : {}),
    }
    await tx.store.put(row)
    await tx.done
  }

  async remove(ref: ProjectRef, id: string): Promise<void> {
    const db = await this.connect()
    await db.delete(STORE, [ref.id, id])
  }
}
