import { GUIDELINE_WRITE_CAPABILITIES, type CapabilitySet } from '../ports/identity.js'
import { REVIEW_CAPABILITIES } from '../document/doc.js'
import type { Proposal } from './types.js'

/**
 * Whether `actor` may merge `proposal` (feature/20261213-proposed-changes.md §3). Here: an open
 * proposal and `project.write`. The maker/checker policy (RFC #142) adds its rules to this one
 * function, so the editor and the platform server decide the same way.
 */
export function mergeAllowed(
  proposal: Pick<Proposal, 'status'>,
  actor: { capabilities: CapabilitySet },
): { ok: true } | { ok: false; reason: string } {
  if (proposal.status !== 'open')
    return { ok: false, reason: `The proposal is ${proposal.status}.` }
  if (!actor.capabilities.has('project.write'))
    return { ok: false, reason: 'Merging needs permission to edit the guideline.' }
  return { ok: true }
}

/** Whether `capabilities` allow starting, editing and saving a proposal (`proposal.write`). */
export function canPropose(capabilities: CapabilitySet): boolean {
  return capabilities.has('proposal.write')
}

/**
 * The capabilities inside a proposal's branch. A branch never changes the guideline, so
 * `proposal.write` is enough to edit it: the branch document gets `project.write` and
 * `terminology.write` for a contributor who has neither on the guideline
 * (tricc_platform feature/20261216-organisations-sharing.md §4).
 */
export function branchCapabilities(capabilities: CapabilitySet): CapabilitySet {
  if (!capabilities.has('proposal.write')) return capabilities
  return new Set([...capabilities, 'project.write', 'terminology.write']) as CapabilitySet
}

/**
 * How an author works on a guideline (feature/20261223-offline-building-blocks.md §1 C): `live`
 * changes it directly, `proposal` only through proposals, `read` changes nothing and discusses.
 */
export type EditMode = 'live' | 'proposal' | 'read'

/**
 * The capabilities on the guideline in `mode`: `live` as given; `proposal` without the direct
 * writes on the guideline, keeping `proposal.write` (so `branchCapabilities` gives the writes
 * back on a branch only); `read` what a reviewer has (`REVIEW_CAPABILITIES`), never more than
 * given.
 */
export function capabilitiesFor(mode: EditMode, capabilities: CapabilitySet): CapabilitySet {
  if (mode === 'live') return capabilities
  if (mode === 'proposal')
    return new Set(
      [...capabilities].filter((c) => !GUIDELINE_WRITE_CAPABILITIES.includes(c)),
    ) as CapabilitySet
  return new Set([...capabilities].filter((c) => REVIEW_CAPABILITIES.has(c))) as CapabilitySet
}
