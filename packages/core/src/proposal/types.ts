import type { AuditAuthor } from '../audit/types.js'
import type { ElementChanges } from '../changes/element-changes.js'
import type { ProjectImage } from '../model/types.js'

/** A person or an assistant who worked on a proposal (the audit author shape). */
export type ProposalAuthor = AuditAuthor

/**
 * A proposal (feature/20261213-proposed-changes.md §1): changes made on a branch copy of the
 * guideline, reviewed, then merged. Its content is the branch document; this is its metadata.
 */
export interface Proposal {
  /** `p-` and 10 base-36 characters. */
  id: string
  /** Short and unique among open proposals; names the file. */
  tag: string
  title: string
  summary?: string
  authors: ProposalAuthor[]
  createdAt: string
  updatedAt: string
  /** Base64 of `Y.encodeStateVector` of the main document when the proposal was forked. */
  base: string
  status: 'open' | 'merged' | 'discarded'
  /** Set on merge: the audit entry it wrote, when the project keeps an audit log. */
  merged?: { at: string; by: ProposalAuthor; auditEntry?: string }
  /** Reviews, recorded now and enforced by the maker/checker policy (RFC #142). */
  reviews?: { by: ProposalAuthor; at: string; verdict: 'approve' | 'changes'; note?: string }[]
}

/**
 * What a merge needs from a proposal, whether it is a live branch or a file: each element it
 * changes with its base value (`before`) and its proposed value (`after`), and the bytes that
 * element values only name by hash (images, capability statement copies).
 */
export interface ProposalSource {
  changes: ElementChanges
  blobs: ProposalBlobs
}

export interface ProposalBlobs {
  images?: Record<string, ProjectImage>
  capabilityFiles?: Record<string, string>
}
