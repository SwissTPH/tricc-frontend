import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  branchSource,
  elementKindName,
  elementLabel,
  elementOf,
  isLayoutKey,
  mergeAllowed,
  planMerge,
  type MergeChoices,
  type MergeItem,
  type Project,
  type Proposal,
  type ProposalBranch,
} from '@tricc/core'
import { Button } from '../components/ui/button.js'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs.js'
import { useCanPropose, useCapability, useMainProject, useRuntime } from '../runtime/context.js'
import { SideBySide } from '../audit/SideBySide.js'
import { ActivityDiff } from './ActivityDiff.js'
import { ConflictEditor } from './ConflictEditor.js'
import { editableFields } from './conflict-fields.js'
import { useProposals } from './context.js'
import { targetOf } from './targets.js'

/** Offer a text file to save, as Export does. */
function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/** A picked file's text (`Blob.text` where there is one, else a FileReader). */
function readText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('The file cannot be read.'))
    reader.readAsText(file)
  })
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function Modal({
  label,
  testId,
  wide,
  className,
  onClose,
  children,
}: {
  label: string
  testId: string
  wide?: boolean
  className?: string
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div
      className="tricc-library-modal"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className={`tricc-discussion-panel tricc-proposal-panel${wide ? ' tricc-proposal-panel--wide' : ''}${className ? ` ${className}` : ''}`}
        data-testid={testId}
        role="dialog"
        aria-label={label}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}

const STATUS_WORD = { open: 'Open', merged: 'Merged', discarded: 'Discarded' } as const

function authorsText(p: Proposal): string {
  return p.authors.map((a) => (a.model ? `${a.name} (${a.model})` : a.name)).join(', ')
}

/**
 * The top-bar Proposals button (open count), and while a proposal is open the band that says so,
 * with Review and the way back to the guideline (feature/20261213-proposed-changes.md §5).
 */
export function ProposalsButton() {
  const proposals = useProposals()
  const canRead = useCapability('project.read')
  const [listOpen, setListOpen] = useState(false)
  // In the provider, so a host can open a review too (a link to a proposal, a notification).
  const { reviewing, review: setReviewing } = proposals
  if (!proposals.available || !canRead) return null
  const openCount = proposals.proposals.filter((p) => p.status === 'open').length
  const active = proposals.active
  return (
    <>
      {active && (
        <span className="tricc-proposal-band" data-testid="proposal-band" role="status">
          Proposing: <strong>{active.title}</strong>
          {proposals.returnTo?.id === active.id && (
            <button
              type="button"
              data-testid="proposal-band-back-to-review"
              onClick={() => void proposals.backToReview()}
            >
              Back to the review
            </button>
          )}
          <button
            type="button"
            data-testid="proposal-band-review"
            onClick={() => setReviewing(active.id)}
          >
            Review
          </button>
          <button
            type="button"
            data-testid="proposal-band-leave"
            onClick={() => void proposals.leave()}
          >
            Back to the guideline
          </button>
        </span>
      )}
      <button
        type="button"
        className="tricc-discuss-button"
        data-testid="proposals-button"
        onClick={() => {
          setListOpen(true)
          // What the server has now: someone else (an assistant, a colleague) may have added one.
          void proposals.sync()
        }}
      >
        Proposals{openCount > 0 ? ` (${openCount})` : ''}
      </button>
      {listOpen && (
        <ProposalsDialog
          onClose={() => setListOpen(false)}
          onReview={(id) => {
            setListOpen(false)
            setReviewing(id)
          }}
        />
      )}
      {reviewing && <ProposalReview id={reviewing} onClose={() => setReviewing(undefined)} />}
    </>
  )
}

/** Every proposal of the project, New proposal and Import. */
export function ProposalsDialog({
  onClose,
  onReview,
}: {
  onClose: () => void
  onReview: (id: string) => void
}) {
  const proposals = useProposals()
  const canPropose = useCanPropose()
  const [creating, setCreating] = useState(false)
  const [tag, setTag] = useState('')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const run = (fn: () => Promise<unknown>) => {
    setError(undefined)
    fn().catch((e) => setError(errorText(e)))
  }
  const closed = proposals.proposals.filter((p) => p.status !== 'open')
  return (
    <Modal label="Proposals" testId="proposals-dialog" onClose={onClose}>
      <header>
        <h2>Proposals</h2>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </header>
      <p className="tricc-proposal-panel__hint">
        A proposal is a set of changes kept aside: the guideline does not change until someone
        merges it.
      </p>
      {error && (
        <p className="tricc-proposal-panel__error" role="alert" data-testid="proposals-error">
          {error}
        </p>
      )}
      {canPropose && (
        <div className="tricc-proposal-panel__tools">
          <Button
            type="button"
            size="sm"
            data-testid="proposal-new"
            onClick={() => setCreating((c) => !c)}
          >
            New proposal
          </Button>
          <label className="tricc-proposal-panel__import">
            Import…
            <input
              type="file"
              accept=".json,application/json"
              data-testid="proposal-import"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) run(async () => proposals.importFile(await readText(file)))
              }}
            />
          </label>
          {closed.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="proposal-remove-closed"
              onClick={() => run(proposals.removeClosed)}
            >
              Delete closed ({closed.length})
            </Button>
          )}
        </div>
      )}
      {creating && (
        <form
          className="tricc-proposal-panel__new"
          data-testid="proposal-new-form"
          onSubmit={(event) => {
            event.preventDefault()
            run(async () => {
              await proposals.start({ tag, title, summary })
              onClose()
            })
          }}
        >
          <label>
            Tag
            <input
              autoFocus
              data-testid="proposal-tag"
              value={tag}
              placeholder="weight-in-kg"
              onChange={(event) => setTag(event.target.value)}
            />
          </label>
          <label>
            Title
            <input
              data-testid="proposal-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            Explanation
            <textarea
              data-testid="proposal-summary"
              rows={2}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
            />
          </label>
          <Button type="submit" size="sm" data-testid="proposal-start">
            Start proposing
          </Button>
        </form>
      )}
      {proposals.unreadable.map((u) => (
        <p key={u.path} className="tricc-proposal-panel__error" data-testid="proposal-unreadable">
          {u.path} cannot be read: {u.reason}
        </p>
      ))}
      {proposals.proposals.length === 0 ? (
        <p data-testid="proposals-empty">No proposals yet.</p>
      ) : (
        <ul className="tricc-proposal-list">
          {proposals.proposals.map((p) => (
            <li key={p.id} data-testid="proposal-row" data-status={p.status}>
              <div className="tricc-proposal-list__head">
                <strong>{p.title}</strong> <code>{p.tag}</code>{' '}
                <span className={`tricc-proposal-status tricc-proposal-status--${p.status}`}>
                  {STATUS_WORD[p.status]}
                </span>
                {proposals.active?.id === p.id && <em> (editing)</em>}
              </div>
              {proposals.changedElsewhere.includes(p.id) && (
                <p className="tricc-proposal-panel__error" data-testid="proposal-changed-elsewhere">
                  Changed elsewhere since your last edits here, which are not saved yet.{' '}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="proposal-reload"
                    onClick={() => run(() => proposals.reload(p.id))}
                  >
                    Reload it
                  </Button>
                </p>
              )}
              {p.summary && <p>{p.summary}</p>}
              <p className="tricc-proposal-list__meta">
                {authorsText(p)} · {new Date(p.updatedAt).toLocaleString()}
              </p>
              <div className="tricc-proposal-list__actions">
                {p.status === 'open' && canPropose && proposals.active?.id !== p.id && (
                  <Button
                    type="button"
                    size="sm"
                    data-testid="proposal-open"
                    onClick={() =>
                      run(async () => {
                        await proposals.open(p.id)
                        onClose()
                      })
                    }
                  >
                    Edit proposal
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="proposal-review"
                  onClick={() => onReview(p.id)}
                >
                  Review
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="proposal-download"
                  onClick={() =>
                    run(async () => {
                      const file = await proposals.fileOf(p.id)
                      downloadText(file.name, file.text)
                    })
                  }
                >
                  Download
                </Button>
                {p.status !== 'open' && canPropose && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="proposal-delete"
                    onClick={() => run(() => proposals.remove(p.id))}
                  >
                    Delete
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

const STATE_WORD: Record<MergeItem['state'], string> = {
  take: 'will be merged',
  same: 'already in the guideline',
  kept: 'guideline layout kept',
  conflict: 'conflict',
  unsupported: 'cannot be merged yet',
}

/** Which part of the guideline an element belongs to, for grouping the review. */
function groupOf(key: string, project: Project, lang: string): { id: string; label: string } {
  const k = elementOf(key)
  const activity = /^activity:([^/]+)/.exec(k)?.[1]
  if (activity)
    return {
      id: `activity:${activity}`,
      label: elementLabel(project, `activity:${activity}`, lang),
    }
  const system = /^(?:codesystem:|concept:)([^#]+)/.exec(k)?.[1]
  if (system) {
    const title = project.codeSystems[system]?.title
    return { id: `codesystem:${system}`, label: `Dictionary ${title ?? system}` }
  }
  if (k.startsWith('table:')) return { id: 'tables', label: 'Decision tables' }
  const library = /^library:([^#]+)/.exec(k)?.[1]
  if (library) return { id: `library:${library}`, label: `Library ${library}` }
  if (k.startsWith('image:')) return { id: 'images', label: 'Pictures' }
  if (k.startsWith('intervention:')) return { id: 'interventions', label: 'Interventions' }
  return { id: 'project', label: 'Project' }
}

type ReviewTab = 'proposal' | 'changes' | 'problems'

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/**
 * Review a proposal against the guideline as it is now (§3, §5): what it adds, changes and
 * removes, grouped; each item side by side; conflicts with a pick; the problems the merge would
 * add; Merge with a note, Discard, Download. Three tabs: the proposal, its changes and the
 * problems the merge would add; the note and the buttons stay below them (RFC #167).
 */
export function ProposalReview({ id, onClose }: { id: string; onClose: () => void }) {
  const proposals = useProposals()
  const runtime = useRuntime()
  const main = useMainProject().document
  const canMerge = useCapability('project.write')
  const canPropose = useCanPropose()
  /** How the review was left for "Open in the proposal", when it comes back to it. */
  const resume = proposals.resume?.id === id ? proposals.resume : undefined
  const [branch, setBranch] = useState<ProposalBranch | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [choices, setChoices] = useState<MergeChoices>({})
  /** The items picked for a partial merge; undefined: merge everything. */
  const [picked, setPicked] = useState<Set<string> | undefined>(undefined)
  const [selected, setSelected] = useState<string | undefined>(resume?.selected)
  /**
   * Display only conflicts (feature/20261226-merge-conflicts.md). Set with the first plan (ticked
   * when a conflict waits for a choice), then the author's.
   */
  const [onlyConflicts, setOnlyConflicts] = useState<boolean | undefined>(resume?.onlyConflicts)
  /** The conflict whose proposal side is being edited in place. */
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [mainVersion, setMainVersion] = useState(0)
  const [branchVersion, setBranchVersion] = useState(0)
  /** Set once the first plan is there (Changes when a conflict waits for a choice); kept after. */
  const [tab, setTab] = useState<ReviewTab | undefined>(resume?.tab)

  useEffect(() => {
    let live = true
    proposals.load(id).then(
      (b) => live && setBranch(b),
      (e) => live && setError(errorText(e)),
    )
    return () => {
      live = false
    }
  }, [id, proposals])
  useEffect(() => main.subscribe(() => setMainVersion((v) => v + 1)), [main])
  useEffect(() => branch?.document.subscribe(() => setBranchVersion((v) => v + 1)), [branch])

  const proposal = proposals.proposals.find((p) => p.id === id) ?? branch?.proposal
  const plan = useMemo(
    () =>
      branch
        ? planMerge(main, branchSource(branch), choices, picked ? { only: picked } : {})
        : undefined,
    // The versions stand for edits of either document since the last plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [branch, choices, main, mainVersion, branchVersion, picked],
  )
  const project = main.snapshot()
  const lang = project.languages.default
  const labelsFrom = plan?.preview ?? project

  const groups = useMemo(() => {
    const out = new Map<
      string,
      { id: string; label: string; items: MergeItem[]; layout: MergeItem[] }
    >()
    for (const item of plan?.items ?? []) {
      const g = groupOf(item.key, labelsFrom, lang)
      const entry = out.get(g.id) ?? { id: g.id, label: g.label, items: [], layout: [] }
      ;(isLayoutKey(item.key) ? entry.layout : entry.items).push(item)
      out.set(g.id, entry)
    }
    return [...out.values()]
  }, [labelsFrom, lang, plan])

  const allowed = proposal
    ? mergeAllowed(proposal, { capabilities: runtime.identity.capabilities() })
    : undefined
  const item = plan?.items.find((i) => i.key === selected)
  const undecided = plan?.items.filter((i) => i.state === 'conflict' && !choices[i.key]).length ?? 0
  if (plan && tab === undefined) setTab(undecided > 0 ? 'changes' : 'proposal')
  if (plan && onlyConflicts === undefined) setOnlyConflicts(undecided > 0)
  const conflictCount = plan?.items.filter((i) => i.state === 'conflict').length ?? 0
  const isConflict = (i: MergeItem) => i.state === 'conflict'
  const shownGroups = onlyConflicts
    ? groups
        .map((g) => ({
          ...g,
          items: g.items.filter(isConflict),
          layout: g.layout.filter(isConflict),
        }))
        .filter((g) => g.items.length + g.layout.length > 0)
    : groups
  /** Resolving in place edits the proposal: open, and the reviewer may edit proposals. */
  const canResolve = proposal?.status === 'open' && canPropose
  const blockedReason = plan?.blocked ?? (allowed && !allowed.ok ? allowed.reason : undefined)
  const title = proposal ? `Review: ${proposal.title}` : 'Review'

  const togglePick = (key: string) =>
    setPicked((p) => {
      const next = new Set(p)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const included = plan?.items.filter((i) => i.included).length ?? 0
  const activityOf = (key: string) => /^activity:([^/#]+)/.exec(key)?.[1]
  const elementIdOf = (key: string) => /\/(?:node|edge|group|comment):([^#]+)/.exec(key)?.[1]
  const branchProject = branch?.document.snapshot()

  const resolveInPlace = async (key: string, value: unknown) => {
    const next = await proposals.resolve(id, key, value)
    setBranch(next)
    setEditing(undefined)
    setChoices(({ [key]: _gone, ...rest }) => rest)
  }

  const openInProposal = (key: string) => {
    setError(undefined)
    proposals
      .openAt(id, key, {
        selected: key,
        onlyConflicts: onlyConflicts ?? false,
        tab: tab ?? 'changes',
      })
      .catch((e) => setError(errorText(e)))
  }

  const merge = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const result = await proposals.merge(id, choices, note.trim() || undefined, picked)
      if (result.ok) onClose()
      else setError(result.plan.blocked ?? 'The proposal cannot be merged.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      label={title}
      testId="proposal-review-panel"
      wide
      className="tricc-proposal-panel--review"
      onClose={onClose}
    >
      <header>
        <h2>{title}</h2>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </header>
      {error && (
        <p className="tricc-proposal-panel__error" role="alert" data-testid="review-error">
          {error}
        </p>
      )}
      {!plan ? (
        !error && <p>Loading…</p>
      ) : (
        <Tabs
          className="tricc-proposal-review-tabs"
          value={tab ?? 'proposal'}
          onValueChange={(v) => setTab(v as ReviewTab)}
        >
          <div className="tricc-proposal-review-tabs__bar">
            <TabsList>
              <TabsTrigger value="proposal" data-testid="review-tab-proposal">
                Proposal
              </TabsTrigger>
              <TabsTrigger value="changes" data-testid="review-tab-changes">
                Changes ({plan.items.length}
                {undecided > 0 ? ` · ${plural(undecided, 'conflict')}` : ''})
              </TabsTrigger>
              <TabsTrigger
                value="problems"
                data-testid="review-tab-problems"
                data-severity={
                  plan.addedIssues.some((i) => i.severity === 'error') ? 'error' : undefined
                }
              >
                Problems ({plan.addedIssues.length})
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent
            value="proposal"
            className="tricc-proposal-review-tabs__proposal"
            data-testid="review-proposal"
          >
            {proposal && (
              <dl className="tricc-proposal-review__facts">
                <dt>Authors</dt>
                <dd>{authorsText(proposal)}</dd>
                <dt>Status</dt>
                <dd>{STATUS_WORD[proposal.status]}</dd>
                {proposal.summary && (
                  <>
                    <dt>Summary</dt>
                    <dd>{proposal.summary}</dd>
                  </>
                )}
                <dt>Created</dt>
                <dd>{new Date(proposal.createdAt).toLocaleString()}</dd>
                <dt>Updated</dt>
                <dd>{new Date(proposal.updatedAt).toLocaleString()}</dd>
              </dl>
            )}
            <dl className="tricc-proposal-review__facts" data-testid="review-counts">
              <dt>Items</dt>
              <dd data-testid="review-count-items">{plan.items.length}</dd>
              <dt>Conflicts to decide</dt>
              <dd data-testid="review-count-conflicts">{undecided}</dd>
              <dt>Problems</dt>
              <dd data-testid="review-count-problems">{plan.addedIssues.length}</dd>
              {blockedReason && (
                <>
                  <dt>Merge</dt>
                  <dd data-testid="review-blocked">{blockedReason}</dd>
                </>
              )}
            </dl>
          </TabsContent>
          <TabsContent value="changes" className="tricc-proposal-review-tabs__changes">
            {plan.items.length === 0 ? (
              <p data-testid="review-empty">The proposal changes nothing yet.</p>
            ) : (
              <div className="tricc-proposal-review">
                <div className="tricc-proposal-review__list" data-testid="review-items">
                  <label className="tricc-proposal-review__picking">
                    <input
                      type="checkbox"
                      data-testid="review-only-conflicts"
                      checked={onlyConflicts ?? false}
                      onChange={(event) => setOnlyConflicts(event.target.checked)}
                    />{' '}
                    Display only conflicts ({conflictCount})
                  </label>
                  {proposal?.status === 'open' && canMerge && (
                    <label className="tricc-proposal-review__picking">
                      <input
                        type="checkbox"
                        data-testid="review-pick-items"
                        checked={picked !== undefined}
                        onChange={(event) =>
                          setPicked(event.target.checked ? new Set() : undefined)
                        }
                      />{' '}
                      Merge only some items
                    </label>
                  )}
                  {onlyConflicts && shownGroups.length === 0 && (
                    <p data-testid="review-no-conflicts">No conflicts left.</p>
                  )}
                  {shownGroups.map((g) => (
                    <section key={g.id}>
                      <h3>{g.label}</h3>
                      <ul>
                        {g.items.map((i) => (
                          <ReviewRow
                            key={i.key}
                            item={i}
                            project={labelsFrom}
                            lang={lang}
                            selected={selected === i.key}
                            choice={choices[i.key]}
                            onSelect={() => setSelected(i.key)}
                            picking={picked !== undefined}
                            checked={picked?.has(i.key) ?? false}
                            onToggle={() => togglePick(i.key)}
                          />
                        ))}
                      </ul>
                      {g.layout.length > 0 && (
                        <details>
                          <summary>Layout changes ({g.layout.length})</summary>
                          <ul>
                            {g.layout.map((i) => (
                              <ReviewRow
                                key={i.key}
                                item={i}
                                project={labelsFrom}
                                lang={lang}
                                selected={selected === i.key}
                                choice={choices[i.key]}
                                onSelect={() => setSelected(i.key)}
                                picking={picked !== undefined}
                                checked={picked?.has(i.key) ?? false}
                                onToggle={() => togglePick(i.key)}
                              />
                            ))}
                          </ul>
                        </details>
                      )}
                    </section>
                  ))}
                </div>
                <div className="tricc-proposal-review__detail" data-testid="review-detail">
                  {item ? (
                    <>
                      <h3>
                        {elementKindName(item.key)}{' '}
                        {elementLabel(
                          labelsFrom,
                          item.key,
                          lang,
                          item.change.after ?? item.change.before,
                        )}
                      </h3>
                      {item.reason && <p className="tricc-proposal-panel__error">{item.reason}</p>}
                      {item.state === 'conflict' && (
                        <fieldset
                          className="tricc-proposal-review__pick"
                          data-testid="conflict-pick"
                        >
                          <legend>Someone changed this in the guideline too. Keep which?</legend>
                          <label>
                            <input
                              type="radio"
                              name={`pick-${item.key}`}
                              data-testid="pick-main"
                              checked={choices[item.key] === 'main'}
                              onChange={() => setChoices({ ...choices, [item.key]: 'main' })}
                            />{' '}
                            The guideline as it is now
                          </label>
                          <label>
                            <input
                              type="radio"
                              name={`pick-${item.key}`}
                              data-testid="pick-proposal"
                              checked={choices[item.key] === 'proposal'}
                              onChange={() => setChoices({ ...choices, [item.key]: 'proposal' })}
                            />{' '}
                            The proposal
                          </label>
                          {canResolve && editing !== item.key && (
                            <div className="tricc-proposal-review__resolve">
                              {item.change.after !== undefined &&
                                !item.change.renamedFrom &&
                                editableFields(item.change.after, item.main, lang).length > 0 && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    data-testid="conflict-edit"
                                    onClick={() => setEditing(item.key)}
                                  >
                                    Edit the proposal's value
                                  </Button>
                                )}
                              {targetOf(item.key) && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  data-testid="conflict-open"
                                  onClick={() => openInProposal(item.key)}
                                >
                                  Open in the proposal
                                </Button>
                              )}
                            </div>
                          )}
                        </fieldset>
                      )}
                      {activityOf(item.key) && (
                        <ActivityDiff
                          before={project.activities[activityOf(item.key)!]}
                          after={branchProject?.activities[activityOf(item.key)!]}
                          {...(elementIdOf(item.key) ? { focus: elementIdOf(item.key)! } : {})}
                          lang={lang}
                        />
                      )}
                      {canResolve && editing === item.key && item.state === 'conflict' ? (
                        <ConflictEditor
                          key={item.key}
                          proposal={item.change.after}
                          main={item.main}
                          lang={lang}
                          onSave={(value) => resolveInPlace(item.key, value)}
                          onCancel={() => setEditing(undefined)}
                        />
                      ) : (
                        <SideBySide
                          before={item.main}
                          after={item.change.after}
                          labels={['Guideline now', 'With the proposal']}
                          testId="review-side-by-side"
                        />
                      )}
                    </>
                  ) : (
                    <p>Pick an item to see it side by side.</p>
                  )}
                </div>
              </div>
            )}
          </TabsContent>
          <TabsContent value="problems" className="tricc-proposal-review-tabs__problems">
            {plan.addedIssues.length > 0 ? (
              <div className="tricc-proposal-review__issues" data-testid="review-issues">
                <h3>Problems the merge would add</h3>
                <ul>
                  {plan.addedIssues.map((issue, i) => (
                    <li key={i} data-severity={issue.severity}>
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p data-testid="review-no-issues">The merge adds no problems.</p>
            )}
          </TabsContent>
        </Tabs>
      )}
      {proposal?.status === 'open' && canMerge && plan && (
        <footer className="tricc-proposal-review__actions">
          <textarea
            data-testid="merge-note"
            rows={2}
            placeholder="Note for the audit log (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          {blockedReason && <p data-testid="merge-blocked">{blockedReason}</p>}
          <Button
            type="button"
            size="sm"
            data-testid="proposal-merge"
            disabled={busy || !!plan.blocked || !allowed?.ok || plan.items.length === 0}
            onClick={() => void merge()}
          >
            {picked ? `Merge selected (${included})` : 'Merge'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="proposal-discard"
            disabled={busy}
            onClick={() => void proposals.discard(id).then(onClose, (e) => setError(errorText(e)))}
          >
            Discard
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="review-download"
            onClick={() =>
              void proposals.fileOf(id).then(
                (f) => downloadText(f.name, f.text),
                (e) => setError(errorText(e)),
              )
            }
          >
            Download
          </Button>
        </footer>
      )}
    </Modal>
  )
}

function ReviewRow({
  item,
  project,
  lang,
  selected,
  choice,
  onSelect,
  picking,
  checked,
  onToggle,
}: {
  item: MergeItem
  project: Project
  lang: string
  selected: boolean
  choice: 'main' | 'proposal' | undefined
  onSelect: () => void
  /** Partial merge: a box to pick the item; items it needs come along (shown as included). */
  picking: boolean
  checked: boolean
  onToggle: () => void
}) {
  const c = item.change
  return (
    <li
      data-testid="review-item"
      data-state={item.state}
      data-key={item.key}
      data-included={item.included}
      className="tricc-proposal-review__row"
    >
      {picking && (
        <input
          type="checkbox"
          data-testid="review-pick"
          aria-label="Merge this item"
          checked={checked || item.included}
          title={item.included && !checked ? 'Needed by a picked item' : undefined}
          onChange={onToggle}
        />
      )}
      <button
        type="button"
        className="tricc-proposal-review__item"
        aria-pressed={selected}
        onClick={onSelect}
      >
        <span>
          <strong>{elementKindName(item.key)}</strong>{' '}
          {elementLabel(project, item.key, lang, c.after ?? c.before)}
        </span>
        <span className={`tricc-audit-history__status tricc-audit-history__status--${c.status}`}>
          {c.status}
        </span>
        <span className={`tricc-proposal-state tricc-proposal-state--${item.state}`}>
          {item.state === 'conflict' && choice
            ? choice === 'main'
              ? 'keep the guideline'
              : 'take the proposal'
            : STATE_WORD[item.state]}
        </span>
      </button>
    </li>
  )
}
