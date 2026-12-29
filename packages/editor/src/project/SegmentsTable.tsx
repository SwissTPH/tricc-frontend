import { Fragment, useEffect, useMemo, useRef, useState, type Ref } from 'react'
import {
  activityKind,
  activityProcesses,
  buildForOutput,
  dispatchTargets,
  incompleteSegmentIssue,
  isDispatchTable,
  unknownBindingIssues,
  outputContexts,
  insertSegment,
  numberSegments,
  processChoices,
  resolve,
  type CustomProcess,
  type DecisionTable,
  type DispatchResolution,
  type Intervention,
  type Issue,
  type PreviewMessage,
  type Project,
  type SegmentEntry,
  type SegmentInput,
  segmentInputText,
} from '@tricc/core'
import { Button } from '../components/ui/button.js'
import { Icon } from '../theme/Icon.js'
import { BinIcon } from '../components/Dialog.js'
import { ArgumentForm, rowsFor } from '../blocks/ArgumentForm.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { useLang } from '../cql/lang.js'
import { useOpenTable } from '../cql/project-functions.js'
import { useMutate } from '../runtime/context.js'

/** The "New dispatch table…" choice of a row's table picker. */
const NEW_TABLE = '__new__'

/**
 * The input a new dispatch table starts with, bound to `OutputStrategy()` (tricc#207, 2026-12-27:
 * not "output", which reads like the table's output column).
 */
const OUTPUT_STRATEGY_INPUT = 'outputStrategy'
const OUTPUT_STRATEGY_BINDING = { [OUTPUT_STRATEGY_INPUT]: 'OutputStrategy()' }

/**
 * A new dispatch table for a segment row: `<activity>_dispatch` (a free table id), hit policy
 * `first`, one `outputStrategy` input, and one row that runs `activity` (`null`: nothing) for any
 * output.
 */
export function starterDispatchTable(
  project: Project,
  activity: string | undefined,
): DecisionTable {
  const base = `${(activity ?? 'segment').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^[^A-Za-z]+/, '') || 'segment'}_dispatch`
  const taken = project.decisionTables ?? {}
  let id = base
  for (let n = 2; id in taken; n++) id = `${base}_${n}`
  return {
    id,
    hitPolicy: 'first',
    inputs: [{ name: OUTPUT_STRATEGY_INPUT, type: 'string' }],
    outputs: [{ name: 'target', type: 'activity' }],
    rules: [['-', activity ?? 'null']],
  }
}

/**
 * The Segments table of an intervention (feature/20261224-segments-and-dispatch.md §3): one row
 * per `segments` entry, with its number (tricc_oo's: CPG processes in hundreds, custom processes
 * from `tricc.yaml` `processes`, + 1 per repeat), its process, the
 * activity it runs, and the values given to that activity's settings. A row is added, moved within
 * its process, or removed; the activity page does not change.
 *
 * A row runs an activity or a **dispatch** (phase 2): a decision table with an `activity` output
 * picks it. The table is shown under the row, read-only, each target with its Open button, with
 * Edit table and the bindings of its inputs. The **Output** picker previews one output with
 * tricc_oo's resolution (contract C1, C8): the rows each dispatch takes are highlighted, an on / off,
 * switch or inline segment is marked conditional (switch and inline also name their kind), and what
 * that output does not build (rows left out, activities whose applicability is false for it) is
 * dimmed.
 *
 * **Add segment** opens a draft row, held here and marked new (fix/20261226-segment-row-
 * incomplete.md): it is written only once it runs an activity or a dispatch table, so the project
 * never gets a row that runs nothing (`E_SEGMENT_ENTRY`). Escape, its bin or closing the dialog
 * drops it; one draft at a time. A row of the project that runs nothing (hand-edited, older
 * editor) is marked invalid on its row and keeps its pickers.
 */
export function SegmentsTable({
  intervention,
  project,
  readOnly,
  onChange,
  onOpen,
  startWithDraft = false,
}: {
  intervention: Intervention
  project: Project
  readOnly: boolean
  onChange: (segments: SegmentEntry[] | undefined) => void
  onOpen?: (activityId: string) => void
  /** Open with a draft row (segments turned on by Add segment, contract C5). */
  startWithDraft?: boolean
}) {
  const id = intervention.id
  const mutate = useMutate()
  const segments = intervention.segments ?? []
  const rows = numberSegments(segments, project)
  /** The row whose settings are open: follows its row when rows move or go (by identity). */
  const [argsOpen, setArgsOpen] = useState<number | null>(null)
  const [outputKey, setOutputKey] = useState('')
  /** The row being added, not in the project yet (null: none). */
  const [draft, setDraft] = useState<Draft | null>(startWithDraft ? { kind: 'activity' } : null)
  /** Bumped to move the focus to the draft row. */
  const [focusDraft, setFocusDraft] = useState(startWithDraft ? 1 : 0)
  const draftRow = useRef<HTMLTableRowElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focusDraft > 0) draftRow.current?.querySelector('select')?.focus()
  }, [focusDraft])
  /**
   * A dispatch row switched to Activity: it keeps its table until an activity is picked (so it is
   * never left with neither). Cleared by any write.
   */
  const [activityPending, setActivityPending] = useState<number | null>(null)
  const cells = useLang()?.parseTableCell
  const outputs = useMemo(() => outputContexts(project), [project])
  const output = outputs.find((o) => o.key === outputKey)
  const build = output && cells ? buildForOutput(project, intervention, output, cells) : undefined
  const dispatchTables = Object.values(project.decisionTables ?? {})
    .filter(isDispatchTable)
    .map((t) => t.id)
    .sort()
  /**
   * Write the rows (never `segments: []`, contract C5). `moved` maps each old row index to its new
   * one (undefined: removed), so the open settings stay on their row.
   */
  const set = (next: SegmentEntry[], moved: (index: number) => number | undefined = (i) => i) => {
    setArgsOpen((open) => (open === null ? null : (moved(open) ?? null)))
    setActivityPending(null)
    onChange(next.length > 0 ? next : undefined)
  }
  const addDraft = () => {
    setDraft((d) => d ?? { kind: 'activity' })
    setFocusDraft((n) => n + 1)
  }
  const discardDraft = () => {
    setDraft(null)
    addButton.current?.focus()
  }
  /** The draft runs something: write it where its process runs, and the draft is gone. */
  const commitDraft = (entry: SegmentEntry) => {
    const next = insertSegment(segments, entry, project)
    const at = next.indexOf(entry)
    setDraft(null)
    set(next, (i) => (i >= at ? i + 1 : i))
  }
  /** The draft runs a new dispatch table (that runs nothing yet): both written in one undo step. */
  const commitDraftWithNewTable = (process: string | undefined) => {
    const table = starterDispatchTable(project, undefined)
    const entry: SegmentEntry = {
      ...(process ? { process } : {}),
      dispatch: table.id,
      inputs: { ...OUTPUT_STRATEGY_BINDING },
    }
    const withTable = {
      ...project,
      decisionTables: { ...project.decisionTables, [table.id]: table },
    }
    const next = insertSegment(segments, entry, withTable)
    const at = next.indexOf(entry)
    setDraft(null)
    setArgsOpen((open) => (open === null ? null : open >= at ? open + 1 : open))
    setActivityPending(null)
    mutate((tx) => {
      tx.addDecisionTable(table)
      tx.updateIntervention({ ...intervention, segments: next })
    })
  }
  /**
   * Start a dispatch table for row `index` and run it there, in one undo step. The table has one
   * input, `outputStrategy`, bound to `OutputStrategy()`, and one row that runs the row's activity for every
   * output (or nothing when the row had none), so the segment runs as before until the table is
   * edited.
   */
  const addDispatchTable = (index: number, entry: SegmentEntry) => {
    const table = starterDispatchTable(project, entry.activity)
    const next: SegmentEntry = {
      ...entry,
      dispatch: table.id,
      inputs: { ...OUTPUT_STRATEGY_BINDING },
    }
    delete next.activity
    delete next.args
    setActivityPending(null)
    mutate((tx) => {
      tx.addDecisionTable(table)
      tx.updateIntervention({
        ...intervention,
        segments: segments.map((e, i) => (i === index ? next : e)),
      })
    })
  }
  const without = (index: number) => segments.filter((_, i) => i !== index)
  const remove = (index: number) =>
    set(without(index), (i) => (i === index ? undefined : i > index ? i - 1 : i))
  /** A changed row moves to where its process runs. */
  const replace = (index: number, entry: SegmentEntry, moves: boolean) => {
    if (!moves) return set(segments.map((e, i) => (i === index ? entry : e)))
    const next = insertSegment(without(index), entry, project)
    const at = next.indexOf(entry)
    set(next, (i) => {
      if (i === index) return at
      const rest = i > index ? i - 1 : i
      return rest >= at ? rest + 1 : rest
    })
  }
  /** The neighbour of `index` with the same process, `delta` away. */
  const sibling = (index: number, delta: -1 | 1): number | undefined => {
    const process = rows[index]?.process
    if (!process) return undefined
    for (let i = index + delta; i >= 0 && i < rows.length; i += delta)
      if (rows[i]!.process === process) return i
    return undefined
  }
  const swap = (a: number, b: number) => {
    const next = [...segments]
    ;[next[a], next[b]] = [next[b]!, next[a]!]
    set(next, (i) => (i === a ? b : i === b ? a : i))
  }

  return (
    <div className="tricc-segments" data-testid={`iv-segment-table-${id}`}>
      {rows.length > 0 && (
        <label className="tricc-segments__output">
          Preview for output{' '}
          <select
            data-testid={`segment-output-${id}`}
            value={outputKey}
            onChange={(e) => setOutputKey(e.target.value)}
          >
            <option value="">All outputs</option>
            {outputs.map((o) => (
              <option key={o.key} value={o.key}>
                {o.key}
              </option>
            ))}
          </select>
        </label>
      )}
      {build && build.dropped.length > 0 && (
        <p className="tricc-segments__dropped" data-testid={`segment-dropped-${id}`}>
          Not built for {build.output}: {build.dropped.join(', ')}
        </p>
      )}
      {rows.length === 0 && !(draft && !readOnly) ? (
        <p data-testid={`iv-no-segments-${id}`}>No segments yet.</p>
      ) : (
        <table className="tricc-segments__table">
          <thead>
            <tr>
              <th
                scope="col"
                title="The number tricc_oo gives the segment: the process's tens, + 1 per repeat"
              >
                #
              </th>
              <th scope="col">Process</th>
              <th scope="col">Runs</th>
              <th scope="col">Settings</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { entry, index } = row
              const key = `${id}-${index}`
              const target = entry.activity ? project.activities[entry.activity] : undefined
              const argRows = entry.activity && target ? rowsFor(project, entry.activity) : []
              const argCount = Object.keys(entry.args ?? {}).length
              const built = build?.rows.find((r) => r.index === index)
              const runs = (built?.activities.length ?? 0) > 0
              const messages = build?.messages.filter((m) => m.index === index) ?? []
              const isDispatch = entry.dispatch !== undefined && activityPending !== index
              // A row that runs nothing (E_SEGMENT_ENTRY): marked here, not only in the issues.
              const incomplete = incompleteSegmentIssue(id, entry, index)
              // Bindings to an input the table does not have (E_CALL_ARG_UNKNOWN), e.g. left by an
              // older editor after the column was renamed: on the row too, each with a Remove.
              const stale = isDispatch ? unknownBindingIssues(project, id, entry, index) : []
              const rowIssues = [...(incomplete ? [incomplete] : []), ...stale]
              return (
                <Fragment key={key}>
                  <tr
                    data-testid={`segment-row-${key}`}
                    data-built={build ? String(runs) : undefined}
                    data-conditional={built?.conditional ? 'true' : undefined}
                    className={build && !runs ? 'tricc-dimmed' : undefined}
                    aria-invalid={rowIssues.length > 0 ? true : undefined}
                    title={
                      rowIssues.length > 0 ? rowIssues.map((i) => i.message).join('\n') : undefined
                    }
                  >
                    <td data-testid={`segment-number-${key}`}>
                      {row.number ?? '—'}
                      {built?.conditional && (
                        <span
                          className="tricc-segments__conditional"
                          data-testid={`segment-conditional-${key}`}
                          title="Runs only when its row condition holds (on patient data): the condition starts the segment"
                        >
                          {' '}
                          if
                        </span>
                      )}
                      {built?.dispatch && DISPATCH_KIND_LABELS[built.dispatch.kind] && (
                        <span
                          className="tricc-segments__dispatch-kind"
                          data-testid={`segment-dispatch-kind-${key}`}
                          data-kind={built.dispatch.kind}
                          title={DISPATCH_KIND_TITLES[built.dispatch.kind]}
                        >
                          {' '}
                          {DISPATCH_KIND_LABELS[built.dispatch.kind]}
                        </span>
                      )}
                    </td>
                    <td>
                      <ProcessSelect
                        processes={project.processes}
                        value={entry.process}
                        fromActivity={entry.process ? undefined : row.process}
                        disabled={readOnly}
                        testId={`segment-process-${key}`}
                        onChange={(process) => {
                          const next = { ...entry }
                          if (process) next.process = process
                          else delete next.process
                          replace(index, next, true)
                        }}
                      />
                    </td>
                    <td>
                      <select
                        data-testid={`segment-kind-${key}`}
                        aria-label="Runs an activity or a dispatch"
                        value={isDispatch ? 'dispatch' : 'activity'}
                        disabled={readOnly}
                        onChange={(e) => {
                          if (e.target.value === 'activity') {
                            // The table stays until an activity is picked (never neither).
                            if (entry.dispatch !== undefined) setActivityPending(index)
                            return
                          }
                          if (activityPending === index) return setActivityPending(null)
                          // No dispatch table yet: start one from this row (never `dispatch: ''`).
                          if (!dispatchTables[0]) return addDispatchTable(index, entry)
                          const next: SegmentEntry = { ...entry, dispatch: dispatchTables[0] }
                          delete next.args
                          delete next.activity
                          replace(index, next, false)
                        }}
                      >
                        <option value="activity">Activity</option>
                        <option
                          value="dispatch"
                          title={
                            dispatchTables.length === 0
                              ? 'Starts a dispatch table that runs this activity; edit it to choose by output or patient data'
                              : undefined
                          }
                        >
                          Dispatch
                        </option>
                      </select>
                      {isDispatch ? (
                        <select
                          data-testid={`segment-dispatch-${key}`}
                          aria-label="Dispatch table"
                          value={entry.dispatch}
                          disabled={readOnly}
                          onChange={(e) => {
                            if (!e.target.value) return
                            if (e.target.value === NEW_TABLE) return addDispatchTable(index, entry)
                            const next: SegmentEntry = { ...entry, dispatch: e.target.value }
                            delete next.inputs
                            replace(index, next, !entry.process)
                          }}
                        >
                          {entry.dispatch && !dispatchTables.includes(entry.dispatch) && (
                            <option value={entry.dispatch}>
                              {entry.dispatch} (not a dispatch table)
                            </option>
                          )}
                          {dispatchTables.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                          <option value={NEW_TABLE}>New dispatch table…</option>
                        </select>
                      ) : (
                        <ActivitySelect
                          project={project}
                          process={row.process ?? entry.process}
                          value={entry.activity}
                          disabled={readOnly}
                          testId={`segment-activity-${key}`}
                          onChange={(activity) => {
                            const next: SegmentEntry = { ...entry, activity }
                            // Another activity has other settings; a former dispatch goes.
                            delete next.args
                            delete next.dispatch
                            delete next.inputs
                            replace(index, next, !entry.process)
                          }}
                        />
                      )}
                      {entry.activity && target && onOpen && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          type="button"
                          data-testid={`segment-open-${key}`}
                          aria-label={`Open ${entry.activity}`}
                          title="Open the activity"
                          onClick={() => onOpen(entry.activity!)}
                        >
                          <Icon name="open_in_new" size={16} />
                        </Button>
                      )}
                    </td>
                    <td>
                      {argRows.length > 0 ? (
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          data-testid={`segment-args-${key}`}
                          aria-expanded={argsOpen === index}
                          onClick={() => setArgsOpen(argsOpen === index ? null : index)}
                        >
                          {argCount > 0 ? `${argCount} set` : 'Inherited'}
                        </Button>
                      ) : (
                        <span className="tricc-segments__none">—</span>
                      )}
                    </td>
                    <td className="tricc-segments__actions">
                      {!readOnly && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            type="button"
                            aria-label="Earlier in its process"
                            title="Earlier in its process"
                            data-testid={`segment-up-${key}`}
                            disabled={sibling(index, -1) === undefined}
                            onClick={() => swap(index, sibling(index, -1)!)}
                          >
                            <Icon name="arrow_upward" size={18} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            type="button"
                            aria-label="Later in its process"
                            title="Later in its process"
                            data-testid={`segment-down-${key}`}
                            disabled={sibling(index, 1) === undefined}
                            onClick={() => swap(index, sibling(index, 1)!)}
                          >
                            <Icon name="arrow_downward" size={18} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive hover:text-destructive"
                            type="button"
                            aria-label="Remove this segment"
                            title="Remove this segment (the activity stays)"
                            data-testid={`segment-remove-${key}`}
                            onClick={() => remove(index)}
                          >
                            <BinIcon />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                  {messages.length > 0 && (
                    <tr data-testid={`segment-messages-${key}`}>
                      <td />
                      <td colSpan={4}>
                        <PreviewMessages messages={messages} testId={`segment-${key}`} />
                      </td>
                    </tr>
                  )}
                  {isDispatch && entry.dispatch && (
                    <tr data-testid={`segment-dispatch-detail-${key}`}>
                      <td />
                      <td colSpan={4}>
                        <DispatchDetail
                          project={project}
                          entry={entry}
                          testId={`segment-${key}`}
                          readOnly={readOnly}
                          resolution={built?.dispatch}
                          staleBindings={stale}
                          onOpen={onOpen}
                          onInputs={(inputs) => {
                            const next: SegmentEntry = { ...entry }
                            if (inputs) next.inputs = inputs
                            else delete next.inputs
                            replace(index, next, false)
                          }}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {draft && !readOnly && (
              <DraftRow
                rowRef={draftRow}
                id={id}
                project={project}
                draft={draft}
                dispatchTables={dispatchTables}
                onDraft={setDraft}
                onDiscard={discardDraft}
                onCommit={commitDraft}
                onNewTable={commitDraftWithNewTable}
              />
            )}
          </tbody>
        </table>
      )}
      {argsOpen !== null && segments[argsOpen]?.activity && (
        <fieldset className="tricc-segments__args" data-testid={`segment-args-form-${id}`}>
          <legend>Settings of segment {rows[argsOpen]?.number ?? argsOpen + 1}</legend>
          <ArgumentForm
            project={project}
            rows={rowsFor(project, segments[argsOpen]!.activity!)}
            values={segments[argsOpen]!.args}
            readOnly={readOnly}
            testId={`segment-arg-${id}-${argsOpen}`}
            onChange={(args) => {
              const next = { ...segments[argsOpen]! }
              if (args) next.args = args
              else delete next.args
              replace(argsOpen, next, false)
            }}
          />
        </fieldset>
      )}
      {!readOnly && (
        <Button
          ref={addButton}
          variant="outline"
          size="sm"
          type="button"
          data-testid={`add-process-to-${id}`}
          title={
            draft ? 'Finish the new segment: choose an activity or a dispatch table' : undefined
          }
          onClick={addDraft}
        >
          <Icon name="add" size={18} />
          Add segment
        </Button>
      )}
    </div>
  )
}

/** A segment row being added: what is chosen so far, not in the project yet. */
interface Draft {
  process?: string
  kind: 'activity' | 'dispatch'
}

/**
 * The draft row at the end of the Segments table, marked new: its process, then an activity or a
 * dispatch table. Choosing either writes the row (`onCommit`, `onNewTable`); Escape or its bin
 * drops it.
 */
function DraftRow({
  rowRef,
  id,
  project,
  draft,
  dispatchTables,
  onDraft,
  onDiscard,
  onCommit,
  onNewTable,
}: {
  rowRef: Ref<HTMLTableRowElement>
  id: string
  project: Project
  draft: Draft
  dispatchTables: string[]
  onDraft: (draft: Draft) => void
  onDiscard: () => void
  onCommit: (entry: SegmentEntry) => void
  onNewTable: (process: string | undefined) => void
}) {
  const key = `${id}-new`
  const own = draft.process ? { process: draft.process } : {}
  return (
    <tr
      ref={rowRef}
      className="tricc-segments__draft"
      data-testid={`segment-row-${key}`}
      data-draft="true"
      title="New segment: saved once it runs an activity or a dispatch table"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        // Drops the draft only, not the dialog around it.
        e.preventDefault()
        e.stopPropagation()
        onDiscard()
      }}
    >
      <td>
        <span className="tricc-segments__new" data-testid={`segment-new-${id}`}>
          new
        </span>
      </td>
      <td>
        <ProcessSelect
          processes={project.processes}
          value={draft.process}
          fromActivity={undefined}
          disabled={false}
          testId={`segment-process-${key}`}
          onChange={(process) => onDraft({ ...draft, process })}
        />
      </td>
      <td>
        <select
          data-testid={`segment-kind-${key}`}
          aria-label="Runs an activity or a dispatch"
          value={draft.kind}
          onChange={(e) =>
            onDraft({ ...draft, kind: e.target.value === 'dispatch' ? 'dispatch' : 'activity' })
          }
        >
          <option value="activity">Activity</option>
          <option value="dispatch">Dispatch</option>
        </select>
        {draft.kind === 'dispatch' ? (
          <select
            data-testid={`segment-dispatch-${key}`}
            aria-label="Dispatch table"
            value=""
            onChange={(e) => {
              if (!e.target.value) return
              if (e.target.value === NEW_TABLE) return onNewTable(draft.process)
              onCommit({ ...own, dispatch: e.target.value })
            }}
          >
            <option value="">Choose a dispatch table</option>
            {dispatchTables.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            <option value={NEW_TABLE}>New dispatch table…</option>
          </select>
        ) : (
          <ActivitySelect
            project={project}
            process={draft.process}
            value={undefined}
            disabled={false}
            testId={`segment-activity-${key}`}
            onChange={(activity) => onCommit({ ...own, activity })}
          />
        )}
      </td>
      <td>
        <span className="tricc-segments__none">—</span>
      </td>
      <td className="tricc-segments__actions">
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-destructive hover:text-destructive"
          type="button"
          aria-label="Discard this new segment"
          title="Discard this new segment (nothing was saved)"
          data-testid={`segment-remove-${key}`}
          onClick={onDiscard}
        >
          <BinIcon />
        </Button>
      </td>
    </tr>
  )
}

/**
 * The processes in run order (CPG, and the project's custom processes), a process the row already
 * has, and "from the activity's label".
 */
function ProcessSelect({
  processes,
  value,
  fromActivity,
  disabled,
  testId,
  onChange,
}: {
  processes: readonly CustomProcess[] | undefined
  value: string | undefined
  /** The process the row takes from its activity, when it names none. */
  fromActivity: string | undefined
  disabled: boolean
  testId: string
  onChange: (process: string | undefined) => void
}) {
  const choices = processChoices(processes)
  const known = choices.includes(value ?? '')
  return (
    <select
      data-testid={testId}
      value={value ?? ''}
      disabled={disabled}
      aria-label="Process"
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">{fromActivity ? `${fromActivity} (its label)` : 'Choose a process'}</option>
      {choices.map((p) => (
        <option key={p} value={p}>
          {p}
        </option>
      ))}
      {value && !known && <option value={value}>{value}</option>}
    </select>
  )
}

/**
 * The activities of the project (blocks are not segments), those with the row's process label
 * first. A missing id stays shown, so it can be replaced.
 */
function ActivitySelect({
  project,
  process,
  value,
  disabled,
  testId,
  onChange,
}: {
  project: Project
  process: string | undefined
  value: string | undefined
  disabled: boolean
  testId: string
  /** Called with the activity picked; a row never goes back to no activity. */
  onChange: (activityId: string) => void
}) {
  const { matching, others } = activityChoices(project, process)
  const lang = project.languages.default
  const label = (aid: string) => {
    const title = resolve(project.activities[aid]?.title, lang, lang)
    return title && title !== aid ? `${title} (${aid})` : aid
  }
  return (
    <select
      data-testid={testId}
      value={value ?? ''}
      disabled={disabled}
      aria-label="Activity"
      onChange={(e) => {
        if (e.target.value) onChange(e.target.value)
      }}
    >
      {!value && <option value="">Choose an activity</option>}
      {value && !project.activities[value] && <option value={value}>{value} (missing)</option>}
      {matching.length > 0 && (
        <optgroup label={`Labelled ${process}`} data-testid={`${testId}-matching`}>
          {matching.map((aid) => (
            <option key={aid} value={aid}>
              {label(aid)}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label={matching.length > 0 ? 'Other activities' : 'Activities'}>
        {others.map((aid) => (
          <option key={aid} value={aid}>
            {label(aid)}
          </option>
        ))}
      </optgroup>
    </select>
  )
}

/** The activities a segment row offers: with the process label first, then the others, by id. */
export function activityChoices(
  project: Project,
  process: string | undefined,
): { matching: string[]; others: string[] } {
  const ids = Object.keys(project.activities)
    .sort()
    .filter((aid) => activityKind(project.activities[aid]!) !== 'block')
  const has = (aid: string) =>
    process !== undefined &&
    activityProcesses(project.activities[aid], project.processes).includes(process)
  return { matching: ids.filter(has), others: ids.filter((aid) => !has(aid)) }
}

/**
 * A dispatch row's table, read-only, each row linking to its target (Open), with Edit table and the
 * bindings of the table's inputs: an expression (`null` binds no value), or nothing to read the
 * input's concept. In the Output preview the rows taken are marked `data-chosen`, the others
 * `data-dimmed`.
 */
function DispatchDetail({
  project,
  entry,
  testId,
  readOnly,
  resolution,
  staleBindings,
  onOpen,
  onInputs,
}: {
  project: Project
  entry: SegmentEntry
  testId: string
  readOnly: boolean
  /** In a preview: how the output resolves the dispatch; undefined without a preview. */
  resolution: DispatchResolution | undefined
  /** The `E_CALL_ARG_UNKNOWN` issues of the entry: bindings to a name the table has no input for. */
  staleBindings: readonly Issue[]
  onOpen?: (activityId: string) => void
  onInputs: (inputs: Record<string, SegmentInput> | undefined) => void
}) {
  const openTable = useOpenTable()
  const table = project.decisionTables?.[entry.dispatch ?? '']
  if (!table || !isDispatchTable(table)) {
    return (
      <p className="tricc-field-error" data-testid={`${testId}-no-table`}>
        “{entry.dispatch}” is not a table with an activity output.
      </p>
    )
  }
  const targets = dispatchTargets(table)
  const lang = project.languages.default
  /** Empty: unbound (read its concept); `null`: an explicit bound null (contract C7). */
  const setInput = (name: string, text: string) => {
    const next = { ...(entry.inputs ?? {}) }
    if (text.trim() === 'null') next[name] = null
    else if (text.trim()) next[name] = text
    else delete next[name]
    onInputs(Object.keys(next).length > 0 ? next : undefined)
  }
  const chosen = new Set(chosenRows(resolution))
  return (
    <div className="tricc-dispatch" data-testid={`${testId}-table`}>
      <table className="tricc-dispatch__rows">
        <thead>
          <tr>
            {table.inputs.map((c) => (
              <th key={c.name} scope="col">
                {c.name}
              </th>
            ))}
            <th scope="col">Calls</th>
          </tr>
        </thead>
        <tbody>
          {table.rules.map((rule, r) => {
            const target = targets[r]
            const title = target
              ? (resolve(project.activities[target]?.title, lang, lang) ?? target)
              : 'nothing'
            return (
              <tr
                key={r}
                data-testid={`${testId}-rule-${r}`}
                data-chosen={chosen.has(r) ? 'true' : undefined}
                data-dimmed={resolution && !chosen.has(r) ? 'true' : undefined}
              >
                {table.inputs.map((c, i) => (
                  <td key={c.name}>{rule[i]}</td>
                ))}
                <td>
                  {title}
                  {target && project.activities[target] && onOpen && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      type="button"
                      data-testid={`${testId}-rule-${r}-open`}
                      aria-label={`Open ${target}`}
                      title="Open the activity"
                      onClick={() => onOpen(target)}
                    >
                      <Icon name="open_in_new" size={16} />
                    </Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {openTable && (
        <Button
          variant="outline"
          size="sm"
          type="button"
          data-testid={`${testId}-edit-table`}
          onClick={() => openTable(table.id)}
        >
          Edit table
        </Button>
      )}
      {table.inputs.length > 0 && (
        <div className="tricc-dispatch__inputs">
          {table.inputs.map((c) => (
            <div key={c.name} data-testid={`${testId}-input-${c.name}`}>
              <CqlExpressionField
                id={`${testId}-input-${c.name}`}
                testId={`${testId}-binding-${c.name}`}
                label={`${c.name} = `}
                rows={1}
                value={bindingText(entry.inputs, c.name)}
                readOnly={readOnly}
                onChange={(text) => setInput(c.name, text)}
              />
              {entry.inputs?.[c.name] === null ? (
                <p className="tricc-dispatch__unbound" data-testid={`${testId}-null-${c.name}`}>
                  Bound to null: no value.
                </p>
              ) : bindingText(entry.inputs, c.name).trim() === '' ? (
                <p
                  className={c.concept ? 'tricc-dispatch__unbound' : 'tricc-field-error'}
                  data-testid={`${testId}-unbound-${c.name}`}
                >
                  {c.concept
                    ? `Unbound: read from its concept “${c.concept}”.`
                    : 'Unbound, and the column has no concept: bind it (e.g. OutputStrategy(), or null for no value), or give the column a concept.'}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {staleBindings.length > 0 && (
        <ul className="tricc-dispatch__stale">
          {staleBindings.map((issue) => {
            const name = issue.location.field?.replace(/^inputs\./, '') ?? ''
            return (
              <li
                key={name}
                className="tricc-field-error"
                data-testid={`${testId}-stale-${name}`}
                data-code={issue.rule}
              >
                <code>{issue.rule}</code> {issue.message}{' '}
                <code>
                  {name} = {bindingText(entry.inputs, name)}
                </code>
                {!readOnly && (
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    data-testid={`${testId}-stale-${name}-remove`}
                    title={`Remove the binding of “${name}”: the table has no such input`}
                    onClick={() => setInput(name, '')}
                  >
                    Remove
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** The text of a binding in its field: `null` for an explicit null, empty when unbound. */
function bindingText(inputs: Record<string, SegmentInput> | undefined, name: string): string {
  if (!inputs || !Object.prototype.hasOwnProperty.call(inputs, name)) return ''
  return segmentInputText(inputs[name])
}

/** The kinds of resolution named next to a conditional segment, with what they mean. */
const DISPATCH_KIND_LABELS: Partial<Record<DispatchResolution['kind'], string>> = {
  switch: 'switch at run time',
  inline: 'inline with relevance',
}
const DISPATCH_KIND_TITLES: Partial<Record<DispatchResolution['kind'], string>> = {
  switch:
    'This output chooses the target on the device: one segment per target, each started by its row condition',
  inline:
    'This output cannot choose between segments on the device: every target is in the form, each shown only when its row condition holds (and no earlier row under the hit policy first)',
}

/**
 * The table rows an output takes: the rows left whose target it builds, or, when it builds
 * nothing from a row left (a null first row), that first row.
 */
function chosenRows(r: DispatchResolution | undefined): number[] {
  if (!r || r.kind === 'error') return []
  const built = new Set(r.targets.map((t) => t.target))
  if (r.kind === 'static' && built.size === 0) return r.rows.slice(0, 1).map((x) => x.row)
  return r.rows.filter((x) => x.target !== null && built.has(x.target)).map((x) => x.row)
}

/** The preview's messages for one row: `W_DISPATCH_PROVIDES`, errors. */
function PreviewMessages({ messages, testId }: { messages: PreviewMessage[]; testId: string }) {
  return (
    <ul className="tricc-segments__messages" data-testid={`${testId}-messages`}>
      {messages.map((m, i) => (
        <li
          key={i}
          className={m.code.startsWith('E_') ? 'tricc-field-error' : 'tricc-segments__warning'}
          data-code={m.code}
        >
          <code>{m.code}</code> {m.message}
        </li>
      ))}
    </ul>
  )
}
