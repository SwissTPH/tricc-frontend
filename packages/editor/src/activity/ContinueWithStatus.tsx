import { continueWithStatus, withFollowUp, type Project, type TriccNode } from '@tricc/core'
import { useMutate } from '../runtime/context.js'
import { Button } from '../components/ui/button.js'

/**
 * On a `continue_with` node: whether its target intervention has the follow-up start it
 * describes. tricc_oo builds follow-ups only from that start (`start: on: follow_up` in
 * tricc.yaml), so the start is the one source of truth and this node offers to write it
 * (fix/20261123-follow-up-start-lost.md).
 */
export function ContinueWithStatus({
  project,
  activityId,
  node,
  readOnly,
}: {
  project: Project
  activityId: string
  node: TriccNode
  readOnly: boolean
}) {
  const mutate = useMutate()
  const rows = continueWithStatus(project, activityId, node)
  const known = project.interventions.some((iv) => iv.id === node.intervention)
  if (rows.length === 0 && !known) return null
  return (
    <div className="tricc-continue-status" data-testid="continue-status">
      {rows.length === 0 && (
        <p>
          No intervention reaches this activity yet, so this node starts nothing. Follow-ups are set
          on the intervention: “Follow-up of” in its settings.
        </p>
      )}
      {rows.map((row) => (
        <div
          key={`${row.parent}-${row.target}`}
          className="tricc-continue-status__row"
          data-testid={`continue-status-${row.parent}`}
          data-state={row.state}
        >
          <span>
            {row.state === 'matches'
              ? `✓ ${row.target} is a follow-up of ${row.parent}, due ${row.current?.due ?? '?'}.`
              : row.state === 'differs'
                ? `${row.target} follows ${row.parent} with another condition or due (${row.current?.due ?? 'no due'}). The intervention's start is what is exported.`
                : `${row.target} has no follow-up start on ${row.parent}: nothing is exported for this node.`}
          </span>
          {row.state !== 'matches' && !readOnly && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid={`continue-apply-${row.parent}`}
              disabled={!row.proposed.due}
              title={
                row.proposed.due
                  ? `Write start: on follow_up of ${row.parent}, due ${row.proposed.due}, on ${row.target}`
                  : 'The delay is not an ISO-8601 period that converts to a UCUM duration.'
              }
              onClick={() => {
                const target = project.interventions.find((iv) => iv.id === row.target)
                if (target)
                  mutate((tx) => tx.updateIntervention(withFollowUp(target, row.proposed)))
              }}
            >
              {row.state === 'missing' ? 'Create follow-up start' : 'Update follow-up start'}
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}
