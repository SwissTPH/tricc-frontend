import type { ProjectDocument } from '../document/doc.js'
import type { Project } from '../model/types.js'
import { elementsOf, type ElementValue } from '../changes/elements.js'
import { canonicalJson, type ElementChange } from '../changes/element-changes.js'
import { isLayoutKey, type ElementKey } from '../changes/keys.js'
import { validateProject } from '../validate/project.js'
import type { Issue } from '../validate/types.js'
import type { AuditRecorder } from '../audit/recorder.js'
import type { AuditEntry } from '../audit/types.js'
import {
  applyElementWrites,
  UnsupportedElementChange,
  type ElementWrite,
} from './apply-elements.js'
import * as Y from 'yjs'
import { forkDocument, toBase64, type ProposalBranch } from './branch.js'
import { writeDiff } from './write-diff.js'
import type { Proposal, ProposalAuthor, ProposalSource } from './types.js'

/**
 * One element of a proposal against the guideline as it is now (§3):
 * - `take`: the guideline still has the base value; the proposal's value is written;
 * - `same`: the guideline already has the proposal's value;
 * - `kept`: a layout change the guideline made too; the guideline's layout stays;
 * - `conflict`: both changed it differently; someone picks;
 * - `unsupported`: no mutation can write it yet; the merge is refused.
 */
export interface MergeItem {
  key: ElementKey
  change: ElementChange
  /** The value in the guideline now. */
  main: ElementValue | undefined
  state: 'take' | 'same' | 'kept' | 'conflict' | 'unsupported'
  reason?: string
}

/** For each conflict, which side wins. */
export type MergeChoices = Record<ElementKey, 'proposal' | 'main'>

export interface MergePlan {
  items: MergeItem[]
  /** Conflicts without a choice yet. */
  open: MergeItem[]
  /** The guideline as the merge would leave it, when it can be computed. */
  preview?: Project
  /** Problems the merge adds over the guideline as it is now. */
  addedIssues: Issue[]
  /** Why the merge cannot go ahead now, if it cannot. */
  blocked?: string
}

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b)

/**
 * Compare a proposal with the guideline as it is now, element by element (base, main,
 * proposal), and try the result on a fork: what Merge would do, without doing it.
 */
export function planMerge(
  main: ProjectDocument,
  source: ProposalSource,
  choices: MergeChoices = {},
): MergePlan {
  const project = main.snapshot()
  const now = elementsOf(project)
  const items: MergeItem[] = source.changes.map((change) => {
    const m = now.get(change.key)
    const b = change.before
    const p = change.after
    const item: MergeItem = { key: change.key, change, main: m, state: 'take' }
    // A concept whose code changed: the old code must still be as it was.
    const renamedFrom = change.renamedFrom
    if (renamedFrom && !same(now.get(renamedFrom), b) && now.get(renamedFrom) !== undefined) {
      item.state = 'conflict'
      return item
    }
    if (same(m, p)) item.state = 'same'
    else if (same(m, renamedFrom ? undefined : b)) item.state = 'take'
    else if (isLayoutKey(change.key)) item.state = 'kept'
    else item.state = 'conflict'
    return item
  })
  const open = items.filter((i) => i.state === 'conflict' && !choices[i.key])
  const plan: MergePlan = { items, open, addedIssues: [] }

  let writes: ElementWrite[]
  try {
    writes = writesOf(items, choices)
    plan.preview = applyElementWrites(project, writes, source.blobs)
  } catch (e) {
    markUnsupported(plan, e)
    return plan
  }
  // The real writes, on a fork: what Merge will run on the guideline.
  const fork = forkDocument(main)
  try {
    fork.transact((tx) => writeDiff(tx, project, plan.preview!))
  } catch (e) {
    markUnsupported(plan, e)
  }
  const after = fork.snapshot()
  fork.destroy()
  plan.preview = after
  plan.addedIssues = addedIssues(validateProject(project), validateProject(after))
  if (!plan.blocked && open.length > 0)
    plan.blocked = `${open.length} conflict${open.length === 1 ? '' : 's'} to decide.`
  return plan
}

function markUnsupported(plan: MergePlan, e: unknown): void {
  if (e instanceof UnsupportedElementChange) {
    const item = plan.items.find((i) => i.key === e.key)
    if (item) {
      item.state = 'unsupported'
      item.reason = e.message
    }
    plan.blocked = e.message
  } else {
    plan.blocked = e instanceof Error ? e.message : String(e)
  }
}

function writesOf(items: MergeItem[], choices: MergeChoices): ElementWrite[] {
  const writes: ElementWrite[] = []
  for (const item of items) {
    const take =
      item.state === 'take' || (item.state === 'conflict' && choices[item.key] === 'proposal')
    if (!take) continue
    writes.push({ key: item.key, value: item.change.after })
    if (item.change.renamedFrom) writes.push({ key: item.change.renamedFrom, value: undefined })
  }
  return writes
}

function issueKey(i: Issue): string {
  return `${i.rule}|${i.severity}|${canonicalJson(i.location)}|${i.message}`
}

/** Issues in `after` that `before` did not have. */
export function addedIssues(before: Issue[], after: Issue[]): Issue[] {
  const known = new Set(before.map(issueKey))
  return after.filter((i) => !known.has(issueKey(i)))
}

export interface MergeResult {
  ok: boolean
  plan: MergePlan
  /** The audit entry written for the merge, when a recorder was given and something changed. */
  entry?: AuditEntry
}

/**
 * Merge a proposal into the guideline (§3). Planned again against the guideline as it is right
 * now; refused while a conflict has no choice or a change cannot be written. Otherwise one
 * transaction (one undo step) writes it through `Mutations`. With a recorder, the author's own
 * pending changes are logged first, then the merge as one entry naming the proposal.
 */
export function applyMerge(
  main: ProjectDocument,
  source: ProposalSource,
  choices: MergeChoices,
  opts: {
    proposal?: Pick<Proposal, 'id' | 'title' | 'authors'>
    approvals?: AuditEntry['approvals']
    note?: string
    recorder?: AuditRecorder
  } = {},
): MergeResult {
  const plan = planMerge(main, source, choices)
  if (plan.blocked || !plan.preview) return { ok: false, plan }
  opts.recorder?.record()
  const before = main.snapshot()
  main.undo.breakGesture()
  main.transact((tx) => writeDiff(tx, before, plan.preview!))
  main.undo.breakGesture()
  const entry = opts.recorder?.record(opts.note, {
    ...(opts.proposal
      ? {
          proposal: {
            id: opts.proposal.id,
            title: opts.proposal.title,
            authors: opts.proposal.authors,
          },
        }
      : {}),
    ...(opts.approvals ? { approvals: opts.approvals } : {}),
  })
  return { ok: true, plan, ...(entry ? { entry } : {}) }
}

/** The proposal after a merge: status, who merged it and the audit entry. */
export function markMerged(proposal: Proposal, by: ProposalAuthor, entry?: AuditEntry): Proposal {
  const at = new Date().toISOString()
  return {
    ...proposal,
    status: 'merged',
    updatedAt: at,
    merged: { at, by, ...(entry ? { auditEntry: entry.id } : {}) },
  }
}

/**
 * The proposal again, on the guideline as it is now (§3): a new branch from current main with
 * the proposal's values written (conflicts as chosen, the proposal's side by default).
 */
export function rebase(
  main: ProjectDocument,
  branch: Pick<ProposalBranch, 'proposal'>,
  source: ProposalSource,
  choices: MergeChoices = {},
): ProposalBranch & { plan: MergePlan } {
  const all: MergeChoices = { ...choices }
  for (const c of source.changes) all[c.key] ??= 'proposal'
  const plan = planMerge(main, source, all)
  const document = forkDocument(main)
  const base = main.snapshot()
  if (plan.preview && !plan.items.some((i) => i.state === 'unsupported')) {
    const preview = plan.preview
    document.transact((tx) => writeDiff(tx, base, preview))
  }
  return {
    proposal: {
      ...branch.proposal,
      base: toBase64(Y.encodeStateVector(main.doc)),
      updatedAt: new Date().toISOString(),
    },
    document,
    base,
    plan,
  }
}
