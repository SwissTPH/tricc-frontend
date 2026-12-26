import { useCallback, useState, type ReactNode } from 'react'
import {
  createTaskPairs,
  createTaskSources,
  IMPLEMENTED_TRIGGER_MODES,
  interventionParams,
  isProcessActivity,
  processOf,
  usesSegments,
  withSegmentsOn,
  resolve,
  showParamValue,
  TRIGGER_MODES,
  type Intervention,
  type Project,
} from '@tricc/core'
import { useMutate } from '../runtime/context.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { BinIcon, ConfirmDelete, Dialog, mergeExpression } from '../components/Dialog.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { LabelsField } from '../components/LabelsField.js'
import { Icon } from '../theme/Icon.js'
import { ArgumentForm } from '../blocks/ArgumentForm.js'
import { EventStarts } from './EventStarts.js'
import { SegmentsTable } from './SegmentsTable.js'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js'

/**
 * The tabs of the intervention editor, in order. Every panel stays mounted (only hidden): edits
 * are stored as they are made, whatever the tab.
 */
const INTERVENTION_TABS = [
  ['general', 'General'],
  ['starts', 'Starts'],
  ['segments', 'Segments'],
  ['settings', 'Settings'],
  ['scope', 'Scope'],
] as const

type InterventionTab = (typeof INTERVENTION_TABS)[number][0]

/** One tab's panel of the intervention editor, hidden while another tab is open. */
function TabPanel({
  id,
  name,
  open,
  children,
}: {
  id: string
  name: InterventionTab
  open: boolean
  children: ReactNode
}) {
  return (
    <div
      role="tabpanel"
      id={`iv-panel-${name}-${id}`}
      aria-labelledby={`iv-tab-${name}-${id}`}
      className="tricc-intervention__panel"
      data-testid={`iv-panel-${name}-${id}`}
      hidden={!open}
    >
      {children}
    </div>
  )
}

/**
 * The intervention editor: a modal opened from the gear on its row of the project table.
 *
 * Everything about the intervention is edited here, including which segments it runs and
 * in what order. Edits are stored as they are made; Save only closes. In an intervention that
 * still lists drawn segment pages, Add segment turns `segments:` on: every drawn page becomes a
 * segment row, in one undo step (contract C5), and the new row opens as a draft in the table.
 */
export function InterventionDialog({
  intervention,
  project,
  readOnly,
  onReveal,
  onSelect,
  sharedWith,
  labelSuggestions = [],
  onClose,
}: {
  intervention: Intervention
  project: Project
  readOnly: boolean
  onReveal?: (activityId: string, nodeId: string) => void
  onSelect?: (activityId: string) => void
  sharedWith?: Map<string, string[]>
  /** Labels used elsewhere in the project, offered while typing. */
  labelSuggestions?: string[]
  onClose: () => void
}) {
  const mutate = useMutate()
  const lang = project.languages.default
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [tab, setTab] = useState<InterventionTab>('general')
  /** Segments were turned on by Add segment: the table opens with the new row as a draft (C5). */
  const [segmentsTurnedOn, setSegmentsTurnedOn] = useState(false)
  const cancelDelete = useCallback(() => setConfirmingDelete(false), [])

  const update = (patch: Partial<Intervention>) => {
    mutate((tx) => tx.updateIntervention({ ...intervention, ...patch }))
  }

  const title = resolve(intervention.title, lang, lang) ?? intervention.id
  const processes = segmentsOf(intervention, project)
  // An intervention that still lists drawn segment pages, and no `segments:`, keeps its list as it
  // was; any other one has the Segments table (feature/20261224-segments-and-dispatch.md §3).
  const drawnOnly = !usesSegments(intervention) && processes.length > 0

  return (
    <>
      <Dialog
        key="settings"
        testId={`intervention-settings-${intervention.id}`}
        titleId={`intervention-settings-title-${intervention.id}`}
        title={title}
        onClose={onClose}
        onSave={readOnly ? undefined : onClose}
        onDelete={readOnly ? undefined : () => setConfirmingDelete(true)}
        deleteTestId={`delete-intervention-${intervention.id}`}
      >
        <div data-testid={`intervention-editor-${intervention.id}`} className="tricc-intervention">
          <Tabs value={tab} onValueChange={(v) => setTab(v as InterventionTab)}>
            <TabsList aria-label="Intervention" data-testid={`iv-tabs-${intervention.id}`}>
              {INTERVENTION_TABS.map(([key, label]) => (
                <TabsTrigger
                  key={key}
                  value={key}
                  id={`iv-tab-${key}-${intervention.id}`}
                  aria-controls={`iv-panel-${key}-${intervention.id}`}
                  data-testid={`iv-tab-${key}-${intervention.id}`}
                >
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <TabPanel id={intervention.id} name="general" open={tab === 'general'}>
            <label htmlFor={`iv-title-${intervention.id}`}>Title</label>
            <Input
              size="sm"
              id={`iv-title-${intervention.id}`}
              data-testid={`iv-title-${intervention.id}`}
              value={resolve(intervention.title, lang, lang) ?? ''}
              disabled={readOnly}
              onChange={(e) =>
                update({ title: e.target.value ? { [lang]: e.target.value } : undefined })
              }
            />

            <label htmlFor={`iv-name-${intervention.id}`}>Name</label>
            <Input
              size="sm"
              id={`iv-name-${intervention.id}`}
              data-testid={`iv-name-${intervention.id}`}
              value={intervention.name ?? ''}
              placeholder={intervention.id}
              disabled={readOnly}
              onChange={(e) => update({ name: e.target.value || undefined })}
            />

            <div className="tricc-intervention__labels">
              <LabelsField
                size="small"
                value={intervention.labels ?? []}
                suggestions={labelSuggestions}
                disabled={readOnly}
                testId={`iv-labels-${intervention.id}`}
                onChange={(labels) => update({ labels: labels.length ? labels : undefined })}
              />
            </div>
          </TabPanel>
          <TabPanel id={intervention.id} name="starts" open={tab === 'starts'}>
            <label htmlFor={`iv-trigger-${intervention.id}`}>Starts</label>
            <select
              id={`iv-trigger-${intervention.id}`}
              data-testid={`iv-trigger-${intervention.id}`}
              value={intervention.trigger?.mode ?? 'on-demand'}
              disabled={readOnly}
              onChange={(e) =>
                update({
                  trigger: {
                    mode: e.target.value as NonNullable<Intervention['trigger']>['mode'],
                  },
                })
              }
            >
              {TRIGGER_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                  {(IMPLEMENTED_TRIGGER_MODES as readonly string[]).includes(mode)
                    ? ''
                    : ' (needs the planning layer)'}
                </option>
              ))}
            </select>

            <label htmlFor={`iv-intent-${intervention.id}`}>Applies when — in words</label>
            <Input
              size="sm"
              id={`iv-intent-${intervention.id}`}
              data-testid={`iv-intent-${intervention.id}`}
              value={resolve(intervention.applicability?.intent, lang, lang) ?? ''}
              disabled={readOnly}
              onChange={(e) =>
                update({
                  applicability: mergeExpression(intervention.applicability, {
                    intent: e.target.value ? { [lang]: e.target.value } : undefined,
                  }),
                })
              }
            />

            {intervention.onDemand !== false && (
              // The on-demand start's condition; an event start has its own, below.
              <CqlExpressionField
                id={`iv-cql-${intervention.id}`}
                testId={`iv-cql-${intervention.id}`}
                label="Applies when — CQL"
                rows={2}
                value={intervention.applicability?.expression ?? ''}
                readOnly={readOnly}
                onReveal={onReveal}
                onChange={(expression) =>
                  update({
                    applicability: mergeExpression(intervention.applicability, {
                      expression: expression || undefined,
                    }),
                  })
                }
              />
            )}

            <EventStarts
              intervention={intervention}
              project={project}
              readOnly={readOnly}
              onReveal={onReveal}
              onChange={update}
            >
              <CreatedBy project={project} intervention={intervention} onReveal={onReveal} />
            </EventStarts>
          </TabPanel>
          <TabPanel id={intervention.id} name="segments" open={tab === 'segments'}>
            <fieldset className="tricc-iv-segments" data-testid={`iv-segments-${intervention.id}`}>
              <legend>Segments</legend>
              <p>
                The parts of the encounter this intervention runs, in order. Each segment runs an
                activity in a CPG common process.
              </p>
              {!drawnOnly && (
                <SegmentsTable
                  intervention={intervention}
                  project={project}
                  readOnly={readOnly}
                  onChange={(segments) => update({ segments })}
                  startWithDraft={segmentsTurnedOn}
                  onOpen={(activityId) => {
                    onClose()
                    onSelect?.(activityId)
                  }}
                />
              )}
              {processes.length > 0 && !drawnOnly && (
                <p className="tricc-field-error" data-testid={`iv-drawn-pages-${intervention.id}`}>
                  Drawn segment pages listed too: clear their process labels to make them ordinary
                  activities with a segment row.
                </p>
              )}
              {drawnOnly && processes.length === 0 && (
                <p data-testid={`iv-no-activities-${intervention.id}`}>No segments yet.</p>
              )}
              <ol className="tricc-segment-list" data-testid={`iv-activities-${intervention.id}`}>
                {processes.map((ref, index) => {
                  const activity = project.activities[ref.ref]
                  const label = resolve(activity?.title, lang, lang) ?? ref.ref
                  const process = activity ? processOf(activity) : undefined
                  const others = (sharedWith?.get(ref.ref) ?? []).filter(
                    (other) => other !== intervention.id,
                  )
                  return (
                    <li
                      key={ref.ref}
                      className="tricc-segment-list__row"
                      data-testid={`intervention-${intervention.id}-activity-${ref.ref}`}
                    >
                      <span className="tricc-segment-list__index">{index + 1}</span>
                      <button
                        type="button"
                        className="tricc-segment-list__title"
                        title={`Open ${label}`}
                        onClick={() => {
                          onClose()
                          onSelect?.(ref.ref)
                        }}
                      >
                        {label}
                      </button>
                      <span className="tricc-nav__process">{process ?? 'no CPG process'}</span>
                      {others.length > 0 && (
                        <span
                          className="tricc-nav__shared"
                          data-testid={`shared-${ref.ref}`}
                          title={`The same segment as on ${others.join(', ')}`}
                        >
                          shared
                        </span>
                      )}
                      {!readOnly && (
                        <span className="tricc-segment-list__actions">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            type="button"
                            aria-label={`Move ${ref.ref} earlier`}
                            title="Earlier"
                            data-testid={`move-up-${intervention.id}-${ref.ref}`}
                            disabled={index === 0}
                            onClick={() =>
                              update({
                                activities: moveProcess(
                                  intervention.activities,
                                  ref.ref,
                                  -1,
                                  (id) => isListedProcess(project, id),
                                ),
                              })
                            }
                          >
                            <Icon name="arrow_upward" size={18} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            type="button"
                            aria-label={`Move ${ref.ref} later`}
                            title="Later"
                            data-testid={`move-down-${intervention.id}-${ref.ref}`}
                            disabled={index === processes.length - 1}
                            onClick={() =>
                              update({
                                activities: moveProcess(intervention.activities, ref.ref, 1, (id) =>
                                  isListedProcess(project, id),
                                ),
                              })
                            }
                          >
                            <Icon name="arrow_downward" size={18} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive hover:text-destructive"
                            type="button"
                            aria-label={`Remove ${ref.ref}`}
                            title="Remove from this intervention"
                            data-testid={`remove-activity-${intervention.id}-${ref.ref}`}
                            onClick={() =>
                              update({
                                activities: intervention.activities.filter(
                                  (item) => item.ref !== ref.ref,
                                ),
                              })
                            }
                          >
                            <BinIcon />
                          </Button>
                        </span>
                      )}
                    </li>
                  )
                })}
              </ol>
              {!readOnly && drawnOnly && (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  data-testid={`add-process-to-${intervention.id}`}
                  title="Lists the segments: every drawn page becomes a segment row, and a new row is added"
                  // Turns segments on: every drawn page becomes a row (C5); the new row is a draft
                  // in the table until it runs an activity or a dispatch table.
                  onClick={() => {
                    setSegmentsTurnedOn(true)
                    update(withSegmentsOn(intervention, project))
                  }}
                >
                  <Icon name="add" size={18} />
                  Add segment
                </Button>
              )}
            </fieldset>
          </TabPanel>
          <TabPanel id={intervention.id} name="settings" open={tab === 'settings'}>
            <InterventionSettings
              intervention={intervention}
              project={project}
              readOnly={readOnly}
              onChange={(args) => update({ args })}
            />
          </TabPanel>
          <TabPanel id={intervention.id} name="scope" open={tab === 'scope'}>
            <InterventionScope
              intervention={intervention}
              project={project}
              readOnly={readOnly}
              onChange={(requires) => update({ requires })}
            />
          </TabPanel>
        </div>
      </Dialog>

      {confirmingDelete && !readOnly && (
        <ConfirmDelete
          testId={`delete-intervention-${intervention.id}`}
          heading="Delete this intervention?"
          onCancel={cancelDelete}
          onConfirm={() => {
            mutate((tx) => tx.removeIntervention(intervention.id))
            setConfirmingDelete(false)
            onClose()
          }}
        >
          <p>This removes {title}. Its activities stay in the library.</p>
        </ConfirmDelete>
      )}
    </>
  )
}

/** The segments (process activities) an intervention lists, in order. */
/**
 * The Create task nodes that create a task for this intervention (its dynamic triggers), shown
 * under its static event starts (feature/20261204-flow-nodes-contract.md §1). Per node, the
 * interventions whose flow reaches it; one that is also the parent of an event start of this
 * intervention is marked, since both triggers are built (`create_task.also-static`).
 */
function CreatedBy({
  project,
  intervention,
  onReveal,
}: {
  project: Project
  intervention: Intervention
  onReveal: ((activityId: string, nodeId: string) => void) | undefined
}) {
  const lang = project.languages.default
  const interventionId = intervention.id
  const sites = createTaskSources(project, interventionId)
  if (sites.length === 0) return null
  const ivTitle = (id: string) =>
    resolve(project.interventions.find((iv) => iv.id === id)?.title, lang, lang) ?? id
  return (
    <div className="tricc-iv-created-by" data-testid={`iv-created-by-${interventionId}`}>
      <span>Also created as a task by</span>
      <ul>
        {sites.map(({ activityId, nodeId }) => {
          const activity = project.activities[activityId]!
          const title = resolve(activity.title, lang, lang) ?? activityId
          const node = activity.nodes[nodeId]!
          const text = `${title}${node.delay ? `, after ${node.delay}` : ''}`
          const sources = createTaskPairs(project, activityId, node)
            .filter((p) => p.target === interventionId)
            .map((p) => p.source)
          return (
            <li key={`${activityId}/${nodeId}`}>
              {onReveal ? (
                <Button
                  variant="link"
                  size="sm"
                  type="button"
                  data-testid={`iv-created-by-${interventionId}-${nodeId}`}
                  onClick={() => onReveal(activityId, nodeId)}
                >
                  {text}
                </Button>
              ) : (
                text
              )}
              {sources.map((source) => {
                const start = intervention.eventStarts?.find((f) => f.intervention === source)
                return (
                  <span
                    key={source}
                    className="tricc-iv-created-by__source"
                    data-testid={`iv-created-by-${interventionId}-${nodeId}-${source}`}
                    data-also-static={start ? 'true' : undefined}
                  >
                    {' '}
                    in {ivTitle(source)}
                    {start && (
                      <strong>
                        {' '}
                        — also an event start on it
                        {start.due ? ` (due ${start.due})` : ''}: both are built
                      </strong>
                    )}
                  </span>
                )
              })}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function segmentsOf(
  intervention: Intervention,
  project: Project,
): Intervention['activities'] {
  return intervention.activities.filter((ref) => isListedProcess(project, ref.ref))
}

/**
 * The values this intervention gives the settings of its activities, and of everything they call
 * (feature/20261028-snippets-tab-and-params.md §6). A setting several activities share is asked once.
 */
function InterventionSettings({
  intervention,
  project,
  readOnly,
  onChange,
}: {
  intervention: Intervention
  project: Project
  readOnly: boolean
  onChange: (args: Intervention['args']) => void
}) {
  const lang = project.languages.default
  const rows = interventionParams(project, intervention.id)
  const title = (id: string) => resolve(project.activities[id]?.title, lang, lang) ?? id
  return (
    <fieldset className="tricc-iv-settings" data-testid={`iv-settings-${intervention.id}`}>
      <legend>Settings</legend>
      <p>
        Values for the settings of the activities this intervention lists, and of what they call. A
        value set on a call inside an activity applies below that call only.
      </p>
      <ArgumentForm
        project={project}
        rows={rows}
        values={intervention.args}
        onChange={onChange}
        readOnly={readOnly}
        testId={`iv-arg-${intervention.id}`}
        unsetLabel="Not set"
        inherited={(name) => {
          const row = rows.find((r) => r.name === name)
          const needed = `Needed by ${(row?.activities ?? []).map(title).join(', ')}`
          return {
            from:
              row?.param.default !== undefined
                ? `${needed}. Default: ${showParamValue(row.param.default)}`
                : needed,
          }
        }}
      />
    </fieldset>
  )
}

/** Scope: the interventions this one works with; what they record is not asked again. */
function InterventionScope({
  intervention,
  project,
  readOnly,
  onChange,
}: {
  intervention: Intervention
  project: Project
  readOnly: boolean
  onChange: (requires: Intervention['requires']) => void
}) {
  const lang = project.languages.default
  const others = project.interventions.filter((iv) => iv.id !== intervention.id)
  const chosen = new Set(intervention.requires ?? [])
  return (
    <fieldset className="tricc-iv-scope" data-testid={`iv-scope-${intervention.id}`}>
      <legend>Scope</legend>
      <p>The other interventions this one works with. What they record is in scope here.</p>
      {others.length === 0 && <p>This project has no other intervention.</p>}
      {others.map((iv) => (
        <label key={iv.id} className="tricc-check">
          <input
            type="checkbox"
            data-testid={`iv-scope-${intervention.id}-${iv.id}`}
            checked={chosen.has(iv.id)}
            disabled={readOnly}
            onChange={(e) => {
              const next = new Set(chosen)
              if (e.target.checked) next.add(iv.id)
              else next.delete(iv.id)
              onChange(
                next.size > 0
                  ? project.interventions.map((i) => i.id).filter((id) => next.has(id))
                  : undefined,
              )
            }}
          />
          {resolve(iv.title, lang, lang) ?? iv.id}
        </label>
      ))}
      {[...chosen]
        .filter((id) => !others.some((iv) => iv.id === id))
        .map((id) => (
          <p key={id} className="tricc-field-error">
            “{id}” is not another intervention of this project.{' '}
            {!readOnly && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => onChange((intervention.requires ?? []).filter((r) => r !== id))}
              >
                Remove
              </Button>
            )}
          </p>
        ))}
    </fieldset>
  )
}

function isListedProcess(project: Project, id: string): boolean {
  const activity = project.activities[id]
  return activity ? isProcessActivity(activity) : false
}

/** Swap a process with the previous or next process, leaving any other rows where they are. */
function moveProcess(
  activities: Intervention['activities'],
  ref: string,
  delta: number,
  isProcess: (id: string) => boolean,
): Intervention['activities'] {
  const indexes = activities
    .map((item, index) => (isProcess(item.ref) ? index : -1))
    .filter((index) => index >= 0)
  const from = activities.findIndex((item) => item.ref === ref)
  const pos = indexes.indexOf(from)
  const target = indexes[pos + delta]
  if (pos < 0 || target === undefined) return activities
  const next = activities.map((item) => ({ ...item }))
  const swap = next[from]!
  next[from] = next[target]!
  next[target] = swap
  return next
}
