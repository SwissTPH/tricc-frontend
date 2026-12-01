import { useMemo, useState } from 'react'
import {
  calculateCodeSystem,
  effectiveFunction,
  functionUses,
  projectFunctions,
  projectRetrievals,
  projectLibraries,
  RETRIEVAL_CONTEXT_LABELS,
  retrievalUsage,
  retrieveCodeSystem,
  type Project,
  type Retrieval,
} from '@tricc/core'
import { useCanWrite, useProjectSnapshot } from '../runtime/context.js'
import { ConceptDialog, type ConceptTarget } from '../terminology/ConceptDialog.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { FunctionView } from './FunctionView.js'
import { LibraryTextView } from './LibraryTextView.js'
import { RetrievalDialog } from './RetrievalDialog.js'

/** What the Logic tab has open in the main area. */
export type LogicItem =
  | { kind: 'function'; code: string }
  | { kind: 'new-function' }
  | { kind: 'retrieval'; code: string }
  | { kind: 'new-retrieval' }
  | { kind: 'library'; key: string }

/**
 * The Logic tab's main area (feature/20261201-calculate-functions.md §3): how values are
 * obtained. The project's functions and retrievals; a function opens on its page, a retrieval in
 * the same form as before, a library as text.
 */
export function LogicView({
  open,
  onOpen,
  onOpenNode,
  onOpenActivity,
}: {
  open?: LogicItem
  onOpen: (item: LogicItem | undefined) => void
  onOpenNode?: (activityId: string, nodeId: string) => void
  onOpenActivity?: (activityId: string) => void
}) {
  if (open?.kind === 'function' || open?.kind === 'new-function') {
    const code = open.kind === 'function' ? open.code : undefined
    return (
      <FunctionView
        key={code ?? '+new'}
        code={code}
        onSaved={(saved) => onOpen({ kind: 'function', code: saved })}
        onDeleted={() => onOpen(undefined)}
        onOpenFunction={(c) => onOpen({ kind: 'function', code: c })}
        onOpenNode={onOpenNode}
      />
    )
  }
  if (open?.kind === 'library') return <LibraryTextView key={open.key} library={open.key} />
  return (
    <LogicLists
      open={open}
      onOpen={onOpen}
      onOpenNode={onOpenNode}
      onOpenActivity={onOpenActivity}
    />
  )
}

function LogicLists({
  open,
  onOpen,
  onOpenNode,
  onOpenActivity,
}: {
  open?: LogicItem
  onOpen: (item: LogicItem | undefined) => void
  onOpenNode?: (activityId: string, nodeId: string) => void
  onOpenActivity?: (activityId: string) => void
}) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const functions = useMemo(() => projectFunctions(project), [project])
  const uses = useMemo(() => functionUses(project), [project])
  const labels = calculateCodeSystem(project)
  const retrievals = useMemo(() => retrievalRows(project), [project])
  const libraries = useMemo(() => projectLibraries(project), [project])
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const matches = (...texts: (string | undefined)[]) =>
    !q || texts.some((t) => t?.toLowerCase().includes(q))
  // An older project still has a retrieval dictionary: its entries keep the concept form.
  const dictionary = retrieveCodeSystem(project)
  const inDictionary =
    open?.kind === 'retrieval' &&
    retrievals.find((r) => r.code === open.code)?.source === 'dictionary'
  const target: ConceptTarget | undefined =
    open?.kind === 'new-retrieval' && dictionary
      ? { draft: { system: dictionary.url, code: '#' } }
      : open?.kind === 'retrieval' && inDictionary && dictionary
        ? { key: { system: dictionary.url, code: open.code } }
        : undefined
  const libraryRetrieval =
    !target && (open?.kind === 'retrieval' || open?.kind === 'new-retrieval') ? open : undefined

  return (
    <section className="tricc-logic" data-testid="logic-view" aria-labelledby="logic-heading">
      <header className="tricc-editor__header">
        <h1 id="logic-heading">Logic</h1>
        <Input
          size="sm"
          type="search"
          data-testid="logic-search"
          aria-label="Find a function or retrieval"
          placeholder="Filter"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>
      <p className="tricc-nav__note">
        How values are obtained: functions computed from their parameters, and retrievals read from
        the record. They are saved in the project's logic library (CQL), which the build reads too.
      </p>

      <div className="tricc-logic__head">
        <h2>
          Functions <span className="tricc-nav__count">{functions.length}</span>
        </h2>
        {canWrite && (
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="function-add"
            onClick={() => onOpen({ kind: 'new-function' })}
          >
            + Function
          </Button>
        )}
      </div>
      {functions.length === 0 ? (
        <p className="tricc-dictionary__empty" data-testid="no-functions">
          No function yet. A function is a calculation written once, such as IsAdult(age, declared),
          and called wherever it is needed. Use + Function.
        </p>
      ) : (
        <table className="tricc-dictionary__table" data-testid="function-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Label</th>
              <th scope="col">Parameters</th>
              <th scope="col">Returns</th>
              <th scope="col">Library</th>
              <th scope="col">Called</th>
            </tr>
          </thead>
          <tbody>
            {functions
              .filter((f) => matches(f.code, labels?.concepts[f.code]?.display))
              .map((f) => (
                <tr
                  key={f.code}
                  tabIndex={0}
                  data-testid={`function-row-${f.code}`}
                  onClick={() => onOpen({ kind: 'function', code: f.code })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onOpen({ kind: 'function', code: f.code })
                  }}
                >
                  <td className="tricc-dictionary__code">{f.code}</td>
                  <td>{labels?.concepts[f.code]?.display ?? ''}</td>
                  <td>{f.params.map((p) => p.name).join(', ')}</td>
                  <td>{f.returns}</td>
                  <td>{f.library || 'dictionary'}</td>
                  <td>{uses.get(f.code)?.length || '—'}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}

      <div className="tricc-logic__head">
        <h2>
          Retrievals <span className="tricc-nav__count">{retrievals.length}</span>
        </h2>
        {canWrite && (
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="retrieval-add"
            onClick={() => onOpen({ kind: 'new-retrieval' })}
          >
            + Retrieval
          </Button>
        )}
      </div>
      <p className="tricc-nav__note" data-testid="logic-retrieve-note">
        Data that exists before the consultation: the patient's age or sex, a value recorded in a
        past visit, the facility. Logic uses an entry by its code, like{' '}
        <code>"#age_months" &lt; 2</code>. A form loads only the retrievals it uses.
      </p>
      {retrievals.length === 0 ? (
        <p className="tricc-dictionary__empty" data-testid="no-retrievals">
          No retrieval yet. Use + Retrieval, or move a prefilled value here from its node.
        </p>
      ) : (
        <table className="tricc-dictionary__table" data-testid="retrieval-table">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Display</th>
              <th scope="col">Reads</th>
              <th scope="col">Used</th>
            </tr>
          </thead>
          <tbody>
            {retrievals
              .filter((r) => matches(r.code, r.display))
              .map((r) => (
                <tr
                  key={r.code}
                  tabIndex={0}
                  data-testid={`retrieval-row-${r.code}`}
                  onClick={() => onOpen({ kind: 'retrieval', code: r.code })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onOpen({ kind: 'retrieval', code: r.code })
                  }}
                >
                  <td className="tricc-dictionary__code">{r.code}</td>
                  <td>{r.display}</td>
                  <td>{r.reads}</td>
                  <td>{r.uses || '—'}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}

      {libraries.length > 0 && (
        <>
          <h2>Libraries</h2>
          <ul className="tricc-logic__libraries" data-testid="logic-libraries">
            {libraries.map((l) => (
              <li key={l.key}>
                <button
                  type="button"
                  className="tricc-chip"
                  data-testid={`logic-library-${l.key}`}
                  onClick={() => onOpen({ kind: 'library', key: l.key })}
                >
                  Open {l.key} as text
                  {l.error && (
                    <span className="tricc-badge tricc-badge--warning"> Not readable</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {libraryRetrieval && (
        <RetrievalDialog
          key={libraryRetrieval.kind === 'retrieval' ? libraryRetrieval.code : '+new'}
          {...(libraryRetrieval.kind === 'retrieval' ? { code: libraryRetrieval.code } : {})}
          onClose={() => onOpen(undefined)}
        />
      )}
      {target && (
        <ConceptDialog
          translations
          target={target}
          onClose={() => onOpen(undefined)}
          onOpenNode={onOpenNode}
          onOpenActivity={onOpenActivity}
        />
      )}
    </section>
  )
}

interface RetrievalRow {
  code: string
  display: string
  reads: string
  uses: number
  source: 'library' | 'dictionary'
}

/** The retrievals of the project: the logic library's, then a retrieval dictionary's. */
export function retrievalRows(project: Project): RetrievalRow[] {
  return projectRetrievals(project).map((r) => ({
    code: r.code,
    display: r.label ?? '',
    reads: readsText(r.retrieval),
    uses: retrievalUsage(project, r.code).length,
    source: r.source,
  }))
}

/** A retrieval in one line: where, what, which concept, how far back. */
export function readsText(r: Retrieval | undefined): string {
  if (!r) return '—'
  const fn = effectiveFunction(r)
  const parts = [RETRIEVAL_CONTEXT_LABELS[r.context]]
  if (fn && !fn.code.endsWith('Value')) parts.push(fn.label)
  if (r.reads) parts.push(r.reads.code)
  if (r.period) parts.push(r.period)
  if (r.context === 'custom') parts.push(`${r.expressions?.length ?? 0} expression(s)`)
  return parts.join(' · ')
}
