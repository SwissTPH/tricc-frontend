import { useState } from 'react'
import {
  conceptFlavours,
  conceptText,
  defaultCodeSystem,
  lookupConcept,
  optionConceptKey,
  resolve,
  type ConceptKey,
  type Expression,
  type SelectOption,
  type TriccNode,
} from '@tricc/core'
import { useProjectSnapshot } from '../runtime/context.js'
import { Dialog, BinIcon } from '../components/Dialog.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { Icon } from '../theme/Icon.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { AnswerPicker } from '../terminology/AnswerPicker.js'
import { ConceptDialog, type ConceptTarget } from '../terminology/ConceptDialog.js'
import { withNone } from './answers.js'

/** The picker value of the default flavour (a select item cannot have an empty value). */
const DEFAULT_FLAVOUR = ''

/**
 * The answers of a question, one row each (feature/20261229-answers-dialog.md §1.1): the concept
 * and its code, the flavour of the concept the answer shows, when the answer is offered
 * (`relevance`, "Enable when"), and the answer processed as `None`. Every edit is stored at once,
 * one undo step each; there is nothing to save.
 */
export function AnswersDialog({
  activityId,
  node,
  readOnly,
  onChange,
  onClose,
  onReveal,
}: {
  activityId: string
  node: TriccNode
  readOnly: boolean
  /** The question's new answers. */
  onChange: (options: SelectOption[]) => void
  onClose: () => void
  onReveal?: (activityId: string, nodeId: string) => void
}) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  const options = node.options ?? []
  const [conceptDialog, setConceptDialog] = useState<{
    optionId: string
    target: ConceptTarget
  } | null>(null)

  const replace = (id: string, next: SelectOption) =>
    onChange(options.map((o) => (o.id === id ? next : o)))
  const move = (index: number, by: number) => {
    const next = [...options]
    const [item] = next.splice(index, 1)
    next.splice(index + by, 0, item!)
    onChange(next)
  }

  return (
    <Dialog
      testId="answers-dialog"
      titleId="answers-dialog-title"
      title={`Answers of ${node.name ?? node.id}`}
      onClose={onClose}
      autoFocus={false}
    >
      {options.length === 0 ? (
        <p data-testid="answers-empty">This question offers nothing to choose. Add the answers.</p>
      ) : (
        <table className="tricc-segments__table tricc-answers" data-testid="answers-table">
          <thead>
            <tr>
              <th scope="col">Concept</th>
              <th scope="col">Code</th>
              <th scope="col">Flavour</th>
              <th scope="col">Enable when</th>
              <th scope="col">Processed as None</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {options.map((op, index) => {
              const key: ConceptKey | undefined = optionConceptKey(project, op)
              const concept = lookupConcept(project, key)
              const text =
                conceptText(concept, 'q-display', lang, lang, { flavour: op.flavour }) ||
                resolve(op.label, lang, lang) ||
                op.name ||
                op.id
              const flavours = concept ? conceptFlavours(concept) : []
              return (
                <tr key={op.id} data-testid={`answer-row-${op.id}`}>
                  <td>
                    {concept && key ? (
                      <Button
                        variant="link"
                        size="sm"
                        type="button"
                        data-testid={`answer-concept-${op.id}`}
                        title="Open the concept: its texts are shared by every question using it"
                        onClick={() =>
                          setConceptDialog({
                            optionId: op.id,
                            target: { key, ...(op.flavour ? { flavour: op.flavour } : {}) },
                          })
                        }
                      >
                        {text}
                      </Button>
                    ) : (
                      <span className="tricc-answers__inline">
                        <Input
                          size="sm"
                          aria-label="Answer text"
                          data-testid={`option-label-${op.id}`}
                          value={resolve(op.label, lang, lang) ?? ''}
                          readOnly={readOnly}
                          disabled={readOnly}
                          onChange={(e) =>
                            replace(op.id, {
                              ...op,
                              label: e.target.value ? { [lang]: e.target.value } : undefined,
                            })
                          }
                        />
                        {!readOnly && (
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            data-testid={`answer-concept-create-${op.id}`}
                            onClick={() =>
                              setConceptDialog({
                                optionId: op.id,
                                target: {
                                  draft: {
                                    system: defaultCodeSystem(project)?.url ?? '',
                                    code: op.name ?? '',
                                    display: resolve(op.label, lang, lang) ?? op.name ?? '',
                                    designations: [],
                                  },
                                },
                              })
                            }
                          >
                            Create concept
                          </Button>
                        )}
                      </span>
                    )}
                  </td>
                  <td>
                    <code data-testid={`answer-code-${op.id}`}>{key?.code ?? op.name ?? ''}</code>
                  </td>
                  <td>
                    {concept && (flavours.length > 0 || op.flavour) ? (
                      <select
                        aria-label="Flavour"
                        data-testid={`answer-flavour-${op.id}`}
                        value={op.flavour ?? DEFAULT_FLAVOUR}
                        disabled={readOnly}
                        onChange={(e) => {
                          const { flavour: _old, ...rest } = op
                          replace(
                            op.id,
                            e.target.value ? { ...rest, flavour: e.target.value } : rest,
                          )
                        }}
                      >
                        <option value={DEFAULT_FLAVOUR}>Default</option>
                        {flavours.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                        {op.flavour && !flavours.includes(op.flavour) && (
                          <option value={op.flavour}>{op.flavour} — not in the concept</option>
                        )}
                      </select>
                    ) : (
                      <span className="tricc-segments__none">Default</span>
                    )}
                  </td>
                  <td className="tricc-answers__when">
                    <Input
                      size="sm"
                      aria-label="Enable when — what it should do"
                      placeholder="Always offered"
                      data-testid={`answer-relevance-intent-${op.id}`}
                      value={resolve(op.relevance?.intent, lang, lang) ?? ''}
                      readOnly={readOnly}
                      disabled={readOnly}
                      onChange={(e) =>
                        replace(
                          op.id,
                          withRelevance(op, {
                            intent: e.target.value ? { [lang]: e.target.value } : undefined,
                          }),
                        )
                      }
                    />
                    <CqlExpressionField
                      id={`answer-relevance-${op.id}`}
                      testId={`answer-relevance-${op.id}`}
                      presenceField={`${activityId}/${node.id}/options/${op.id}/relevance`}
                      label="Enable when — CQL"
                      hideLabel
                      rows={1}
                      value={op.relevance?.expression ?? ''}
                      readOnly={readOnly}
                      activityId={activityId}
                      onReveal={onReveal}
                      onChange={(expression) =>
                        replace(op.id, withRelevance(op, { expression: expression || undefined }))
                      }
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label="Processed as None"
                      title="Processed as None: choosing it means no other answer is selected"
                      data-testid={`option-none-${op.id}`}
                      checked={op.is_none === true}
                      disabled={readOnly}
                      onChange={(e) =>
                        onChange(withNone(options, e.target.checked ? op.id : undefined))
                      }
                    />
                  </td>
                  <td className="tricc-segments__actions">
                    {!readOnly && (
                      <>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          type="button"
                          aria-label="Move up"
                          title="Move up"
                          data-testid={`answer-up-${op.id}`}
                          disabled={index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <Icon name="arrow_upward" size={18} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          type="button"
                          aria-label="Move down"
                          title="Move down"
                          data-testid={`answer-down-${op.id}`}
                          disabled={index === options.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <Icon name="arrow_downward" size={18} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-destructive hover:text-destructive"
                          type="button"
                          aria-label="Remove this answer"
                          title="Remove this answer (its concept stays)"
                          data-testid={`remove-option-${op.id}`}
                          onClick={() => onChange(options.filter((o) => o.id !== op.id))}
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
      {!readOnly && <AnswerPicker node={node} onAdd={(option) => onChange([...options, option])} />}
      {conceptDialog && (
        <ConceptDialog
          target={conceptDialog.target}
          onClose={() => setConceptDialog(null)}
          onSaved={(saved) => {
            if (!('draft' in conceptDialog.target)) return
            // A concept made from an answer takes its text; in the default dictionary the
            // answer's name is the link, elsewhere it is an explicit reference.
            const op = options.find((o) => o.id === conceptDialog.optionId)
            if (!op) return
            const { label: _label, ...rest } = op
            const home = defaultCodeSystem(project)?.url
            replace(
              op.id,
              saved.system === home
                ? { ...rest, name: saved.code }
                : { ...rest, concept: { system: saved.system, code: saved.code } },
            )
          }}
        />
      )}
    </Dialog>
  )
}

/** The answer with its condition changed; an empty condition is removed. */
function withRelevance(
  op: SelectOption,
  patch: { intent?: Record<string, string>; expression?: string },
): SelectOption {
  const next: Expression = { ...op.relevance, ...patch } as Expression
  if ('intent' in patch && patch.intent === undefined) delete next.intent
  if ('expression' in patch && patch.expression === undefined) delete next.expression
  const { relevance: _old, ...rest } = op
  const empty = !(next.intent && Object.keys(next.intent).length) && !next.expression
  return empty ? rest : { ...rest, relevance: next }
}
