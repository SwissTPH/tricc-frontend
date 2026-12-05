import { type TriccEdge } from '@tricc/core'

import { useEditorPreferences, useMutate, useProjectSnapshot } from '../runtime/context.js'

import { CqlExpressionField } from '../cql/CqlExpressionField.js'

import { branchKindOf, type BranchKind } from './canvas/BranchEdge.js'
import { answerCode, answerEdgeCaption } from './canvas/answer.js'

import { Input } from '../components/ui/input.js'

const BRANCH_CHOICES: { kind: BranchKind; label: string; value: string | undefined }[] = [
  { kind: 'unconditional', label: 'Unconditional', value: undefined },
  { kind: 'yes', label: 'Yes', value: 'yes' },
  { kind: 'no', label: 'No', value: 'no' },
  { kind: 'continue', label: 'Continue', value: 'continue' },
]

/**
 * Branch semantics as a typed choice rather than free text. Free-typing `yes` into a
 * condition field is the most common draw.io authoring error this removes.
 */
export function EdgeProperties({
  activityId,
  edge,
  readOnly,
  onReveal,
}: {
  activityId: string
  edge: TriccEdge
  readOnly: boolean
  onReveal?: (activityId: string, nodeId: string) => void
}) {
  const mutate = useMutate()
  const project = useProjectSnapshot()
  const { labelChars } = useEditorPreferences()
  const lang = project.languages.default
  const source = project.activities[activityId]?.nodes[edge.source]
  const followed = answerEdgeCaption(source, edge.value, lang, project, labelChars)
  const kind = branchKindOf(edge.value)

  const set = (value: string | undefined) => {
    mutate((tx) => tx.updateEdge(activityId, { ...edge, value }))
  }

  return (
    <section aria-labelledby="edge-heading" data-testid="edge-properties">
      <h2 id="edge-heading">Connection</h2>
      <p>
        {edge.source} → {edge.target}
      </p>

      <label htmlFor="edge-kind">Branch</label>
      <select
        id="edge-kind"
        data-testid="field-branch-kind"
        value={kind}
        disabled={readOnly}
        onChange={(e) => {
          const next = e.target.value as BranchKind
          if (next === 'score') set('1')
          else if (next === 'condition')
            set(edge.value && branchKindOf(edge.value) === 'condition' ? edge.value : 'true')
          else set(BRANCH_CHOICES.find((c) => c.kind === next)?.value)
        }}
      >
        {BRANCH_CHOICES.map((c) => (
          <option key={c.kind} value={c.kind}>
            {c.label}
          </option>
        ))}
        <option value="score">Score</option>
        <option value="condition">Condition</option>
      </select>

      {kind === 'score' && (
        <>
          <label htmlFor="edge-score">Score</label>
          <Input
            size="sm"
            id="edge-score"
            type="number"
            data-testid="field-branch-score"
            value={edge.value ?? '1'}
            disabled={readOnly}
            onChange={(e) => set(e.target.value)}
          />
        </>
      )}

      {followed && answerCode(edge.value) && (
        <p data-testid="edge-answer">Follows {followed.title}.</p>
      )}

      {kind === 'condition' && (
        <CqlExpressionField
          id="edge-condition"
          testId="field-branch-condition"
          label="Condition — CQL"
          rows={2}
          value={edge.value ?? ''}
          readOnly={readOnly}
          activityId={activityId}
          onReveal={onReveal}
          onChange={(expression) => set(expression)}
        />
      )}
    </section>
  )
}
