import type { ElementChanges } from '../changes/element-changes.js'

/** Who an entry is for: a person, or an assistant and its model. */
export interface AuditAuthor {
  kind: 'person' | 'assistant'
  id: string
  name: string
  model?: string
}

/**
 * One audit entry (feature/20261213-audit-log.md §3): who, when, an optional note, and each
 * element changed with its value before and after.
 */
export interface AuditEntry {
  /** `a-` and 10 base-36 characters. */
  id: string
  /** ISO date-time of the flush. */
  at: string
  author: AuditAuthor
  note?: string
  /** Previous entries this one follows (several after a merge or a git merge). */
  parents: string[]
  changes: ElementChanges
  /** Set by a merge of a proposal. */
  proposal?: { id: string; title: string; authors: AuditAuthor[] }
  /** Set by a merge that needed approvals. */
  approvals?: { by: AuditAuthor; at: string; note?: string }[]
  /** SHA-256 of the entry's canonical JSON without `hash`. */
  hash: string
}
