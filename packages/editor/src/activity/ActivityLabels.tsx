import {
  CPG_PROCESSES,
  collectLabels,
  isProcessLabel,
  ordinaryActivityPlan,
  processLabels,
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
 * CPG process names offered first. A process label is a process chip; X clears the process labels
 * and keeps the others. No process label: an ordinary activity. On a drawn segment page (rooted by
 * `start`) clearing them makes it an ordinary activity, and the interventions that listed it get a
 * segment row instead, in one command.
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
  const others = collectLabels([
    ...Object.values(project.activities).map((a) => a.labels),
    ...project.interventions.map((iv) => iv.labels),
  ]).filter((l) => !isProcessLabel(l))
  const setLabels = (next: string[]) => {
    const plan = ordinaryActivityPlan(project, activity.id, next)
    mutate((tx) => {
      tx.setActivityLabels(activity.id, next.length > 0 ? next : undefined)
      if (!plan) return
      tx.updateNode(activity.id, plan.root)
      for (const iv of plan.interventions) tx.updateIntervention(iv)
    })
  }
  const hasProcess = processLabels(activity).length > 0
  return (
    <div className="tricc-activity-labels" data-testid={`${testId}-field`}>
      <LabelsField
        size="small"
        value={labels}
        suggestions={[...CPG_PROCESSES, ...others]}
        disabled={readOnly}
        testId={testId}
        openOnFocus
        helperText="A CPG process name is a process label: the activity is meant to run as a segment of that process."
        chipKind={(label) => (isProcessLabel(label) ? 'process' : undefined)}
        onChange={setLabels}
      />
      {hasProcess && !readOnly && (
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          data-testid={`${testId}-clear-process`}
          aria-label="Clear the process labels"
          title="Clear the process labels (the other labels stay): an ordinary activity"
          onClick={() => setLabels(withoutProcessLabels(labels))}
        >
          <Icon name="close" size={18} />
        </Button>
      )}
    </div>
  )
}
