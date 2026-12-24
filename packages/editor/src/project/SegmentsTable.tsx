import { useState } from 'react'
import {
  CPG_PROCESSES,
  activityKind,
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

/**
 * The Segments table of an intervention (feature/20261224-segments-and-dispatch.md §3): one row
 * per `segments` entry, with its number (tricc_oo's, from the CPG order), its process, the
 * activity it runs, and the values given to that activity's settings. A row is added, moved within
 * its process, or removed; the activity page does not change.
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
              return (
                <tr key={key} data-testid={`segment-row-${key}`}>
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
