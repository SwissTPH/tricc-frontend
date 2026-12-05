import { resolve, processOf } from '@tricc/core'

import { useProjectSnapshot } from '../runtime/context.js'

import { CqlExpressionField } from '../cql/CqlExpressionField.js'

import { titleSlug } from './ActivitySettings.js'

import { Button } from '../components/ui/button.js'

/** Read-only view of the activity on its root node, with the way into its settings. */
export function ActivitySummary({
  activityId,
  lang,
  onOpenSettings,
}: {
  activityId: string
  lang: string
  onOpenSettings: () => void
}) {
  const project = useProjectSnapshot()
  const activity = project.activities[activityId]
  if (!activity) return null
  const process = processOf(activity)
  return (
    <div className="tricc-activity-summary" data-testid="activity-summary">
      <p>This node is the activity.</p>
      <dl>
        <dt>Title</dt>
        <dd>{resolve(activity.title, lang, lang) ?? activity.id}</dd>
        <dt>Name</dt>
        <dd>{activity.name ?? `${titleSlug(activity, lang)} (from the title)`}</dd>
        {process && (
          <>
            <dt>CPG process</dt>
            <dd>{process}</dd>
          </>
        )}
        {activity.applicability?.expression && (
          <>
            <dt>Applies when</dt>
            <dd>
              <CqlExpressionField
                id="activity-summary-applicability"
                testId="activity-summary-applicability"
                label="Applies when"
                hideLabel
                value={activity.applicability.expression}
                readOnly
                activityId={activityId}
                onChange={() => {}}
              />
            </dd>
          </>
        )}
      </dl>
      <Button
        variant="outline"
        size="sm"
        type="button"
        data-testid="root-activity-settings"
        onClick={onOpenSettings}
      >
        Activity settings
      </Button>
    </div>
  )
}
