import type { ProjectDocument } from '../document/doc.js'
import type { Project } from '../model/types.js'
import { elementsOf, type ElementValue } from '../changes/elements.js'
import { canonicalJson, type ElementChange } from '../changes/element-changes.js'
import { elementOf, isLayoutKey, type ElementKey } from '../changes/keys.js'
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
import { branchSource, forkDocument, toBase64, type ProposalBranch } from './branch.js'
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
  /** Part of this merge. False for an item left out of a partial merge (phase 3). */
  included: boolean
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
  opts: {
    /**
     * Merge only these items, each with the items it needs (`mergeGroups`): a partial merge.
     * The rest stay in the proposal. Without it, every item.
     */
    only?: Iterable<ElementKey>
  } = {},
): MergePlan {
  const project = main.snapshot()
  const now = elementsOf(project)
  const only = opts.only ? withDependencies(source.changes, opts.only) : undefined
  const items: MergeItem[] = source.changes.map((change) => {
    const m = now.get(change.key)
    const b = change.before
    const p = change.after
    const item: MergeItem = {
      key: change.key,
      change,
      main: m,
      state: 'take',
      included: only ? only.has(change.key) : true,
    }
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
  const open = items.filter((i) => i.included && i.state === 'conflict' && !choices[i.key])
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
  if (!plan.blocked && only && !items.some((i) => i.included))
    plan.blocked = 'Pick at least one item to merge.'
  return plan
}

function markUnsupported(plan: MergePlan, e: unknown): void {
  if (e instanceof UnsupportedElementChange) {
    const item = plan.items.find((i) => i.key === e.key)
    // An item left out of a partial merge does not stop it.
    if (item && !item.included) return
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
      item.included &&
      (item.state === 'take' || (item.state === 'conflict' && choices[item.key] === 'proposal'))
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
    /** A partial merge: these items and what they need (see `planMerge`). */
    only?: Iterable<ElementKey>
  } = {},
): MergeResult {
  const plan = planMerge(main, source, choices, opts.only ? { only: opts.only } : {})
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

/**
 * Resolve one element of a proposal in place (feature/20261226-merge-conflicts.md): the branch
 * gets `value` for it, written through `Mutations` like any edit of the proposal (its undo, its
 * capability check), and the element's base becomes the guideline's value now, so the proposal
 * says "from the guideline as it is, to this". The guideline is not touched. Planned again, the
 * element is `same` when the value is the guideline's, else `take`: no longer a conflict.
 *
 * @throws UnsupportedElementChange when no mutation can write the value; nothing changes then.
 */
export function resolveInProposal(
  main: ProjectDocument,
  branch: ProposalBranch,
  key: ElementKey,
  value: ElementValue | undefined,
): ProposalBranch {
  const before = branch.document.snapshot()
  const blobs = branchSource(branch).blobs
  const after = applyElementWrites(before, [{ key, value }], blobs)
  branch.document.undo.breakGesture()
  branch.document.transact((tx) => writeDiff(tx, before, after, [key]))
  branch.document.undo.breakGesture()
  const now = elementsOf(main.snapshot()).get(key)
  let base = branch.base
  try {
    base = applyElementWrites(branch.base, [{ key, value: now }], blobs)
  } catch {
    // The base cannot hold the guideline's value (its container is not there): the element stays
    // a conflict, decided with the two choices.
  }
  return { ...branch, base }
}

/**
 * The items of a proposal that go together in a partial merge (feature/20261213-proposed-changes.md
 * phase 3), so a merge of some of them still leaves a guideline the editor can open:
 * - an element's content and its layout;
 * - a link with a node it connects that the proposal adds (or removes);
 * - an activity or dictionary the proposal adds or removes, with everything in it;
 * - a library's header with its entries when the library is new or removed.
 * Each group lists its keys in the proposal's order; groups follow the first key of each.
 */
export function mergeGroups(changes: readonly ElementChange[]): ElementKey[][] {
  const parent = new Map<ElementKey, ElementKey>()
  const find = (k: ElementKey): ElementKey => {
    let r = k
    while (parent.get(r) !== r) r = parent.get(r)!
    parent.set(k, r)
    return r
  }
  const union = (a: ElementKey, b: ElementKey) => {
    if (!parent.has(a) || !parent.has(b)) return
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(rb, ra)
  }
  for (const c of changes) parent.set(c.key, c.key)
  const byElement = new Map<string, ElementKey>()
  const whole: ElementKey[] = []
  for (const c of changes) {
    const el = elementOf(c.key)
    const first = byElement.get(el)
    if (first) union(first, c.key)
    else byElement.set(el, c.key)
    if (
      c.status !== 'changed' &&
      !isLayoutKey(c.key) &&
      /^(activity:[^/]+|codesystem:.+|library:[^#]+)$/.test(el)
    )
      whole.push(c.key)
  }
  for (const c of changes) {
    const el = elementOf(c.key)
    // Inside an added or removed container.
    for (const w of whole) {
      const container = elementOf(w)
      const system = /^codesystem:(.+)$/.exec(container)?.[1]
      if (
        el !== container &&
        (el.startsWith(`${container}/`) ||
          el.startsWith(`${container}#`) ||
          (system !== undefined && el.startsWith(`concept:${system}#`)))
      )
        union(w, c.key)
    }
    // A link and the nodes it connects, when the proposal adds or removes them.
    const edge = /^activity:([^/]+)\/edge:/.exec(el)
    const value = (c.after ?? c.before) as { source?: string; target?: string } | undefined
    if (edge && value && !isLayoutKey(c.key)) {
      for (const end of [value.source, value.target]) {
        if (!end) continue
        const node = byElement.get(`activity:${edge[1]}/node:${end}`)
        const nodeChange = node ? changes.find((x) => x.key === node) : undefined
        if (node && nodeChange && nodeChange.status !== 'changed') union(node, c.key)
      }
    }
  }
  const groups = new Map<ElementKey, ElementKey[]>()
  for (const c of changes) {
    const r = find(c.key)
    const g = groups.get(r) ?? []
    g.push(c.key)
    groups.set(r, g)
  }
  return [...groups.values()]
}

/** The picked keys with every key in their groups. */
function withDependencies(
  changes: readonly ElementChange[],
  picked: Iterable<ElementKey>,
): Set<ElementKey> {
  const want = new Set(picked)
  const out = new Set<ElementKey>()
  for (const g of mergeGroups(changes))
    if (g.some((k) => want.has(k))) for (const k of g) out.add(k)
  return out
}
