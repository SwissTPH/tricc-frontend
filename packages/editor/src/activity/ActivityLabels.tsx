import {
  activityKind,
  collectLabels,
  isProcessLabel,
  legacyProcess,
  ordinaryActivityPlan,
  processChoices,
  processLabels,
  processOf,
  withoutProcessLabels,
  type Activity,
  type Project,
} from '@tricc/core'
import { useMutate } from '../runtime/context.js'
import { LabelsField } from '../components/LabelsField.js'
import { Button } from '../components/ui/button.js'
import { Icon } from '../theme/Icon.js'

/**
 * The Labels picker of an activity (feature/20261224-segments-and-dispatch.md §3): free tags, the
 * process names (CPG, then the project's custom processes) offered first. A process label is a
 * process chip; X clears the process labels and keeps the others.
 *
 * A drawn segment page (rooted by `start`) keeps its `process:` as written (contract C3): it shows
 * as "Starts <process>" with its own X. Clearing it makes the page an ordinary activity, and each
 * intervention that listed it gets `segments:`, all its drawn pages turned into rows (C5), in one
 * command.
 *
 * An `activity_start` page that still has a `process:` from before labels counts it as a process
 * label (tricc_oo `activity_labels`): it shows as "Process <name>", and X clears it with the
 * process labels.
 */
export function ActivityLabelsField({
  activity,
  project,
  readOnly,
  testId,
}: {
  activity: Activity
  project: Project
  readOnly: boolean
  testId: string
}) {
  const mutate = useMutate()
  const labels = activity.labels ?? []
  const processes = project.processes
  const isProcess = (l: string) => isProcessLabel(l, processes)
  const others = collectLabels([
    ...Object.values(project.activities).map((a) => a.labels),
    ...project.interventions.map((iv) => iv.labels),
  ]).filter((l) => !isProcess(l))
  const drawn = activityKind(activity) === 'process'
  const setLabels = (next: string[]) =>
    mutate((tx) => tx.setActivityLabels(activity.id, next.length > 0 ? next : undefined))
  /** A drawn page without its process: an ordinary activity, with segment rows instead. */
  const makeOrdinary = () => {
    const plan = ordinaryActivityPlan(project, activity.id)
    const rest = withoutProcessLabels(labels, processes)
    mutate((tx) => {
      tx.setActivityProcess(activity.id, undefined)
      if (rest.length !== labels.length)
        tx.setActivityLabels(activity.id, rest.length > 0 ? rest : undefined)
      if (!plan) return
      tx.updateNode(activity.id, plan.root)
      for (const iv of plan.interventions) tx.updateIntervention(iv)
    })
  }
  const hasProcess = processLabels(activity, processes).length > 0
  const pageProcess = drawn ? processOf(activity, processes) : undefined
  const legacy = drawn ? undefined : legacyProcess(activity, processes)
  /** Clear the process labels, and the legacy `process:` with them (one undo step). */
  const clearProcessLabels = () =>
    mutate((tx) => {
      const rest = withoutProcessLabels(labels, processes)
      if (rest.length !== labels.length)
        tx.setActivityLabels(activity.id, rest.length > 0 ? rest : undefined)
      if (legacy) tx.setActivityProcess(activity.id, undefined)
    })
  return (
    <div className="tricc-activity-labels" data-testid={`${testId}-field`}>
      {drawn && (
        <span
          className="tricc-nav__process"
          data-testid={`${testId}-page-process`}
          title="A drawn segment page: the process it starts, as written in its file"
        >
          Starts {pageProcess ?? 'main'}
        </span>
      )}
      {legacy && (
        <span
          className="tricc-nav__process"
          data-testid={`${testId}-legacy-process`}
          title="The process: of this page, from before labels: read as a process label"
        >
          Process {legacy}
        </span>
      )}
      <LabelsField
        size="small"
        value={labels}
        suggestions={[...processChoices(processes), ...others]}
        disabled={readOnly}
        testId={testId}
        openOnFocus
        helperText="A process name is a process label: the activity is meant to run as a segment of that process."
        chipKind={(label) => (isProcess(label) ? 'process' : undefined)}
        onChange={setLabels}
      />
      {(hasProcess || drawn) && !readOnly && (
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          data-testid={`${testId}-clear-process`}
          aria-label={drawn ? 'Clear the process of this page' : 'Clear the process labels'}
          title={
            drawn
              ? 'Clear the process: an ordinary activity, run by a segment row of each intervention that listed it'
              : 'Clear the process labels (the other labels stay): an ordinary activity'
          }
          onClick={() => (drawn ? makeOrdinary() : clearProcessLabels())}
        >
          <Icon name="close" size={18} />
        </Button>
      )}
    </div>
  )
}
