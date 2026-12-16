import type { ProjectDocument, ProjectDocumentOptions } from '../document/doc.js'
import { readProject, type ProjectFiles } from '../format/serialize/index.js'
import type { PersistencePort, ProjectRef } from '../ports/persistence.js'
import { elementsOf } from '../changes/elements.js'
import { canonicalJson } from '../changes/element-changes.js'
import { applyElementWrites } from './apply-elements.js'
import type { ProposalBranch } from './branch.js'
import { forkDocument, proposalChanges, randomProposalId } from './branch.js'
import { decodeProposalFile, encodeProposalFile, isProposalPath, proposalPath } from './codec.js'
import type { Proposal, ProposalAuthor, ProposalSource } from './types.js'
import { writeDiff } from './write-diff.js'

/**
 * A branch rebuilt from a proposal's element changes, on the guideline as it is now
 * (feature/20261213-proposed-changes.md §4): the base is the guideline with each changed element
 * set back to its `before` value, the branch the guideline with each set to its `after` value.
 * Other elements are the guideline's own, so they never show as changes. A change of the
 * guideline since the proposal was made shows as a conflict at merge, as for a live branch.
 *
 * @throws UnsupportedElementChange when a change cannot be written through `Mutations`.
 */
export function branchFromSource(
  main: ProjectDocument,
  proposal: Proposal,
  source: ProposalSource,
  opts: ProjectDocumentOptions = {},
): ProposalBranch {
  const now = main.snapshot()
  // A concept whose code changed: the old code is there before, the new one after.
  const writes = (side: 'before' | 'after') =>
    source.changes.flatMap((c) =>
      c.renamedFrom
        ? side === 'before'
          ? [
              { key: c.key, value: undefined },
              { key: c.renamedFrom, value: c.before },
            ]
          : [
              { key: c.key, value: c.after },
              { key: c.renamedFrom, value: undefined },
            ]
        : [{ key: c.key, value: c[side] }],
    )
  // Only what differs from the guideline is written: a picture the guideline still has needs no
  // bytes from the file.
  const current = elementsOf(now)
  const differing = (side: 'before' | 'after') =>
    writes(side).filter((w) => canonicalJson(current.get(w.key)) !== canonicalJson(w.value))
  const base = applyElementWrites(now, differing('before'), source.blobs)
  const after = applyElementWrites(now, differing('after'), source.blobs)
  const document = forkDocument(main, opts)
  document.transact((tx) => writeDiff(tx, now, after))
  document.undo.clear()
  return { proposal, document, base }
}

/** The proposal files of a project's file set, read; files that cannot be read are listed. */
export function readProposalFiles(files: ProjectFiles): {
  proposals: { path: string; proposal: Proposal; source: ProposalSource }[]
  unreadable: { path: string; reason: string }[]
} {
  const proposals: { path: string; proposal: Proposal; source: ProposalSource }[] = []
  const unreadable: { path: string; reason: string }[] = []
  for (const [path, content] of Object.entries(files)) {
    if (!isProposalPath(path)) continue
    const text =
      typeof content === 'string' ? content : new TextDecoder().decode(content as Uint8Array)
    try {
      proposals.push({ path, ...decodeProposalFile(text) })
    } catch (e) {
      unreadable.push({ path, reason: e instanceof Error ? e.message : String(e) })
    }
  }
  return { proposals, unreadable }
}

/**
 * Proposal files kept with the project's own files (`proposals/<tag>.proposal.json`), so they go
 * wherever the project goes: a folder, browser storage, a repository, an export.
 */
export class ProposalFiles {
  constructor(private readonly persistence: PersistencePort) {}

  async write(ref: ProjectRef, proposal: Proposal, source: ProposalSource): Promise<void> {
    const path = proposalPath(proposal)
    await this.persistence.write(ref, {
      files: { [path]: encodeProposalFile(proposal, source) },
      changed: [path],
      removed: [],
    })
  }

  async remove(ref: ProjectRef, proposal: Pick<Proposal, 'tag'>): Promise<void> {
    await this.persistence.write(ref, { files: {}, changed: [], removed: [proposalPath(proposal)] })
  }

  async read(ref: ProjectRef): Promise<ReturnType<typeof readProposalFiles>> {
    return readProposalFiles(await this.persistence.read(ref))
  }
}

/**
 * A proposal from two file sets (feature/20261213-proposed-changes.md §4, phase 3): a git branch
 * or pull request (`branch`) against the commit it started from (`base`). The changes are what
 * the branch changed; reviewed and merged here with the same three-way check, and audited.
 */
export function proposalFromFiles(
  baseFiles: ProjectFiles,
  branchFiles: ProjectFiles,
  meta: { tag: string; title: string; summary?: string; authors: ProposalAuthor[] },
): { proposal: Proposal; source: ProposalSource } {
  const base = readProject(baseFiles).project
  const branch = readProject(branchFiles).project
  const now = new Date().toISOString()
  const proposal: Proposal = {
    id: randomProposalId(),
    tag: meta.tag,
    title: meta.title,
    ...(meta.summary ? { summary: meta.summary } : {}),
    authors: meta.authors,
    createdAt: now,
    updatedAt: now,
    // No Yjs state behind a git branch: the changes alone carry the proposal.
    base: '',
    status: 'open',
  }
  return {
    proposal,
    source: {
      changes: proposalChanges(base, branch),
      blobs: {
        ...(branch.images ? { images: branch.images } : {}),
        ...(branch.capabilityFiles ? { capabilityFiles: branch.capabilityFiles } : {}),
      },
    },
  }
}
