import * as Y from 'yjs'
import { ProjectDocument, type ProjectDocumentOptions } from '../document/doc.js'
import type { Project } from '../model/types.js'
import { elementsOf } from '../changes/elements.js'
import { elementChanges } from '../changes/element-changes.js'
import type { Proposal, ProposalAuthor, ProposalSource } from './types.js'

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

export function randomProposalId(): string {
  const bytes = new Uint8Array(10)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  let body = ''
  for (const byte of bytes) body += ALPHABET[byte % ALPHABET.length]
  return `p-${body}`
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** A proposal's working copy: its document, and the project it started from. */
export interface ProposalBranch {
  proposal: Proposal
  /** The branch document: edited like the main one, synced with nobody but its own editors. */
  document: ProjectDocument
  /** The main project when the proposal was forked: the common ancestor of a merge. */
  base: Project
}

/**
 * A new document holding the same state as `main`, independent from it (its own undo). An
 * editor passes the identity's capabilities and `main.discussionDoc`, so the branch is gated
 * like the guideline and shows its discussions.
 */
export function forkDocument(
  main: ProjectDocument,
  opts: ProjectDocumentOptions = {},
): ProjectDocument {
  const doc = new Y.Doc({ gc: false })
  Y.applyUpdate(doc, main.encodeState())
  return ProjectDocument.fromDoc(doc, opts)
}

/**
 * Start a proposal from the main document (feature/20261213-proposed-changes.md §1). Nothing
 * syncs back to `main`: only a merge brings the changes in.
 */
export function forkProposal(
  main: ProjectDocument,
  meta: { tag: string; title: string; summary?: string; author: ProposalAuthor },
  opts: ProjectDocumentOptions = {},
): ProposalBranch {
  const now = new Date().toISOString()
  const proposal: Proposal = {
    id: randomProposalId(),
    tag: meta.tag,
    title: meta.title,
    ...(meta.summary ? { summary: meta.summary } : {}),
    authors: [meta.author],
    createdAt: now,
    updatedAt: now,
    base: toBase64(Y.encodeStateVector(main.doc)),
    status: 'open',
  }
  return { proposal, document: forkDocument(main, opts), base: main.snapshot() }
}

/** Rebuild a branch from stored state: the branch document and the base project's document. */
export function openBranch(
  proposal: Proposal,
  state: Uint8Array,
  base: Uint8Array,
  opts: ProjectDocumentOptions = {},
): ProposalBranch {
  const doc = new Y.Doc({ gc: false })
  Y.applyUpdate(doc, state)
  const baseDoc = new Y.Doc()
  Y.applyUpdate(baseDoc, base)
  return {
    proposal,
    document: ProjectDocument.fromDoc(doc, opts),
    base: ProjectDocument.fromDoc(baseDoc).snapshot(),
  }
}

/** Add someone to a proposal's authors, once, and mark it updated. */
export function withAuthor(proposal: Proposal, author: ProposalAuthor): Proposal {
  const known = proposal.authors.some((a) => a.kind === author.kind && a.id === author.id)
  return {
    ...proposal,
    authors: known ? proposal.authors : [...proposal.authors, author],
    updatedAt: new Date().toISOString(),
  }
}

/** What a branch changes against its base, with the bytes its values name (§2). */
export function branchSource(branch: Pick<ProposalBranch, 'document' | 'base'>): ProposalSource {
  const now = branch.document.snapshot()
  return {
    changes: proposalChanges(branch.base, now),
    blobs: {
      ...(now.images ? { images: now.images } : {}),
      ...(now.capabilityFiles ? { capabilityFiles: now.capabilityFiles } : {}),
    },
  }
}

/** The elements a proposal adds, changes or removes: base → proposal (§2). */
export function proposalChanges(base: Project, proposal: Project) {
  return elementChanges(elementsOf(base), elementsOf(proposal))
}

/** Whether the main document changed since the proposal was forked. */
export function changedSince(main: ProjectDocument, proposal: Proposal): boolean {
  const base = Y.decodeStateVector(fromBase64(proposal.base))
  const now = Y.decodeStateVector(Y.encodeStateVector(main.doc))
  if (base.size !== now.size) return true
  for (const [client, clock] of now) if (base.get(client) !== clock) return true
  return false
}
