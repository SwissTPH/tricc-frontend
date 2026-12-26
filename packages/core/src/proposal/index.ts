export type { Proposal, ProposalAuthor, ProposalBlobs, ProposalSource } from './types.js'
export {
  applyElementWrites,
  UnsupportedElementChange,
  type ElementWrite,
} from './apply-elements.js'
export { writeDiff } from './write-diff.js'
export {
  branchSource,
  changedSince,
  forkDocument,
  forkProposal,
  openBranch,
  proposalChanges,
  randomProposalId,
  withAuthor,
  type ProposalBranch,
} from './branch.js'
export {
  addedIssues,
  applyMerge,
  markMerged,
  mergeGroups,
  planMerge,
  rebase,
  resolveInProposal,
  type MergeChoices,
  type MergeItem,
  type MergePlan,
  type MergeResult,
} from './merge.js'
export {
  branchCapabilities,
  canPropose,
  capabilitiesFor,
  mergeAllowed,
  type EditMode,
} from './policy.js'
export {
  MemoryProposals,
  type ProposalFilesPort,
  type ProposalStore,
  type StoredProposal,
} from './port.js'
export {
  decodeProposalFile,
  encodeProposalFile,
  isProposalPath,
  PROPOSAL_FORMAT,
  PROPOSAL_FORMAT_VERSION,
  PROPOSAL_TAG,
  ProposalFormatError,
  proposalPath,
} from './codec.js'
export { branchFromSource, ProposalFiles, proposalFromFiles, readProposalFiles } from './files.js'
