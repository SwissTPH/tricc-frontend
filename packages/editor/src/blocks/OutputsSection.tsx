import {
  blockFields,
  conceptText,
  isBlockOutput,
  lookupConcept,
  nodeConceptKey,
  resolve,
  type Project,
} from '@tricc/core'
import { useMutate } from '../runtime/context.js'
import { Button } from '../components/ui/button.js'

/**
 * Block settings, Outputs (feature/20261106-block-outputs-and-abstract-concepts.md §1.2): every
 * inner input and calculation in canvas order, checked when it is given back. No `outputs` key:
 * all are checked; the key is written only once a box is unchecked (it then lists the checked
 * names). Check all removes it, Uncheck all writes `outputs: []`.
 */
export function OutputsSection({
  project,
  activityId,
  readOnly,
}: {
  project: Project
  activityId: string
  readOnly: boolean
}) {
  const mutate = useMutate()
  const block = project.activities[activityId]
  if (!block) return null
  const lang = project.languages.default
  const fields = blockFields(block)
  const set = (outputs: string[] | undefined) =>
    mutate((tx) => tx.setBlockOutputs(activityId, outputs))
  const toggle = (name: string, checked: boolean) => {
    const current = fields.filter((f) => isBlockOutput(block, f.name)).map((f) => f.name)
    const next = checked
      ? fields.map((f) => f.name).filter((n) => n === name || current.includes(n))
      : current.filter((n) => n !== name)
    set(next.length === fields.length ? undefined : next)
  }

  return (
    <fieldset className="tricc-params" data-testid="outputs-section">
      <legend>Outputs</legend>
      {fields.length === 0 ? (
        <p data-testid="outputs-none">
          This block has no input or calculation, so it gives nothing back.
        </p>
      ) : (
        <>
          <p className="tricc-params__note" data-testid="outputs-note">
            {block.outputs === undefined
              ? 'No outputs chosen: every input and calculation of this block can be read after it. Uncheck the ones to keep internal.'
              : 'Checked fields can be read after the block, by their names at each use. Unchecked ones stay internal.'}
          </p>
          <ul className="tricc-params__list">
            {fields.map((f) => {
              const node = block.nodes[f.nodeId]!
              const concept = lookupConcept(project, nodeConceptKey(project, node))
              const label =
                conceptText(concept, 'display', lang, lang) ?? resolve(node.label, lang, lang)
              return (
                <li key={f.name} className="tricc-params__row" data-testid={`output-${f.name}`}>
                  <label className="tricc-check">
                    <input
                      type="checkbox"
                      data-testid={`output-check-${f.name}`}
                      checked={isBlockOutput(block, f.name)}
                      disabled={readOnly}
                      onChange={(e) => toggle(f.name, e.target.checked)}
                    />
                    <code>{f.name}</code>
                  </label>{' '}
                  {label && <span>{label}</span>}{' '}
                  <span className="tricc-badge">
                    {f.kind === 'input' ? 'Input' : 'Calculation'}
                  </span>
                </li>
              )
            })}
          </ul>
          {!readOnly && (
            <div>
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid="outputs-check-all"
                disabled={block.outputs === undefined}
                onClick={() => set(undefined)}
              >
                Check all
              </Button>{' '}
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid="outputs-uncheck-all"
                disabled={block.outputs?.length === 0}
                onClick={() => set([])}
              >
                Uncheck all
              </Button>
            </div>
          )}
        </>
      )}
    </fieldset>
  )
}
