import { useState } from 'react'
import { Button } from '../components/ui/button.js'
import { editableFields, withField } from './conflict-fields.js'

/**
 * The side-by-side view of a conflict with the proposal's side editable
 * (feature/20261226-merge-conflicts.md): one row per text, label, expression or option, the
 * guideline's text on the left, the proposal's in a box on the right. Save writes the whole
 * element back with the edited texts.
 */
export function ConflictEditor({
  proposal,
  main,
  lang,
  onSave,
  onCancel,
}: {
  /** The element's value in the proposal. */
  proposal: unknown
  /** Its value in the guideline now. */
  main: unknown
  lang: string
  onSave: (value: unknown) => Promise<void>
  onCancel: () => void
}) {
  const fields = editableFields(proposal, main, lang)
  const [texts, setTexts] = useState(() => fields.map((f) => f.value))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const changed = texts.some((t, i) => t !== fields[i]?.value)

  const save = async () => {
    let value = proposal
    fields.forEach((f, i) => {
      if (texts[i] !== f.value) value = withField(value, f.path, texts[i] ?? '')
    })
    setBusy(true)
    setError(undefined)
    try {
      await onSave(value)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <form
      className="tricc-conflict-edit"
      data-testid="conflict-edit-form"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <table className="tricc-side-by-side tricc-conflict-edit__table">
        <thead>
          <tr>
            <th />
            <th>Guideline now</th>
            <th>With the proposal (editing)</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f, i) => {
            const id = `conflict-edit-${f.path.join('-')}`
            return (
              <tr key={id} data-testid="conflict-edit-field" data-field={f.path.join('.')}>
                <th scope="row">
                  <label htmlFor={id}>{f.label}</label>
                </th>
                <td className="tricc-side-by-side__text">{f.main}</td>
                <td>
                  <textarea
                    id={id}
                    data-testid="conflict-edit-input"
                    rows={Math.min(6, Math.max(1, (texts[i] ?? '').split('\n').length))}
                    value={texts[i] ?? ''}
                    onChange={(event) => {
                      const next = [...texts]
                      next[i] = event.target.value
                      setTexts(next)
                    }}
                  />
                  {f.main !== (texts[i] ?? '') && (
                    <button
                      type="button"
                      className="tricc-conflict-edit__take"
                      data-testid="conflict-edit-take-main"
                      onClick={() => {
                        const next = [...texts]
                        next[i] = f.main
                        setTexts(next)
                      }}
                    >
                      Use the guideline's
                    </button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {error && (
        <p className="tricc-proposal-panel__error" role="alert" data-testid="conflict-edit-error">
          {error}
        </p>
      )}
      <div className="tricc-conflict-edit__actions">
        <Button
          type="submit"
          size="sm"
          data-testid="conflict-edit-save"
          disabled={busy || !changed}
        >
          Save in the proposal
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="conflict-edit-cancel"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}
