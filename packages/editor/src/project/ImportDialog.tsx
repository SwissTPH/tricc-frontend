import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { resolve } from '@tricc/core'

import { Button } from '../components/ui/button.js'

import { TERMS } from '../blocks/terms.js'
import { type ImportPreview, type ImportRow } from './library-types.js'

/**
 * A file is shown before it joins the library.
 * Cancel, Escape, and the backdrop leave the project unchanged.
 */
export function ImportDialog({
  preview,
  lang,
  onCancel,
  onConfirm,
}: {
  preview: ImportPreview
  lang: string
  onCancel: () => void
  onConfirm: () => void
}) {
  const cardRef = useRef<HTMLFormElement>(null)
  const title = preview.kind === 'activity' ? 'Import an activity' : `Import a ${preview.kind}`
  const canImport = preview.rows.length > 0

  useEffect(() => {
    const card = cardRef.current
    const preferred = card?.querySelector<HTMLElement>(canImport ? '[type="submit"]' : 'button')
    preferred?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }
      if (event.key !== 'Tab' || !card) return
      const items = [...card.querySelectorAll<HTMLElement>('button')]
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
  }, [canImport, onCancel])

  return createPortal(
    <div
      className="tricc-library-modal"
      data-testid="import-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <form
        ref={cardRef}
        className="tricc-library-modal__card tricc-library-modal__card--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        data-testid="import-modal"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault()
          if (canImport) onConfirm()
        }}
      >
        <h2 id="import-modal-title">{title}</h2>
        {canImport && <p className="tricc-import-note">Nothing is added until you import.</p>}
        {preview.rows.length > 0 && (
          <div data-testid="import-preview">
            {(['process', 'activity', 'block'] as const).map((group) => {
              const rows = preview.rows.filter((row) => row.kind === group)
              if (rows.length === 0) return null
              return (
                <section key={group} data-testid={`import-group-${group}`}>
                  <h3>
                    {group === 'process'
                      ? 'Segments'
                      : group === 'block'
                        ? TERMS.blocks
                        : 'Activities'}{' '}
                    ({rows.length})
                  </h3>
                  <ul className="tricc-import-list">
                    {rows.map((row) => {
                      const label = resolve(row.activity.title, lang, lang) ?? row.activity.id
                      return (
                        <li key={row.activity.id} data-testid={`import-item-${row.activity.id}`}>
                          {label}
                          <span data-testid={`import-id-${row.activity.id}`}>
                            {importDetail(row)}
                          </span>
                          <span>{row.filename}</span>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })}
          </div>
        )}
        {preview.errors.map((error) => (
          <p
            key={`${error.filename}-${error.message}`}
            className="tricc-import-note"
            data-testid="import-error"
          >
            {error.filename}: {error.message}
          </p>
        ))}
        <div className="tricc-library-modal__actions">
          {canImport && (
            <Button size="sm" type="submit" data-testid="import-confirm">
              Import
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="import-cancel"
            onClick={onCancel}
          >
            {canImport ? 'Cancel' : 'Close'}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

function importDetail(row: ImportRow): string {
  if (row.renamedFrom && row.alreadyInProject) {
    return `The library already has ${row.renamedFrom}, so this is saved as ${row.activity.id}.`
  }
  if (row.renamedFrom) return `Saved as ${row.activity.id}.`
  return row.activity.id
}
