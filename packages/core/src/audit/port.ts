import type { PersistencePort, ProjectRef } from '../ports/persistence.js'
import { elementOf, type ElementKey } from '../changes/keys.js'
import { auditPath, encodeAuditEntry, readAuditEntries, sortEntries } from './files.js'
import type { AuditEntry } from './types.js'

export interface AuditQuery {
  /** Entries that change this element (or its layout). */
  key?: ElementKey
  /** Author id. */
  author?: string
  /** ISO date-times, inclusive. */
  from?: string
  to?: string
}

/**
 * Where audit entries go (feature/20261213-audit-log.md §4). Append-only: there is no update
 * and no delete.
 */
export interface AuditStore {
  append(ref: ProjectRef, entry: AuditEntry): Promise<void>
  /** Oldest first. */
  list(ref: ProjectRef, query?: AuditQuery): Promise<AuditEntry[]>
}

export function matchesQuery(entry: AuditEntry, query: AuditQuery = {}): boolean {
  if (query.author !== undefined && entry.author.id !== query.author) return false
  if (query.from !== undefined && entry.at < query.from) return false
  if (query.to !== undefined && entry.at > query.to) return false
  if (query.key !== undefined) {
    const key = query.key
    if (!entry.changes.some((c) => elementOf(c.key) === key || c.renamedFrom === key)) return false
  }
  return true
}

/** In memory, for tests and shells without storage. */
export class MemoryAuditStore implements AuditStore {
  private readonly entries = new Map<string, AuditEntry[]>()

  async append(ref: ProjectRef, entry: AuditEntry): Promise<void> {
    const list = this.entries.get(ref.id) ?? []
    list.push(structuredClone(entry))
    this.entries.set(ref.id, list)
  }

  async list(ref: ProjectRef, query?: AuditQuery): Promise<AuditEntry[]> {
    return sortEntries(
      (this.entries.get(ref.id) ?? [])
        .filter((e) => matchesQuery(e, query))
        .map((e) => structuredClone(e)),
    )
  }
}

/**
 * Entries as project files (`audit/…/<time>-<id>.audit.yaml`), written through the project's
 * own persistence, so they go wherever the project goes (a folder, browser storage).
 */
export class FileAuditStore implements AuditStore {
  constructor(private readonly persistence: PersistencePort) {}

  async append(ref: ProjectRef, entry: AuditEntry): Promise<void> {
    const path = auditPath(entry)
    await this.persistence.write(ref, {
      files: { [path]: encodeAuditEntry(entry) },
      changed: [path],
      removed: [],
    })
  }

  async list(ref: ProjectRef, query?: AuditQuery): Promise<AuditEntry[]> {
    const files = await this.persistence.read(ref)
    return readAuditEntries(files).filter((e) => matchesQuery(e, query))
  }
}
