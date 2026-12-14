import type { ProjectRef } from '../ports/persistence.js'
import type { Proposal } from './types.js'

/** A stored proposal: its metadata, and its branch and base documents (Yjs states). */
export interface StoredProposal {
  proposal: Proposal
  state?: Uint8Array
  base?: Uint8Array
}

/** Where proposals are kept (feature/20261213-proposed-changes.md §4). */
export interface ProposalStore {
  list(ref: ProjectRef): Promise<Proposal[]>
  load(ref: ProjectRef, id: string): Promise<StoredProposal | undefined>
  /** Without `state`/`base`, the stored documents are kept as they are. */
  save(
    ref: ProjectRef,
    proposal: Proposal,
    docs?: { state: Uint8Array; base: Uint8Array },
  ): Promise<void>
  remove(ref: ProjectRef, id: string): Promise<void>
}

/** In memory: tests, and the editor's default. */
export class MemoryProposals implements ProposalStore {
  private readonly byProject = new Map<string, Map<string, StoredProposal>>()

  private of(ref: ProjectRef): Map<string, StoredProposal> {
    let m = this.byProject.get(ref.id)
    if (!m) this.byProject.set(ref.id, (m = new Map()))
    return m
  }

  async list(ref: ProjectRef): Promise<Proposal[]> {
    return [...this.of(ref).values()]
      .map((s) => structuredClone(s.proposal))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async load(ref: ProjectRef, id: string): Promise<StoredProposal | undefined> {
    const s = this.of(ref).get(id)
    return s ? structuredClone(s) : undefined
  }

  async save(
    ref: ProjectRef,
    proposal: Proposal,
    docs?: { state: Uint8Array; base: Uint8Array },
  ): Promise<void> {
    const m = this.of(ref)
    const known = m.get(proposal.id)
    m.set(proposal.id, {
      proposal: structuredClone(proposal),
      ...(docs ? { state: docs.state.slice(), base: docs.base.slice() } : {}),
      ...(!docs && known?.state ? { state: known.state, base: known.base! } : {}),
    })
  }

  async remove(ref: ProjectRef, id: string): Promise<void> {
    this.of(ref).delete(id)
  }
}
