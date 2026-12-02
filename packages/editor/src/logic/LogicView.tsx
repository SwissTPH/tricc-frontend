import { useMemo, useState } from 'react'
import {
  calculateCodeSystem,
  functionUses,
  projectFunctions,
  projectRetrievals,
  projectLibraries,
  retrievalUsage,
  retrieveCodeSystem,
  type Project,
} from '@tricc/core'
import { useCanWrite, useProjectSnapshot } from '../runtime/context.js'
import { ConceptDialog, type ConceptTarget } from '../terminology/ConceptDialog.js'
import { retrievalReads } from '../terminology/DictionaryView.js'
import { TablesView } from '../tables/TablesView.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { FunctionView } from './FunctionView.js'
import { LibraryTextView } from './LibraryTextView.js'
import { RetrievalDialog } from './RetrievalDialog.js'

/** The three lists of the Logic tab, in the order the tab shows them. */
export type LogicList = 'tables' | 'functions' | 'retrievals'
export const LOGIC_LISTS: readonly LogicList[] = ['tables', 'functions', 'retrievals']
export const LOGIC_LIST_LABELS: Record<LogicList, string> = {
  tables: 'Tables',
  functions: 'Functions',
  retrievals: 'Retrievals',
}

/** What the Logic tab has open over its list in the main area. */
export type LogicItem =
  | { kind: 'function'; code: string }
  | { kind: 'new-function' }
  | { kind: 'retrieval'; code: string }
  | { kind: 'new-retrieval' }
  | { kind: 'library'; key: string }

/** The list an item belongs to; a library stays with the list it was opened from. */
export function logicListOf(item: LogicItem | undefined, current: LogicList): LogicList {
  if (!item) return current
  if (item.kind === 'function' || item.kind === 'new-function') return 'functions'
  if (item.kind === 'retrieval' || item.kind === 'new-retrieval') return 'retrievals'
  return current === 'tables' ? 'functions' : current
}

/**
 * The Logic tab's main area (feature/20261201-calculate-functions.md §3): how values are
 * obtained. Three lists, like the dictionaries: decision tables, functions and retrievals. A
 * table opens in the table editor, a function on its page, a retrieval in the same form as
 * before, a library as text.
 */
export function LogicView({
  list,
  open,
  tableId,
  onOpen,
  onOpenTable,
  onOpenNode,
  onOpenActivity,
}: {
  list: LogicList
  open?: LogicItem
  /** The decision table open in the Tables list. */
  tableId?: string
  onOpen: (item: LogicItem | undefined) => void
  onOpenTable: (id: string | undefined) => void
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
  if (list === 'tables') {
    return (
      <TablesView open={tableId} onOpen={onOpenTable} {...(onOpenNode ? { onOpenNode } : {})} />
    )
  }
  if (list === 'functions') return <FunctionList onOpen={onOpen} />
  return (
    <RetrievalList
      open={open}
      onOpen={onOpen}
      onOpenNode={onOpenNode}
      onOpenActivity={onOpenActivity}
    />
  )
}

/** "Open as text" for each CQL library, in the header of the Functions and Retrievals lists. */
function LibraryButtons({ onOpen }: { onOpen: (item: LogicItem) => void }) {
  const project = useProjectSnapshot()
  const libraries = useMemo(() => projectLibraries(project), [project])
  return (
    <>
      {libraries.map((l) => (
        <Button
          key={l.key}
          variant="outline"
          size="sm"
          type="button"
          data-testid={`logic-library-${l.key}`}
          title={`Open the CQL library ${l.key} as text`}
          onClick={() => onOpen({ kind: 'library', key: l.key })}
        >
          Open {l.key} as text
          {l.error && <span className="tricc-badge tricc-badge--warning"> Not readable</span>}
        </Button>
      ))}
    </>
  )
}

function FunctionList({ onOpen }: { onOpen: (item: LogicItem | undefined) => void }) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const functions = useMemo(() => projectFunctions(project), [project])
  const uses = useMemo(() => functionUses(project), [project])
  const labels = calculateCodeSystem(project)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = functions.filter(
    (f) =>
      !q || [f.code, labels?.concepts[f.code]?.display].some((t) => t?.toLowerCase().includes(q)),
  )

  return (
    <section
      className="tricc-dictionary tricc-logic-list"
      data-testid="logic-view"
      data-list="functions"
      aria-labelledby="logic-heading"
    >
      <header className="tricc-editor__header">
        <h1 id="logic-heading">Functions</h1>
        <Input
          size="sm"
          type="search"
          data-testid="function-search"
          aria-label="Find a function"
          placeholder="Search name or label"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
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
        <LibraryButtons onOpen={onOpen} />
      </header>
      <p className="tricc-nav__note">
        Calculations written once, such as IsAdult(age, declared), and called wherever they are
        needed. They are saved in the project's CQL libraries, which the build reads too.
      </p>
      {shown.length === 0 ? (
        <p className="tricc-dictionary__empty" data-testid="no-functions">
          {q
            ? 'No function matches.'
            : 'No function yet. A function is a calculation written once, such as IsAdult(age, declared), and called wherever it is needed. Use + Function.'}
        </p>
      ) : (
        <div className="tricc-dictionary__scroll">
          <table className="tricc-dictionary__table" data-testid="function-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Label</th>
                <th scope="col">Parameters</th>
                <th scope="col">Returns</th>
                <th scope="col">Called</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((f) => (
                <tr
                  key={f.code}
                  tabIndex={0}
                  data-testid={`function-row-${f.code}`}
                  title={f.library ? `In the library ${f.library}` : 'In the dictionary'}
                  onClick={() => onOpen({ kind: 'function', code: f.code })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onOpen({ kind: 'function', code: f.code })
                  }}
                >
                  <td className="tricc-dictionary__code">{f.code}</td>
                  <td>{labels?.concepts[f.code]?.display ?? ''}</td>
                  <td>{f.params.map((p) => p.name).join(', ')}</td>
                  <td>{f.returns}</td>
                  <td>{uses.get(f.code)?.length || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function RetrievalList({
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
  const retrievals = useMemo(() => retrievalRows(project), [project])
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = retrievals.filter(
    (r) => !q || [r.code, r.display].some((t) => t.toLowerCase().includes(q)),
  )
  // A project with a retrieval dictionary keeps its entries in the concept form; a new
  // retrieval always goes to the logic library (feature/20261201-calculate-functions.md §4).
  const dictionary = retrieveCodeSystem(project)
  const inDictionary =
    open?.kind === 'retrieval' &&
    retrievals.find((r) => r.code === open.code)?.source === 'dictionary'
  const target: ConceptTarget | undefined =
    open?.kind === 'retrieval' && inDictionary && dictionary
      ? { key: { system: dictionary.url, code: open.code } }
      : undefined
  const libraryRetrieval =
    !target && (open?.kind === 'retrieval' || open?.kind === 'new-retrieval') ? open : undefined

  return (
    <section
      className="tricc-dictionary tricc-logic-list"
      data-testid="logic-view"
      data-list="retrievals"
      aria-labelledby="logic-heading"
    >
      <header className="tricc-editor__header">
        <h1 id="logic-heading">Retrievals</h1>
        <Input
          size="sm"
          type="search"
          data-testid="retrieval-search"
          aria-label="Find a retrieval"
          placeholder="Search code or label"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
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
        <LibraryButtons onOpen={onOpen} />
      </header>
      <p className="tricc-nav__note" data-testid="logic-retrieve-note">
        Data that exists before the consultation: the patient's age or sex, a value recorded in a
        past visit, the facility. Logic uses an entry by its code, like{' '}
        <code>"#age_months" &lt; 2</code>. A form loads only the retrievals it uses.
      </p>
      {shown.length === 0 ? (
        <p className="tricc-dictionary__empty" data-testid="no-retrievals">
          {q
            ? 'No retrieval matches.'
            : 'No retrieval yet. Use + Retrieval, or move a prefilled value here from its node.'}
        </p>
      ) : (
        <div className="tricc-dictionary__scroll">
          <table className="tricc-dictionary__table" data-testid="retrieval-table">
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Label</th>
                <th scope="col">Reads</th>
                <th scope="col">Used</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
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
        </div>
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
    reads: retrievalReads(r.retrieval),
    uses: retrievalUsage(project, r.code).length,
    source: r.source,
  }))
}
