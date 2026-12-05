import {
  isCapture,
  isRepeatable,
  defaultShowAs,
  isSelect,
  NODE_TYPE_SPECS,
  hasInternalName,
  lookupConcept,
  nodeConceptKey,
  resolve,
  type TriccNode,
  effectiveParams,
  UCUM_SYSTEM,
} from '@tricc/core'
import { UnitInput } from '../components/UnitInput.js'
import { useMutate, useProjectSnapshot } from '../runtime/context.js'

import { NameInput } from '../components/NameInput.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'

import { ActivityRefField } from '../components/ActivityRefField.js'
import { CONCEPT_NODE_TYPES, ConceptCard } from '../terminology/ConceptCard.js'

import { RepeatFields } from './RepeatFields.js'
import { ShowAsField } from './ShowAsField.js'
import { CalledBy } from './ActivitySettings.js'

import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { WrappingInput } from '../components/WrappingInput.js'
import { Textarea } from '../components/ui/textarea.js'

import { ArgumentForm, inheritedAtCall, rowsFor } from '../blocks/ArgumentForm.js'
import { TERMS } from '../blocks/terms.js'

import { PopulateFields } from './PopulateFields.js'
import { CreateTaskFields, LinkOutField, WaitFields } from './FlowNodeFields.js'
import { SequencePaths } from './SequencePaths.js'
import { ActivitySummary } from './ActivitySummary.js'
import { SelectOptionsFields } from './SelectOptionsFields.js'

/**
 * Node properties.
 *
 * There is deliberately no `save` field — where an answer is persisted follows from its
 * concept (feature/20260825-project-format.md §3.1a), so it is shown as derived,
 * read-only information rather than authored per node.
 */
export function NodeProperties({
  activityId,
  node,
  lang,
  readOnly,
  onReveal,
  onDelete,
  onOpenSettings,
  onOpenActivity,
  onOpenCaller,
  onMoved,
  conceptRequested,
  onConceptOpened,
}: {
  activityId: string
  node: TriccNode
  lang: string
  readOnly: boolean
  onReveal?: (activityId: string, nodeId: string) => void
  onDelete?: () => void
  /** Open another activity (a goto's target). */
  onOpenActivity?: (activityId: string) => void
  /** Present on the root node: the start node is the activity, so it opens the activity settings. */
  onOpenSettings?: () => void
  /** On the root node: open a goto that leads to this activity. */
  onOpenCaller?: (activityId: string, nodeId: string) => void
  /** A prefilled value moved to the retrieval dictionary: the node is gone. */
  onMoved?: (code: string) => void
  /** Ctrl+M asked for the node's concept dialog; `onConceptOpened` says it was opened. */
  conceptRequested?: boolean
  onConceptOpened?: () => void
}) {
  const mutate = useMutate()
  const project = useProjectSnapshot()
  const activityData = project.activities[activityId]

  const update = (patch: Partial<TriccNode>) => {
    mutate((tx) => tx.updateNode(activityId, { ...node, ...patch }))
  }

  const concept = node.concept
    ? project.codeSystems[node.concept.system]?.concepts[node.concept.code]
    : undefined
  const textConcept = CONCEPT_NODE_TYPES.includes(node.type)
    ? lookupConcept(project, nodeConceptKey(project, node))
    : undefined

  // The start node is the activity: it has no fields of its own, only the activity's.
  if (onOpenSettings) {
    return (
      <section aria-labelledby="properties-heading" data-testid="node-properties">
        <h2 id="properties-heading">{node.type}</h2>
        <ActivitySummary activityId={activityId} lang={lang} onOpenSettings={onOpenSettings} />
        <CalledBy project={project} activityId={activityId} onOpenCaller={onOpenCaller} />
      </section>
    )
  }

  return (
    <section aria-labelledby="properties-heading" data-testid="node-properties">
      <h2 id="properties-heading">{node.type}</h2>

      {/* Sequence nodes, decisions and gotos have no business name. A name they carry (from a
          drawing, or generated for a goto) is kept in the file and never shown. */}
      {hasInternalName(node.type) ? null : (
        <>
          <label htmlFor="node-name">Name</label>
          <NameInput
            key={node.id}
            id="node-name"
            testId="field-name"
            value={node.name}
            readOnly={readOnly}
            onChange={(name) => update({ name })}
          />
        </>
      )}

      {CONCEPT_NODE_TYPES.includes(node.type) && (
        <ConceptCard
          activityId={activityId}
          node={node}
          lang={lang}
          readOnly={readOnly}
          onOpenNode={onReveal}
          openRequested={conceptRequested}
          onOpened={onConceptOpened}
        />
      )}

      {/* With a concept, the texts are the concept's and the card above edits them. */}
      {!textConcept && (
        <>
          <label htmlFor="node-label">Label</label>
          <WrappingInput
            size="sm"
            id="node-label"
            data-testid="field-label"
            value={resolve(node.label, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ label: e.target.value ? { [lang]: e.target.value } : undefined })
            }
          />
        </>
      )}

      {(node.type === 'calculate' || node.type === 'count' || node.type === 'add') && (
        <CqlExpressionField
          id="node-calculate"
          testId="field-calculate"
          label="Calculation — CQL"
          value={node.calculate?.expression ?? ''}
          readOnly={readOnly}
          activityId={activityId}
          onReveal={onReveal}
          onChange={(expression) => update({ calculate: expression ? { expression } : undefined })}
        />
      )}

      {NODE_TYPE_SPECS[node.type]?.cqlReference && typeof node.reference !== 'object' && (
        <CqlExpressionField
          id="node-reference"
          testId="field-reference"
          label={node.type === 'rhombus' ? 'Decision — CQL' : 'Applies when — CQL'}
          value={typeof node.reference === 'string' ? node.reference : ''}
          readOnly={readOnly}
          activityId={activityId}
          onReveal={onReveal}
          onChange={(expression) => update({ reference: expression || undefined })}
        />
      )}

      {(node.type === 'integer' || node.type === 'decimal' || node.type === 'quantity') && (
        <>
          <label htmlFor="node-min">Minimum</label>
          <Input
            size="sm"
            id="node-min"
            type="number"
            data-testid="field-min"
            value={node.min ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ min: e.target.value === '' ? undefined : Number(e.target.value) })
            }
          />
          <label htmlFor="node-max">Maximum</label>
          <Input
            size="sm"
            id="node-max"
            type="number"
            data-testid="field-max"
            value={node.max ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ max: e.target.value === '' ? undefined : Number(e.target.value) })
            }
          />
        </>
      )}

      {node.type === 'quantity' && (
        <>
          <label htmlFor="node-unit">Unit</label>
          <Input
            size="sm"
            id="node-unit"
            data-testid="field-unit"
            value={node.unit ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            placeholder="kg"
            onChange={(e) => update({ unit: e.target.value || undefined })}
          />
          <label htmlFor="node-unit-system">Unit system</label>
          <Input
            size="sm"
            id="node-unit-system"
            data-testid="field-unit-system"
            value={node.unit_system ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            placeholder="http://unitsofmeasure.org"
            onChange={(e) => update({ unit_system: e.target.value || undefined })}
          />
          <label htmlFor="node-unit-code">Unit code</label>
          <UnitInput
            size="sm"
            id="node-unit-code"
            testId="field-unit-code"
            value={node.unit_code ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            placeholder="kg"
            check={!node.unit_system || node.unit_system === UCUM_SYSTEM}
            onChange={(unit_code) => update({ unit_code: unit_code || undefined })}
          />
        </>
      )}

      {isCapture(node.type) && (
        <label>
          <input
            type="checkbox"
            data-testid="field-required"
            checked={node.required === true}
            disabled={readOnly}
            onChange={(e) => update({ required: e.target.checked ? true : undefined })}
          />{' '}
          Required
        </label>
      )}

      {(isCapture(node.type) || node.constraint || node.constraintMessage) && (
        <>
          <CqlExpressionField
            id="node-constraint"
            testId="field-constraint"
            label="Constraint — CQL"
            value={node.constraint?.expression ?? ''}
            readOnly={readOnly}
            activityId={activityId}
            onReveal={onReveal}
            onChange={(expression) =>
              update({
                constraint: expression ? { expression } : undefined,
              })
            }
          />
          <label htmlFor="node-constraint-message">Message when the constraint fails</label>
          <Input
            size="sm"
            id="node-constraint-message"
            data-testid="field-constraint-message"
            value={resolve(node.constraintMessage, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({
                constraintMessage: e.target.value ? { [lang]: e.target.value } : undefined,
              })
            }
          />
        </>
      )}

      {!textConcept && (isCapture(node.type) || node.type === 'note' || node.hint || node.help) && (
        <>
          <label htmlFor="node-hint">Hint</label>
          <Input
            size="sm"
            id="node-hint"
            data-testid="field-hint"
            value={resolve(node.hint, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ hint: e.target.value ? { [lang]: e.target.value } : undefined })
            }
          />
          <label htmlFor="node-help">Help</label>
          <Textarea
            size="sm"
            id="node-help"
            data-testid="field-help"
            value={resolve(node.help, lang, lang) ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({ help: e.target.value ? { [lang]: e.target.value } : undefined })
            }
          />
        </>
      )}

      {isSelect(node.type) && node.type !== 'select_yesno' && (
        <SelectOptionsFields node={node} lang={lang} readOnly={readOnly} update={update} />
      )}

      {node.type === 'select_yesno' && (
        <p>Yes and no are the answers. You do not list them separately.</p>
      )}

      {node.type === 'acknowledge' && (
        <p>
          The health worker sees this message and must select “OK. Please continue.” before
          continuing.
        </p>
      )}

      {(node.type === 'diagnosis' || node.type === 'proposed_diagnosis') && (
        <>
          <label htmlFor="node-severity">Severity</label>
          <select
            id="node-severity"
            data-testid="field-severity"
            value={node.severity ?? ''}
            disabled={readOnly}
            onChange={(e) =>
              update({
                severity: (e.target.value || undefined) as TriccNode['severity'],
              })
            }
          >
            <option value="">Not set</option>
            <option value="light">Light</option>
            <option value="mild">Mild</option>
            <option value="moderate">Moderate</option>
            <option value="severe">Severe</option>
          </select>
          <label htmlFor="node-priority">Priority</label>
          <Input
            size="sm"
            id="node-priority"
            type="number"
            data-testid="field-priority"
            value={node.priority ?? ''}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) =>
              update({
                priority: e.target.value === '' ? undefined : Number(e.target.value),
              })
            }
          />
        </>
      )}

      {node.type === 'populate' && (
        <PopulateFields
          activityId={activityId}
          node={node}
          readOnly={readOnly}
          update={update}
          {...(onMoved ? { onMoved } : {})}
        />
      )}

      {node.type === 'create_task' && (
        <CreateTaskFields activityId={activityId} node={node} readOnly={readOnly} update={update} />
      )}

      {node.type === 'link_out' && (
        <LinkOutField activityId={activityId} node={node} readOnly={readOnly} update={update} />
      )}

      {node.type === 'wait' && (
        <WaitFields
          key={node.id}
          activityId={activityId}
          node={node}
          readOnly={readOnly}
          update={update}
          {...(onReveal ? { onReveal } : {})}
        />
      )}

      {node.type === 'goto' && (
        <>
          <ActivityRefField
            testId="field-link"
            label="Goes to"
            value={node.link}
            project={project}
            readOnly={readOnly}
            // Only normal activities: a process activity is an entry point chained by the
            // process mechanism, not something to jump into. tricc_oo documents the same
            // rule (feature/goto-snippet-injection.md), but nothing there enforces it.
            kind="activity"
            exclude={[activityId]}
            onChange={(link) => update({ link })}
          />
          {onOpenActivity && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="goto-open"
              disabled={!node.link || !project.activities[node.link]}
              title="The button on the node does the same"
              onClick={() => node.link && onOpenActivity(node.link)}
            >
              Open activity
            </Button>
          )}
          {node.link && project.activities[node.link] && rowsFor(project, node.link).length > 0 && (
            <CallArguments
              activityId={activityId}
              node={node}
              readOnly={readOnly}
              onChange={(args) => update({ args })}
            />
          )}
        </>
      )}

      {node.type === 'block' && (
        <>
          <p className="tricc-palette__hint">{TERMS.blockOrGoto}</p>
          <details className="tricc-blocks__naming" data-testid="block-naming">
            <summary>Using this block several times</summary>
            <ul>
              {TERMS.naming.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
          <ActivityRefField
            testId="field-block"
            label="Uses the block"
            value={node.link}
            project={project}
            readOnly={readOnly}
            kind="block"
            exclude={[activityId]}
            onChange={(link) => update({ link })}
          />
          {onOpenActivity && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="block-open"
              disabled={!node.link || !project.activities[node.link]}
              onClick={() => node.link && onOpenActivity(node.link)}
            >
              Open block
            </Button>
          )}
          {node.link && project.activities[node.link] && (
            <CallArguments
              activityId={activityId}
              node={node}
              readOnly={readOnly}
              onChange={(args) => update({ args })}
            />
          )}
        </>
      )}

      {isRepeatable(node.type) && (
        <RepeatFields node={node} readOnly={readOnly} idPrefix="node" onChange={update} />
      )}

      {(node.type === 'goto' || node.type === 'block') && (
        <ShowAsField
          value={node}
          resolved={defaultShowAs(node, project)}
          defaultFrom={node.type === 'goto' ? 'the activity' : 'the block'}
          readOnly={readOnly}
          idPrefix="node"
          onChange={update}
        />
      )}

      <label htmlFor="node-intent">Relevance — what it should do</label>
      <Input
        size="sm"
        id="node-intent"
        data-testid="field-relevance-intent"
        value={resolve(node.relevance?.intent, lang, lang) ?? ''}
        readOnly={readOnly}
        disabled={readOnly}
        onChange={(e) =>
          update({
            relevance: mergeExpression(node.relevance, {
              intent: e.target.value ? { [lang]: e.target.value } : undefined,
            }),
          })
        }
      />

      <CqlExpressionField
        id="node-expression"
        testId="field-relevance-expression"
        label="Relevance — CQL"
        rows={2}
        value={node.relevance?.expression ?? ''}
        readOnly={readOnly}
        activityId={activityId}
        onReveal={onReveal}
        onChange={(expression) =>
          update({
            relevance: mergeExpression(node.relevance, {
              expression: expression || undefined,
            }),
          })
        }
      />

      {/* Derived, never authored here. */}
      <p data-testid="persistence-derived">
        Stored as:{' '}
        {concept?.targetResource
          ? `${concept.targetResource}${concept.targetPath ? `.${concept.targetPath}` : ''}`
          : (concept?.conceptType ?? 'not determined until a concept is bound')}
      </p>

      {activityData && Object.values(activityData.edges).some((e) => e.target === node.id) && (
        <SequencePaths
          activityId={activityId}
          activity={activityData}
          lang={lang}
          nodeId={node.id}
          sequenceDriven={node.type === 'calculate' && !node.calculate?.expression?.trim()}
          onReveal={onReveal}
        />
      )}

      {!readOnly && onDelete && (
        <Button
          variant="destructive"
          size="sm"
          type="button"
          data-testid={`delete-${node.id}`}
          onClick={onDelete}
        >
          Delete node
        </Button>
      )}
    </section>
  )
}

/** The values of a call (Use block, Go to activity), as a form built from the target's parameters. */
function CallArguments({
  activityId,
  node,
  readOnly,
  onChange,
}: {
  activityId: string
  node: TriccNode
  readOnly: boolean
  onChange: (args: TriccNode['args']) => void
}) {
  const project = useProjectSnapshot()
  const bindable = effectiveParams(project, activityId).map((e) => e.name)
  return (
    <fieldset className="tricc-call-args" data-testid="call-args">
      <legend>Settings for this use</legend>
      <ArgumentForm
        project={project}
        rows={rowsFor(project, node.link!)}
        values={node.args}
        onChange={onChange}
        readOnly={readOnly}
        testId="call-arg"
        inherited={inheritedAtCall(project, activityId)}
        bindable={bindable}
      />
    </fieldset>
  )
}

function mergeExpression(
  current: TriccNode['relevance'],
  patch: { intent?: Record<string, string> | undefined; expression?: string | undefined },
): TriccNode['relevance'] {
  const next = { ...current, ...patch }
  if (patch.intent === undefined && 'intent' in patch) delete next.intent
  if (patch.expression === undefined && 'expression' in patch) delete next.expression
  const hasIntent = next.intent && Object.keys(next.intent).length > 0
  const hasExpr = next.expression && next.expression !== ''
  return hasIntent || hasExpr ? next : undefined
}

/** Mark one answer as "none of these" (or none of them): at most one per question. */
