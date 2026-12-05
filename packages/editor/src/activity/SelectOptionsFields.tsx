import {
  conceptText,
  designationUse,
  lookupConcept,
  optionConceptKey,
  withConceptText,
  resolve,
  type TriccNode,
  type SelectOption,
} from '@tricc/core'

import { useMutate, useProjectSnapshot } from '../runtime/context.js'

import { NameInput } from '../components/NameInput.js'

import { AnswerPicker } from '../terminology/AnswerPicker.js'

import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'

/** The answers of a choice question: one line each on the node, each with its text or concept. */
export function SelectOptionsFields({
  node,
  lang,
  readOnly,
  update,
}: {
  node: TriccNode
  lang: string
  readOnly: boolean
  update: (patch: Partial<TriccNode>) => void
}) {
  const mutate = useMutate()
  const project = useProjectSnapshot()
  return (
    <fieldset>
      <legend>Answers</legend>
      <p>Each answer is a line on the node. A link from that line follows the answer.</p>
      {(node.options ?? []).length === 0 && (
        <p>This question offers nothing to choose. Add the possible answers.</p>
      )}
      {(node.options ?? []).length > 0 && (
        <>
          <label htmlFor="node-none-option">None of these</label>
          <select
            id="node-none-option"
            data-testid="field-none-option"
            value={(node.options ?? []).find((o) => o.is_none)?.id ?? ''}
            disabled={readOnly}
            onChange={(e) =>
              update({ options: withNone(node.options ?? [], e.target.value || undefined) })
            }
          >
            <option value="">No such answer</option>
            {(node.options ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {conceptText(
                  lookupConcept(project, optionConceptKey(project, o)),
                  'display',
                  lang,
                  project.languages.default,
                ) ??
                  resolve(o.label, lang, lang) ??
                  o.name ??
                  o.id}
              </option>
            ))}
          </select>
          <p>The answer that means none of the others applies, if the question has one.</p>
        </>
      )}
      {(node.options ?? []).map((op) => {
        // An answer with a concept edits the concept's text, shared by every question using it.
        const opKey = optionConceptKey(project, op)
        const opConcept = lookupConcept(project, opKey)
        return (
          <div key={op.id}>
            <label htmlFor={`opt-label-${op.id}`}>Answer</label>
            <Input
              size="sm"
              id={`opt-label-${op.id}`}
              data-testid={`option-label-${op.id}`}
              value={
                opConcept
                  ? (opConcept.designations.find(
                      (d) =>
                        d.language === lang && !d.extension && designationUse(d) === 'q-display',
                    )?.value ?? '')
                  : (resolve(op.label, lang, lang) ?? '')
              }
              placeholder={
                opConcept
                  ? (conceptText(opConcept, 'display', lang, project.languages.default) ?? '')
                  : ''
              }
              readOnly={readOnly}
              disabled={readOnly}
              onChange={(e) => {
                if (opKey && opConcept) {
                  const next = withConceptText(
                    opConcept,
                    'q-display',
                    lang,
                    e.target.value || undefined,
                    project.languages.default,
                  )
                  mutate((tx) => tx.upsertConcept(opKey.system, next))
                  return
                }
                const options = (node.options ?? []).map((o) =>
                  o.id === op.id
                    ? { ...o, label: e.target.value ? { [lang]: e.target.value } : undefined }
                    : o,
                )
                update({ options })
              }}
            />
            <label htmlFor={`opt-name-${op.id}`}>Answer name</label>
            <NameInput
              id={`opt-name-${op.id}`}
              testId={`option-name-${op.id}`}
              value={op.name}
              readOnly={readOnly}
              onChange={(name) => {
                const options = (node.options ?? []).map((o) =>
                  o.id === op.id ? { ...o, name } : o,
                )
                update({ options })
              }}
            />
            <label className="tricc-check">
              <input
                type="checkbox"
                data-testid={`option-none-${op.id}`}
                checked={op.is_none === true}
                disabled={readOnly}
                onChange={(e) =>
                  update({
                    options: withNone(node.options ?? [], e.target.checked ? op.id : undefined),
                  })
                }
              />
              None of these
            </label>
            {!readOnly && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid={`remove-option-${op.id}`}
                onClick={() =>
                  update({ options: (node.options ?? []).filter((o) => o.id !== op.id) })
                }
              >
                Remove answer
              </Button>
            )}
          </div>
        )
      })}
      {!readOnly && (
        <AnswerPicker
          node={node}
          onAdd={(option) => update({ options: [...(node.options ?? []), option] })}
        />
      )}
    </fieldset>
  )
}

export function withNone(options: SelectOption[], noneId: string | undefined): SelectOption[] {
  return options.map((o) => {
    const { is_none: _was, ...rest } = o
    return o.id === noneId ? { ...rest, is_none: true } : rest
  })
}
