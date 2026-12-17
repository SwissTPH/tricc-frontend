import { useState } from 'react'
import {
  NODE_TYPE_SPECS,
  linkInNames,
  resolve,
  type NodeType,
  type TriccNode,
  type WaitReference,
} from '@tricc/core'
import { useProjectSnapshot } from '../runtime/context.js'
import { ActivityRefField } from '../components/ActivityRefField.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { Input } from '../components/ui/input.js'
import { Textarea } from '../components/ui/textarea.js'

/**
 * The inspector fields of the flow nodes whose meaning tricc_oo shares
 * (feature/20261204-flow-nodes-contract.md §1): Link out, Wait and Create task.
 */

interface FieldProps {
  activityId: string
  node: TriccNode
  readOnly: boolean
  update: (patch: Partial<TriccNode>) => void
}

/** A link-out jumps to a link-in of its own activity, named in its reference. */
export function LinkOutField({ activityId, node, readOnly, update }: FieldProps) {
  const project = useProjectSnapshot()
  const activity = project.activities[activityId]
  const names = activity ? linkInNames(activity) : []
  const value = typeof node.reference === 'string' ? node.reference : ''
  const missing = value !== '' && !names.includes(value)
  return (
    <>
      <label htmlFor="node-link-reference">Jumps to</label>
      <select
        id="node-link-reference"
        data-testid="field-link-reference"
        value={value}
        disabled={readOnly}
        onChange={(e) => update({ reference: e.target.value || undefined })}
      >
        <option value="">Choose a link-in</option>
        {missing && <option value={value}>{value} (not in this activity)</option>}
        {names.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <p>
        {names.length === 0
          ? 'This activity has no link-in yet. Add one, and name it; a link jumps within its activity. Use a goto to go to another activity.'
          : 'A link-in of this activity. Use a goto to go to another activity.'}
      </p>
    </>
  )
}

type WaitKind = 'answers' | 'condition' | 'activity'

/** Which of its three forms a wait reference has; a new wait waits for answers. */
export function waitKindOf(reference: TriccNode['reference']): WaitKind {
  if (Array.isArray(reference)) return 'answers'
  if (reference && typeof reference === 'object')
    return 'activity' in reference ? 'activity' : 'condition'
  return typeof reference === 'string' ? 'condition' : 'answers'
}

const WAIT_KINDS: { kind: WaitKind; label: string }[] = [
  { kind: 'answers', label: 'Answers' },
  { kind: 'condition', label: 'A condition' },
  { kind: 'activity', label: 'A whole activity' },
]

/** A wait holds the flow until answers are given, a condition holds, or an activity has ended. */
export function WaitFields({
  activityId,
  node,
  readOnly,
  update,
  onReveal,
}: FieldProps & { onReveal?: (activityId: string, nodeId: string) => void }) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  const activity = project.activities[activityId]
  // An empty wait keeps the kind just chosen; the component is keyed by node.
  const [chosen, setChosen] = useState<WaitKind | undefined>(undefined)
  const kind = node.reference === undefined && chosen ? chosen : waitKindOf(node.reference)
  const ref = node.reference as WaitReference | string | undefined
  const names = Array.isArray(ref) ? ref : []
  // What a wait can wait for: the named question and calculation nodes of the activity.
  const candidates = activity
    ? activity.nodeOrder
        .map((id) => activity.nodes[id])
        .filter(
          (n): n is TriccNode =>
            Boolean(n?.name) &&
            n!.id !== node.id &&
            ['questions', 'logic', 'data', 'clinical'].includes(
              NODE_TYPE_SPECS[n!.type as NodeType]?.group ?? '',
            ),
        )
    : []
  return (
    <>
      <label htmlFor="node-wait-kind">Waits for</label>
      <select
        id="node-wait-kind"
        data-testid="field-wait-kind"
        value={kind}
        disabled={readOnly}
        onChange={(e) => {
          const next = e.target.value as WaitKind
          if (next === kind) return
          setChosen(next)
          update({ reference: undefined })
        }}
      >
        {WAIT_KINDS.map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.label}
          </option>
        ))}
      </select>
      {kind === 'answers' && (
        <>
          <label htmlFor="node-wait-names">Answers to</label>
          <select
            id="node-wait-names"
            data-testid="field-wait-names"
            multiple
            size={Math.min(6, Math.max(2, candidates.length))}
            value={names}
            disabled={readOnly}
            onChange={(e) => {
              const picked = [...e.target.selectedOptions].map((o) => o.value)
              update({ reference: picked.length > 0 ? picked : undefined })
            }}
          >
            {candidates.map((n) => (
              <option key={n.id} value={n.name!}>
                {resolve(n.label, lang, lang)
                  ? `${resolve(n.label, lang, lang)} (${n.name})`
                  : n.name}
              </option>
            ))}
          </select>
          <p>The flow goes on once each of these has been answered or calculated.</p>
        </>
      )}
      {kind === 'condition' && (
        <CqlExpressionField
          id="node-wait-condition"
          presenceField={`${activityId}/${node.id}/wait`}
          testId="field-wait-condition"
          label="Until — CQL"
          value={
            typeof ref === 'string'
              ? ref
              : ref && typeof ref === 'object' && 'expression' in ref
                ? ref.expression
                : ''
          }
          readOnly={readOnly}
          activityId={activityId}
          {...(onReveal ? { onReveal } : {})}
          onChange={(expression) => update({ reference: expression || undefined })}
        />
      )}
      {kind === 'activity' && (
        <>
          <ActivityRefField
            testId="field-wait-activity"
            label="Until this activity has ended"
            value={ref && typeof ref === 'object' && 'activity' in ref ? ref.activity : undefined}
            project={project}
            readOnly={readOnly}
            exclude={[activityId]}
            onChange={(id) => update({ reference: id ? { activity: id } : undefined })}
          />
          <p>The flow goes on when every end of that activity has been reached.</p>
        </>
      )}
    </>
  )
}

/**
 * Create task (formerly Continue with): when the flow reaches the node and its condition holds,
 * a task is created for the intervention, due after the delay. A dynamic trigger, beside the
 * intervention's own start.
 */
export function CreateTaskFields({ node, readOnly, update }: FieldProps) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  return (
    <>
      <label htmlFor="node-task-intervention">Task for</label>
      <select
        id="node-task-intervention"
        data-testid="field-task-intervention"
        value={node.intervention ?? ''}
        disabled={readOnly}
        onChange={(e) => update({ intervention: e.target.value || undefined })}
      >
        <option value="">Choose an intervention</option>
        {project.interventions.map((iv) => (
          <option key={iv.id} value={iv.id}>
            {resolve(iv.title, lang, lang) ?? iv.id}
          </option>
        ))}
      </select>
      <label htmlFor="node-task-condition">Condition</label>
      <Textarea
        size="sm"
        id="node-task-condition"
        data-testid="field-task-condition"
        value={node.condition ?? ''}
        readOnly={readOnly}
        disabled={readOnly}
        onChange={(e) => update({ condition: e.target.value || undefined })}
      />
      <label htmlFor="node-task-delay">Due after</label>
      <Input
        size="sm"
        id="node-task-delay"
        data-testid="field-task-delay"
        value={node.delay ?? ''}
        placeholder="P3D"
        readOnly={readOnly}
        disabled={readOnly}
        onChange={(e) => update({ delay: e.target.value || undefined })}
      />
      <p>
        An ISO-8601 period, for example P3D. When the flow reaches this node and the condition
        holds, a task is created for the intervention; the health worker picks it up later. This is
        not the UCUM duration used by an intervention start.
      </p>
    </>
  )
}
