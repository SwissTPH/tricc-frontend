import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { type Project, slugify } from '@tricc/core'
import { uniqueId } from '../lib/unique-id.js'

import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'

import { TERMS } from '../blocks/terms.js'
import { NewSegmentFields, plannedSegment } from './NewSegmentFields.js'
import { type LibraryDraft } from './library-types.js'

/**
 * The name, or the process this activity starts, is chosen before anything is created.
 * Cancel, Escape, and the backdrop leave the library unchanged.
 */
export function LibraryDraftDialog({
  project,
  draft,
  taken,
  onChange,
  onCancel,
  onConfirm,
}: {
  project: Project
  draft: LibraryDraft
  taken: Set<string>
  onChange: (draft: LibraryDraft) => void
  onCancel: () => void
  onConfirm: () => void
}) {
  const cardRef = useRef<HTMLFormElement>(null)
  const activityBase = draft.kind !== 'process' ? slugify(draft.name) : ''
  const savedAs =
    draft.kind !== 'process'
      ? activityBase
        ? uniqueId(activityBase, taken)
        : ''
      : (plannedSegment(draft.segment, taken)?.id ?? '')

  useEffect(() => {
    const card = cardRef.current
    const field = card?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')
    field?.focus()
    if (field instanceof HTMLInputElement) field.select()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }
      if (event.key !== 'Tab' || !card) return
      const items = [...card.querySelectorAll<HTMLElement>('input, select, button')]
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      if (event.shiftKey && (active === first || !card.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !card.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  return createPortal(
    <div
      className="tricc-library-modal"
      data-testid="library-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <form
        ref={cardRef}
        className="tricc-library-modal__card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-modal-title"
        data-testid="library-modal"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault()
          if (savedAs) onConfirm()
        }}
      >
        <h2 id="library-modal-title">
          {draft.kind === 'activity'
            ? 'New activity'
            : draft.kind === 'block'
              ? TERMS.newBlock
              : 'New segment'}
        </h2>
        {draft.kind === 'block' && <p className="tricc-import-note">{TERMS.blockOrGoto}</p>}
        {draft.kind !== 'process' ? (
          <label>
            {draft.kind === 'block' ? 'Label' : 'Name'}
            <Input
              data-testid={draft.kind === 'block' ? 'new-block-name' : 'new-activity-name'}
              value={draft.name}
              autoComplete="off"
              onChange={(event) => onChange({ kind: draft.kind, name: event.target.value })}
            />
          </label>
        ) : (
          <NewSegmentFields
            project={project}
            draft={draft.segment}
            taken={taken}
            onChange={(segment) => onChange({ kind: 'process', segment })}
          />
        )}
        {draft.kind !== 'process' && (
          <p className="tricc-library-modal__id">
            {savedAs ? (
              <>
                Saved as <span data-testid={`new-${draft.kind}-id`}>{savedAs}</span>
              </>
            ) : (
              'Enter a name to continue.'
            )}
          </p>
        )}
        <div className="tricc-library-modal__actions">
          <Button
            size="sm"
            type="submit"
            data-testid={
              draft.kind === 'activity'
                ? 'create-activity'
                : draft.kind === 'block'
                  ? 'create-block'
                  : 'create-segment'
            }
            disabled={!savedAs}
          >
            Create
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="library-cancel"
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
