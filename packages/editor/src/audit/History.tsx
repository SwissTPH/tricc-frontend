import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  elementKindName,
  elementLabel,
  elementOf,
  type AuditEntry,
  type ElementKey,
} from '@tricc/core'
import { Button } from '../components/ui/button.js'
import { useCanWrite, useCapability, useMutate, useProjectSnapshot } from '../runtime/context.js'
import { SideBySide } from './SideBySide.js'
import { useAudit } from './context.js'

const STATUS_WORD = { added: 'added', changed: 'changed', removed: 'removed' } as const

/**
 * The audit History (feature/20261213-audit-log.md §5): entries newest first, filtered by
 * element, person or date, and each entry's changes side by side. With `element`, only that
 * element's entries.
 */
export function HistoryPanel({ element, onClose }: { element?: ElementKey; onClose: () => void }) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  const audit = useAudit()
  const [entries, setEntries] = useState<AuditEntry[] | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [author, setAuthor] = useState('')
  const [since, setSince] = useState('')
  const [openId, setOpenId] = useState<string | undefined>(undefined)

  useEffect(() => {
    let live = true
    void audit.list(element ? { key: element } : undefined).then((list) => {
      if (live) setEntries(list)
    })
    return () => {
      live = false
    }
  }, [audit, element])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const authors = useMemo(() => {
    const byId = new Map<string, string>()
    for (const e of entries ?? []) byId.set(e.author.id, e.author.name)
    return [...byId].sort((a, b) => a[1].localeCompare(b[1]))
  }, [entries])

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const from = since ? new Date(since).toISOString() : ''
    return (entries ?? [])
      .filter((e) => (author ? e.author.id === author : true))
      .filter((e) => (from ? e.at >= from : true))
      .filter((e) =>
        needle
          ? `${e.note ?? ''} ${e.author.name} ${e.changes
              .map((c) => `${c.key} ${elementLabel(project, c.key, lang, c.after ?? c.before)}`)
              .join(' ')}`
              .toLowerCase()
              .includes(needle)
          : true,
      )
      .slice()
      .reverse()
  }, [author, entries, lang, project, query, since])

  const heading = element ? `History of ${elementLabel(project, element, lang)}` : 'History'

  return createPortal(
    <div
      className="tricc-library-modal"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className="tricc-discussion-panel tricc-audit-history"
        data-testid="history-panel"
        role="dialog"
        aria-label={heading}
      >
        <header>
          <h2>{heading}</h2>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </header>
        <div className="tricc-discussion-panel__filters">
          <input
            data-testid="history-search"
            placeholder="Search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <select
            data-testid="history-author"
            value={author}
            onChange={(event) => setAuthor(event.target.value)}
          >
            <option value="">Everyone</option>
            {authors.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <label>
            Since{' '}
            <input
              type="date"
              data-testid="history-since"
              value={since}
              onChange={(event) => setSince(event.target.value)}
            />
          </label>
        </div>
        {entries === undefined ? (
          <p>Loading…</p>
        ) : rows.length === 0 ? (
          <p data-testid="history-empty">
            {audit.enabled || entries.length > 0
              ? 'No entries match.'
              : 'This project does not keep an audit log. Turn it on in the project settings.'}
          </p>
        ) : (
          <ol className="tricc-audit-history__list">
            {rows.map((entry) => (
              <li key={entry.id} data-testid="history-entry">
                <button
                  type="button"
                  className="tricc-audit-history__summary"
                  aria-expanded={openId === entry.id}
                  onClick={() => setOpenId(openId === entry.id ? undefined : entry.id)}
                >
                  <span className="tricc-audit-history__when">
                    {new Date(entry.at).toLocaleString()}
                  </span>
                  <span className="tricc-audit-history__who">
                    {entry.author.name}
                    {entry.author.model ? ` (${entry.author.model})` : ''}
                  </span>
                  <span className="tricc-audit-history__what">
                    {entry.note ?? summary(entry, project, lang)}
                  </span>
                  {entry.proposal && (
                    <span className="tricc-audit-history__proposal">
                      Proposal: {entry.proposal.title}
                    </span>
                  )}
                </button>
                {openId === entry.id && (
                  <ul className="tricc-audit-history__changes" data-testid="history-changes">
                    {entry.changes
                      .filter((c) => !element || elementOf(c.key) === element)
                      .map((change) => (
                        <li key={change.key}>
                          <p>
                            <strong>{elementKindName(change.key)}</strong>{' '}
                            {elementLabel(project, change.key, lang, change.after ?? change.before)}{' '}
                            <span
                              className={`tricc-audit-history__status tricc-audit-history__status--${change.status}`}
                            >
                              {STATUS_WORD[change.status]}
                            </span>
                            {change.renamedFrom && (
                              <span> (was {change.renamedFrom.split('#').pop()})</span>
                            )}
                          </p>
                          <SideBySide before={change.before} after={change.after} />
                        </li>
                      ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>,
    document.body,
  )
}

function summary(entry: AuditEntry, project: ReturnType<typeof useProjectSnapshot>, lang: string) {
  const first = entry.changes[0]
  if (!first) return 'No changes'
  const label = elementLabel(project, first.key, lang, first.after ?? first.before)
  const more = entry.changes.length - 1
  return `${label} ${first.status}${more > 0 ? ` and ${more} more` : ''}`
}

/** Write the pending changes as an entry, with a note. */
export function RecordChangeDialog({ onClose }: { onClose: () => void }) {
  const audit = useAudit()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  return createPortal(
    <div
      className="tricc-library-modal"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <form
        className="tricc-library-modal__card"
        role="dialog"
        aria-labelledby="record-change-title"
        data-testid="record-change"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          await audit.record(note.trim() || undefined)
          onClose()
        }}
      >
        <h2 id="record-change-title">Record change</h2>
        <p>Your changes since the last entry are written to the audit log with this note.</p>
        <textarea
          autoFocus
          data-testid="record-change-note"
          value={note}
          rows={3}
          placeholder="Why this change (optional)"
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="tricc-library-modal__actions">
          <Button size="sm" type="submit" data-testid="record-change-save" disabled={busy}>
            Record
          </Button>
          <Button variant="outline" size="sm" type="button" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

const OFFER_KEY = 'tricc.audit-offer-dismissed'

function offerDismissed(projectId: string): boolean {
  try {
    return (JSON.parse(localStorage.getItem(OFFER_KEY) ?? '[]') as string[]).includes(projectId)
  } catch {
    return false
  }
}

function dismissOffer(projectId: string): void {
  try {
    const list = JSON.parse(localStorage.getItem(OFFER_KEY) ?? '[]') as string[]
    localStorage.setItem(OFFER_KEY, JSON.stringify([...new Set([...list, projectId])]))
  } catch {
    // Storage blocked: the offer comes back next time.
  }
}

/**
 * The top-bar History button, Record change, and, once for a project that has not said, the
 * offer to keep an audit log.
 */
export function HistoryButton() {
  const project = useProjectSnapshot()
  const audit = useAudit()
  const canRead = useCapability('project.read')
  const canWrite = useCanWrite()
  const canSettings = useCapability('settings.write')
  const mutate = useMutate()
  const [open, setOpen] = useState(false)
  const [recording, setRecording] = useState(false)
  const [offerGone, setOfferGone] = useState(() => offerDismissed(project.id))
  if (!canRead) return null
  const offer = audit.undecided && canWrite && canSettings && !offerGone
  return (
    <>
      <button
        type="button"
        className="tricc-discuss-button"
        data-testid="history-button"
        onClick={() => setOpen(true)}
      >
        History
      </button>
      {audit.enabled && canWrite && (
        <button
          type="button"
          className="tricc-discuss-button"
          data-testid="record-change-button"
          disabled={!audit.pending}
          title={audit.pending ? 'Write your changes to the audit log' : 'Nothing to record'}
          onClick={() => setRecording(true)}
        >
          Record change
        </button>
      )}
      {offer && (
        <span className="tricc-audit-history__offer" data-testid="audit-offer">
          Keep an audit log of changes?{' '}
          <button
            type="button"
            data-testid="audit-offer-on"
            onClick={() => mutate((tx) => tx.setAudit(true))}
          >
            Turn on
          </button>{' '}
          <button
            type="button"
            data-testid="audit-offer-dismiss"
            onClick={() => {
              dismissOffer(project.id)
              setOfferGone(true)
            }}
          >
            Not now
          </button>
        </span>
      )}
      {open && <HistoryPanel onClose={() => setOpen(false)} />}
      {recording && <RecordChangeDialog onClose={() => setRecording(false)} />}
    </>
  )
}

/** A small "History" link that opens the History of one element (a node, a concept, a table). */
export function ElementHistoryButton({ element }: { element: ElementKey }) {
  const audit = useAudit()
  const [open, setOpen] = useState(false)
  if (!audit.enabled) return null
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="element-history"
        onClick={() => setOpen(true)}
      >
        History
      </Button>
      {open && <HistoryPanel element={element} onClose={() => setOpen(false)} />}
    </>
  )
}
