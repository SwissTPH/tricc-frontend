import { Fragment, useMemo, useState } from 'react'
import {
  CPG_PROCESSES,
  activityKind,
  buildForOutput,
  dispatchTargets,
  isDispatchTable,
  outputContexts,
  insertSegment,
  numberSegments,
  processLabels,
  resolve,
  type Intervention,
  type Project,
  type SegmentEntry,
} from '@tricc/core'
import { Button } from '../components/ui/button.js'
import { Icon } from '../theme/Icon.js'
import { BinIcon } from '../components/Dialog.js'
import { ArgumentForm, rowsFor } from '../blocks/ArgumentForm.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { useLang } from '../cql/lang.js'
import { useOpenTable } from '../cql/project-functions.js'

/**
 * The Segments table of an intervention (feature/20261224-segments-and-dispatch.md §3): one row
 * per `segments` entry, with its number (tricc_oo's, from the CPG order), its process, the
 * activity it runs, and the values given to that activity's settings. A row is added, moved within
 * its process, or removed; the activity page does not change.
 *
 * A row runs an activity or a **dispatch** (phase 2): a decision table with an `activity` output
 * picks it. The table is shown under the row, read-only, each target with its Open button, with
 * Edit table and the bindings of its inputs. The **Output** picker previews one output: the row each
 * dispatch takes is highlighted, and what that output does not build is dimmed.
 */
export function SegmentsTable({
  intervention,
  project,
  readOnly,
  onChange,
  onOpen,
}: {
  intervention: Intervention
  project: Project
  readOnly: boolean
  onChange: (segments: SegmentEntry[] | undefined) => void
  onOpen?: (activityId: string) => void
}) {
  const id = intervention.id
  const segments = intervention.segments ?? []
  const rows = numberSegments(segments, project.activities)
  const [argsOpen, setArgsOpen] = useState<number | null>(null)
  const [outputKey, setOutputKey] = useState('')
  const cells = useLang()?.parseTableCell
  const outputs = useMemo(() => outputContexts(project), [project])
  const output = outputs.find((o) => o.key === outputKey)
  const build =
    output && cells
      ? buildForOutput(
          project,
          segments,
          intervention.activities.map((r) => r.ref),
          output,
          cells,
        )
      : undefined
  const dispatchTables = Object.values(project.decisionTables ?? {})
    .filter(isDispatchTable)
    .map((t) => t.id)
    .sort()
  const set = (next: SegmentEntry[]) => onChange(next.length > 0 ? next : undefined)
  const without = (index: number) => segments.filter((_, i) => i !== index)
  /** A changed row moves to where its process runs. */
  const replace = (index: number, entry: SegmentEntry, moves: boolean) =>
    set(
      moves
        ? insertSegment(without(index), entry, project.activities)
        : segments.map((e, i) => (i === index ? entry : e)),
    )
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
    set(next)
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
      {rows.length === 0 ? (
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
              const isDispatch = entry.dispatch !== undefined
              return (
                <Fragment key={key}>
                  <tr
                    data-testid={`segment-row-${key}`}
                    data-built={
                      build ? String(!!built?.activity || !!built?.dispatch?.runtime) : undefined
                    }
                    className={
                      build && !built?.activity && !built?.dispatch?.runtime
                        ? 'tricc-dimmed'
                        : undefined
                    }
                  >
                    <td data-testid={`segment-number-${key}`}>{row.number ?? '—'}</td>
                    <td>
                      <ProcessSelect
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
                          const next: SegmentEntry = { ...entry }
                          delete next.args
                          if (e.target.value === 'dispatch') {
                            delete next.activity
                            next.dispatch = dispatchTables[0] ?? ''
                          } else {
                            delete next.dispatch
                            delete next.inputs
                          }
                          replace(index, next, false)
                        }}
                      >
                        <option value="activity">Activity</option>
                        <option value="dispatch">Dispatch</option>
                      </select>
                      {isDispatch ? (
                        <select
                          data-testid={`segment-dispatch-${key}`}
                          aria-label="Dispatch table"
                          value={entry.dispatch}
                          disabled={readOnly}
                          onChange={(e) => {
                            const next: SegmentEntry = { ...entry, dispatch: e.target.value }
                            delete next.inputs
                            replace(index, next, false)
                          }}
                        >
                          <option value="">Choose a table with an activity output</option>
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
                        </select>
                      ) : (
                        <ActivitySelect
                          project={project}
                          process={row.process ?? entry.process}
                          value={entry.activity}
                          disabled={readOnly}
                          testId={`segment-activity-${key}`}
                          onChange={(activity) => {
                            const next: SegmentEntry = { ...entry }
                            if (activity) next.activity = activity
                            else delete next.activity
                            // Another activity has other settings.
                            delete next.args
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
                            onClick={() => set(without(index))}
                          >
                            <BinIcon />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                  {isDispatch && entry.dispatch && (
                    <tr data-testid={`segment-dispatch-detail-${key}`}>
                      <td />
                      <td colSpan={4}>
                        <DispatchDetail
                          project={project}
                          entry={entry}
                          testId={`segment-${key}`}
                          readOnly={readOnly}
                          chosen={built?.dispatch?.chosen}
                          candidates={built?.dispatch?.candidates}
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
          variant="outline"
          size="sm"
          type="button"
          data-testid={`add-process-to-${id}`}
          onClick={() => set([...segments, {}])}
        >
          <Icon name="add" size={18} />
          Add segment
        </Button>
      )}
    </div>
  )
}

/** The CPG processes, a process the row already has, and "from the activity's label". */
function ProcessSelect({
  value,
  fromActivity,
  disabled,
  testId,
  onChange,
}: {
  value: string | undefined
  /** The process the row takes from its activity, when it names none. */
  fromActivity: string | undefined
  disabled: boolean
  testId: string
  onChange: (process: string | undefined) => void
}) {
  const known = (CPG_PROCESSES as readonly string[]).includes(value ?? '')
  return (
    <select
      data-testid={testId}
      value={value ?? ''}
      disabled={disabled}
      aria-label="Process"
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">{fromActivity ? `${fromActivity} (its label)` : 'Choose a process'}</option>
      {CPG_PROCESSES.map((p) => (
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
  onChange: (activityId: string | undefined) => void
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
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">Choose an activity</option>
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
    process !== undefined && processLabels(project.activities[aid]).includes(process)
  return { matching: ids.filter(has), others: ids.filter((aid) => !has(aid)) }
}

/**
 * A dispatch row's table, read-only, each row linking to its target (Open), with Edit table and the
 * bindings of the table's inputs: an expression, or nothing to read the input's concept. In the
 * Output preview the row taken is marked `data-chosen`, the rows ruled out `data-dimmed`.
 */
function DispatchDetail({
  project,
  entry,
  testId,
  readOnly,
  chosen,
  candidates,
  onOpen,
  onInputs,
}: {
  project: Project
  entry: SegmentEntry
  testId: string
  readOnly: boolean
  chosen: number | undefined
  /** In a preview: the rows left; undefined without a preview. */
  candidates: number[] | undefined
  onOpen?: (activityId: string) => void
  onInputs: (inputs: Record<string, string> | undefined) => void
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
  const setInput = (name: string, text: string) => {
    const next = { ...(entry.inputs ?? {}) }
    if (text.trim()) next[name] = text
    else delete next[name]
    onInputs(Object.keys(next).length > 0 ? next : undefined)
  }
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
                data-chosen={chosen === r ? 'true' : undefined}
                data-dimmed={
                  candidates && (chosen !== undefined ? chosen !== r : !candidates.includes(r))
                    ? 'true'
                    : undefined
                }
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
                value={entry.inputs?.[c.name] ?? ''}
                readOnly={readOnly}
                onChange={(text) => setInput(c.name, text)}
              />
              {!entry.inputs?.[c.name] && (
                <p className="tricc-dispatch__unbound">
                  {c.concept
                    ? `Unbound: read from its concept “${c.concept}”.`
                    : 'Unbound, and the column has no concept: bind it, e.g. Output().'}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
