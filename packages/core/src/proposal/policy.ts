import type { CapabilitySet } from '../ports/identity.js'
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
