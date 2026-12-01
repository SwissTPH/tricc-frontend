import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  calculateCodeSystem,
  planRetrievalSave,
  projectRetrievals,
  RETRIEVAL_CODE,
  retrievalUsage,
  type Retrieval,
} from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot } from '../runtime/context.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { RetrievalFields } from './RetrievalFields.js'

/**
 * A retrieval of the logic library (feature/20261201-calculate-functions.md §4): the same form
 * as before (where, what, which concept, how far back), saved as a `define "#code"` with its
 * tags. The label goes to the calculate concept with the same code.
 */
export function RetrievalDialog({
  code,
  onClose,
}: {
  /** The retrieval shown; undefined: a new one. */
  code?: string
  onClose: () => void
}) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const existing = code ? projectRetrievals(project).find((r) => r.code === code) : undefined
  const [draftCode, setDraftCode] = useState(code ?? '#')
  const [label, setLabel] = useState(existing?.label ?? '')
  const [retrieval, setRetrieval] = useState<Retrieval>(
    existing?.retrieval ?? { context: 'patient' },
  )
  const uses = code ? retrievalUsage(project, code).length : 0
  const taken = !code && projectRetrievals(project).some((r) => r.code === draftCode.trim())

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[data-slot="select-content"]')) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const trimmed = draftCode.trim()
  const error = !RETRIEVAL_CODE.test(trimmed)
    ? 'A retrieval code is # followed by lowercase letters, digits and _, like #age_months.'
    : taken
      ? `There is already a retrieval ${trimmed}.`
      : undefined

  const save = () => {
    if (error) return
    const plan = planRetrievalSave(project, {
      code: trimmed,
      label: label.trim(),
      retrieval,
      ...(calculateCodeSystem(project)?.concepts[trimmed]?.designations
        ? { designations: calculateCodeSystem(project)!.concepts[trimmed]!.designations }
        : {}),
    })
    mutate((tx) => tx.saveRetrieval(plan))
    onClose()
  }

  const remove = () => {
    if (!existing?.library) return
    mutate((tx) =>
      tx.removeRetrieval(existing.library!, existing.code, calculateCodeSystem(project)?.url),
    )
    onClose()
  }

  return createPortal(
    <div
      className="tricc-library-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="tricc-library-modal__card tricc-library-modal__card--wide tricc-concept-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="retrieval-dialog-title"
        data-testid="retrieval-dialog"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <h2 id="retrieval-dialog-title">{code ? `Retrieval ${code}` : 'New retrieval'}</h2>
          <label htmlFor="retrieval-code">Code</label>
          <Input
            id="retrieval-code"
            size="sm"
            data-testid="retrieval-code"
            value={draftCode}
            disabled={!!code || !canWrite}
            onChange={(e) => setDraftCode(e.target.value)}
          />
          <label htmlFor="retrieval-label">Label</label>
          <Input
            id="retrieval-label"
            size="sm"
            data-testid="retrieval-label"
            value={label}
            disabled={!canWrite}
            placeholder="Age in months"
            onChange={(e) => setLabel(e.target.value)}
          />
          <RetrievalFields
            project={project}
            value={retrieval}
            disabled={!canWrite}
            onChange={setRetrieval}
          />
          {code && (
            <p className="tricc-nav__note" data-testid="retrieval-used">
              {uses === 0 ? 'No expression uses it yet.' : `Used in ${uses} expression(s).`}
            </p>
          )}
          {error && canWrite && (
            <p className="tricc-import-note" data-testid="retrieval-dialog-error">
              {error}
            </p>
          )}
          <div className="tricc-library-modal__actions">
            {code && canWrite && existing?.library && (
              <Button
                variant="destructive"
                size="sm"
                type="button"
                data-testid="retrieval-delete"
                disabled={uses > 0}
                title={uses > 0 ? `Used by ${uses}. Remove those uses first.` : 'Delete it'}
                onClick={remove}
              >
                Delete
              </Button>
            )}
            {canWrite && (
              <Button size="sm" type="submit" data-testid="retrieval-save" disabled={!!error}>
                Save
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="retrieval-cancel"
              onClick={onClose}
            >
              {canWrite ? 'Cancel' : 'Close'}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
