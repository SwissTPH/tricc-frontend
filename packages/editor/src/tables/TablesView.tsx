import { useMemo, useRef, useState } from 'react'
import {
  HIT_POLICIES,
  TABLE_COLUMN_TYPES,
  activityKind,
  evaluateTable,
  projectRetrievals,
  resolve,
  targetOfCell,
  unitName,
  tableProblems,
  tableUsage,
  validateTables,
  outputLimits,
  type CellValue,
  type DecisionTable,
  type HitPolicy,
  type InputValue,
  type Project,
  type TableColumn,
  type TableColumnType,
  type TableProblem,
} from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot } from '../runtime/context.js'
import { ConfirmDelete } from '../components/Dialog.js'
import { Typeahead, type TypeaheadOption } from '../components/Typeahead.js'
import { UnitInput } from '../components/UnitInput.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { TABLE_FILE_ACCEPT, downloadTable, readTableFile, type TableFormat } from './files.js'
import { errorMessage } from '../lib/error-message.js'
import { useLang } from '../cql/lang.js'

/** How each hit policy reads to an author. */
export const POLICY_TEXT: Record<HitPolicy, { label: string; help: string }> = {
  first: {
    label: 'First',
    help: 'The first matching row, from the top. Row order matters.',
  },
  unique: {
    label: 'Unique',
    help: 'At most one row may match; rows that can both match are flagged. Row order does not matter.',
  },
  rule_order: {
    label: 'List',
    help: 'Every matching row, in row order (DMN "rule order"). Count, exists or Sum the list in the expression.',
  },
}

const TYPE_TEXT: Record<TableColumnType, string> = {
  string: 'Text',
  integer: 'Whole number',
  decimal: 'Number',
  boolean: 'Yes/no',
  quantity: 'Quantity',
  activity: 'Activity (dispatch target)',
}

/**
 * Decision tables (feature/20261120-decision-table-editor.md): the list, and one table in a
 * grid with its test panel. Expressions call a table with `DMN('<id>', …)`.
 */
export function TablesView({
  open,
  onOpen,
  onOpenNode,
}: {
  /** The table on screen; undefined shows the list. */
  open?: string
  onOpen: (id: string | undefined) => void
  onOpenNode?: (activityId: string, nodeId: string) => void
}) {
  const project = useProjectSnapshot()
  const table = open ? project.decisionTables?.[open] : undefined
  if (table) {
    return <TableEditor table={table} onOpen={onOpen} {...(onOpenNode ? { onOpenNode } : {})} />
  }
  return <TableList onOpen={onOpen} />
}

function TableList({ onOpen }: { onOpen: (id: string) => void }) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const [query, setQuery] = useState('')
  const [importNote, setImportNote] = useState<{ error: boolean; text: string } | undefined>()
  const fileRef = useRef<HTMLInputElement>(null)
  // Input cells are checked once `@tricc/core/lang` (the FEEL parser) is loaded.
  const cells = useLang()?.parseTableCell
  const issues = useMemo(() => validateTables(project, cells), [project, cells])
  const tables = useMemo(() => {
    const q = query.trim().toLowerCase()
    return Object.values(project.decisionTables ?? {})
      .filter((t) => !q || t.id.toLowerCase().includes(q) || t.title?.toLowerCase().includes(q))
      .sort((a, b) => a.id.localeCompare(b.id))
  }, [project.decisionTables, query])

  const add = () => {
    const id = freeId(project, 'table')
    mutate((tx) => tx.addDecisionTable(newTable(id)))
    onOpen(id)
  }

  /** New tables from files. A name already taken gets _2, _3…; nothing is replaced. */
  const importFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    try {
      const taken = { ...(project.decisionTables ?? {}) }
      const tables: DecisionTable[] = []
      for (const file of Array.from(files)) {
        for (const table of await readTableFile(file)) {
          const id = freeId({ ...project, decisionTables: taken }, table.id)
          taken[id] = { ...table, id }
          tables.push({ ...table, id })
        }
      }
      mutate((tx) => tables.forEach((t) => tx.addDecisionTable(t)))
      setImportNote({ error: false, text: `Imported ${tables.map((t) => t.id).join(', ')}.` })
      if (tables.length === 1) onOpen(tables[0]!.id)
    } catch (e) {
      setImportNote({ error: true, text: errorMessage(e) })
    }
  }

  return (
    <section
      className="tricc-dictionary tricc-tables"
      data-testid="tables-view"
      aria-labelledby="tables-heading"
    >
      <header className="tricc-editor__header">
        <h1 id="tables-heading">Decision tables</h1>
        <Input
          size="sm"
          type="search"
          data-testid="tables-search"
          aria-label="Find a table"
          placeholder="Search tables"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {canWrite && (
          <>
            <Button variant="outline" size="sm" type="button" data-testid="table-add" onClick={add}>
              + Table
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="table-import"
              title="A CSV or Excel sheet (one row per rule), or a DMN file"
              onClick={() => fileRef.current?.click()}
            >
              Import
            </Button>
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              accept={TABLE_FILE_ACCEPT}
              data-testid="table-import-file"
              onChange={(e) => {
                void importFiles(e.target.files)
                e.target.value = ''
              }}
            />
          </>
        )}
      </header>
      {importNote && (
        <p
          role={importNote.error ? 'alert' : 'status'}
          className={importNote.error ? 'tricc-tables__error' : 'tricc-nav__note'}
          data-testid="table-import-note"
        >
          {importNote.text}
        </p>
      )}
      <div className="tricc-dictionary__scroll">
        {tables.length === 0 ? (
          <p className="tricc-dictionary__empty" data-testid="no-tables">
            {query
              ? 'No table matches.'
              : "No decision tables yet. A table gives a value (a dose, a text) from the values of its inputs; an expression calls it with DMN('name', …). Use + Table."}
          </p>
        ) : (
          <table className="tricc-dictionary__table" data-testid="tables-list">
            <thead>
              <tr>
                <th>Name</th>
                <th>Title</th>
                <th>Hit policy</th>
                <th>Inputs</th>
                <th>Rows</th>
                <th>Problems</th>
              </tr>
            </thead>
            <tbody>
              {tables.map((t) => {
                const errors = issues.filter(
                  (i) => i.location.tableId === t.id && i.severity === 'error',
                ).length
                return (
                  <tr
                    key={t.id}
                    tabIndex={0}
                    data-testid={`table-row-${t.id}`}
                    onClick={() => onOpen(t.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onOpen(t.id)
                    }}
                  >
                    <td>
                      <code>{t.id}</code>
                    </td>
                    <td>{t.title}</td>
                    <td>{POLICY_TEXT[t.hitPolicy].label}</td>
                    <td>{t.inputs.map((c) => c.name).join(', ')}</td>
                    <td>{t.rules.length}</td>
                    <td className={errors ? 'tricc-tables__errors' : undefined}>{errors || ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )
}

function newTable(id: string): DecisionTable {
  return {
    id,
    hitPolicy: 'first',
    inputs: [{ name: 'input', type: 'decimal' }],
    outputs: [{ name: 'result', type: 'string' }],
    rules: [['-', '']],
  }
}

function freeId(project: Project, base: string): string {
  const taken = project.decisionTables ?? {}
  if (!(base in taken)) return base
  let n = 2
  while (`${base}_${n}` in taken) n++
  return `${base}_${n}`
}

const ID = /^[A-Za-z][A-Za-z0-9_]*$/

function TableEditor({
  table,
  onOpen,
  onOpenNode,
}: {
  table: DecisionTable
  onOpen: (id: string | undefined) => void
  onOpenNode?: (activityId: string, nodeId: string) => void
}) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const [deleting, setDeleting] = useState(false)
  const [renameError, setRenameError] = useState<string | undefined>(undefined)
  const [dragged, setDragged] = useState<number | undefined>(undefined)
  const [testValues, setTestValues] = useState<Record<string, string>>({})
  const usage = useMemo(() => tableUsage(project, table.id), [project, table.id])
  // The FEEL cell parser, from `@tricc/core/lang`: until it is loaded, input cells carry no
  // marks and the tester waits.
  const cells = useLang()?.parseTableCell
  const problems = useMemo(
    () =>
      tableProblems(table, {
        ...(cells ? { cells } : {}),
        listValues:
          table.hitPolicy === 'rule_order' || usage.some((s) => /DMNList\s*\(/.test(s.text)),
      }),
    [table, usage, cells],
  )
  const callIssues = useMemo(
    () =>
      validateTables(project)
        .filter(
          (i) =>
            i.location.tableId === table.id &&
            i.location.row === undefined &&
            i.rule !== 'dmn.unused',
        )
        // W_OUTPUT_LIMIT: a call to this table over an active output's inline limit
        .concat(
          outputLimits(project)
            .filter((l) => l.table === table.id)
            .map((l) => l.issue),
        ),
    [project, table.id],
  )
  const conceptOptions = useMemo(() => conceptChoices(project), [project])
  const inputs = table.inputs.length
  // The segments that bind this table's inputs by name follow a rename or a removal in the same
  // step, so one undo reverts both (fix/20261229-dispatch-input-rename.md).
  const set = (next: DecisionTable, renamed: Record<string, string> = {}) =>
    mutate((tx) => tx.setDecisionTable(next, { renamed }))

  const inputValues: InputValue[] = table.inputs.map((col) =>
    parseTestValue(testValues[col.name] ?? '', col),
  )
  const tested = Object.values(testValues).some((v) => v !== '')
  const result = tested && cells ? evaluateTable(table, inputValues, cells) : undefined

  const rename = (to: string) => {
    if (to === table.id) return
    if (!ID.test(to)) {
      setRenameError('A name starts with a letter, then letters, digits or _.')
      return
    }
    if (project.decisionTables?.[to]) {
      setRenameError(`There is already a table "${to}".`)
      return
    }
    setRenameError(undefined)
    mutate((tx) => tx.renameDecisionTable(table.id, to))
    onOpen(to)
  }

  const updateColumn = (index: number, next: TableColumn) => {
    const isInput = index < inputs
    const columns = isInput ? [...table.inputs] : [...table.outputs]
    const was = columns[isInput ? index : index - inputs]
    columns[isInput ? index : index - inputs] = next
    if (!isInput) set({ ...table, outputs: columns })
    else
      set(
        { ...table, inputs: columns },
        was && was.name !== next.name ? { [was.name]: next.name } : {},
      )
  }

  const addColumn = (kind: 'input' | 'output') => {
    const names = new Set([...table.inputs, ...table.outputs].map((c) => c.name))
    let name: string = kind
    for (let n = 2; names.has(name); n++) name = `${kind}_${n}`
    if (kind === 'input') {
      set({
        ...table,
        inputs: [...table.inputs, { name, type: 'decimal' }],
        rules: table.rules.map((r) => [...r.slice(0, inputs), '-', ...r.slice(inputs)]),
      })
    } else {
      set({
        ...table,
        outputs: [...table.outputs, { name, type: 'string' }],
        rules: table.rules.map((r) => [...r, '']),
      })
    }
  }

  const removeColumn = (index: number) => {
    const isInput = index < inputs
    set({
      ...table,
      inputs: isInput ? table.inputs.filter((_, i) => i !== index) : table.inputs,
      outputs: isInput ? table.outputs : table.outputs.filter((_, i) => i !== index - inputs),
      rules: table.rules.map((r) => r.filter((_, i) => i !== index)),
    })
  }

  /** Inputs only: their order is the argument order of DMN(). */
  const moveInput = (index: number, by: -1 | 1) => {
    const to = index + by
    if (to < 0 || to >= inputs) return
    const swap = <T,>(list: T[]): T[] => {
      const out = [...list]
      ;[out[index], out[to]] = [out[to]!, out[index]!]
      return out
    }
    set({ ...table, inputs: swap(table.inputs), rules: table.rules.map(swap) })
  }

  const emptyRule = () => [...table.inputs.map(() => '-'), ...table.outputs.map(() => '')]
  const problemAt = (row: number, column: number) =>
    problems.find((p) => p.row === row && p.column === column)
  const rowProblem = (row: number) => problems.find((p) => p.row === row && p.column === undefined)
  const columnProblem = (column: number) =>
    problems.find((p) => p.row === undefined && p.column === column && p.code === 'E_DMN_UNIT')

  return (
    <section
      className="tricc-tables tricc-table-editor"
      data-testid="table-editor"
      aria-labelledby="table-heading"
    >
      <header className="tricc-editor__header">
        <Button
          variant="ghost"
          size="sm"
          type="button"
          data-testid="table-back"
          onClick={() => onOpen(undefined)}
        >
          ← Tables
        </Button>
        <h1 id="table-heading">
          <code>
            DMN('{table.id}', {table.inputs.map((c) => c.name).join(', ')})
          </code>
        </h1>
        <span className="tricc-table-editor__export" role="group" aria-label="Export">
          {(['csv', 'xlsx', 'dmn'] as TableFormat[]).map((format) => (
            <Button
              key={format}
              variant="outline"
              size="sm"
              type="button"
              data-testid={`table-export-${format}`}
              title={`Save the table as ${format === 'xlsx' ? 'an Excel workbook' : format === 'csv' ? 'CSV' : 'DMN XML'}`}
              onClick={() => downloadTable(table, format)}
            >
              {format === 'xlsx' ? 'Excel' : format.toUpperCase()}
            </Button>
          ))}
        </span>
        {canWrite && (
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="table-delete"
            onClick={() => setDeleting(true)}
          >
            Delete
          </Button>
        )}
      </header>

      <div className="tricc-table-editor__scroll">
        <div className="tricc-table-editor__fields">
          <label>
            Name
            <Input
              key={table.id}
              size="sm"
              data-testid="table-id"
              defaultValue={table.id}
              disabled={!canWrite}
              aria-invalid={renameError ? true : undefined}
              onBlur={(e) => rename(e.target.value.trim())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') rename((e.target as HTMLInputElement).value.trim())
              }}
            />
          </label>
          <label>
            Title
            <CommitInput
              testId="table-title"
              value={table.title ?? ''}
              disabled={!canWrite}
              onCommit={(title) => set(title ? { ...table, title } : withoutTitle(table))}
            />
          </label>
          <label>
            Hit policy
            <select
              data-testid="table-policy"
              value={table.hitPolicy}
              disabled={!canWrite}
              onChange={(e) => set({ ...table, hitPolicy: e.target.value as HitPolicy })}
            >
              {HIT_POLICIES.map((p) => (
                <option key={p} value={p}>
                  {POLICY_TEXT[p].label}
                </option>
              ))}
            </select>
          </label>
          <p className="tricc-nav__note" data-testid="table-policy-help">
            {POLICY_TEXT[table.hitPolicy].help}
          </p>
        </div>
        {renameError && (
          <p role="alert" className="tricc-tables__error">
            {renameError}
          </p>
        )}
        {usage.length > 0 && renameError === undefined && (
          <p className="tricc-nav__note">
            Renaming does not change the {usage.length} expression{usage.length === 1 ? '' : 's'}{' '}
            that call this table; they are flagged until updated.
          </p>
        )}

        <div className="tricc-table-editor__grid-wrap">
          <table className="tricc-table-grid" data-testid="table-grid">
            <thead>
              <tr>
                <th aria-label="Row" />
                {table.inputs.map((col, i) => (
                  <th
                    key={`in-${i}`}
                    className="tricc-table-grid__input"
                    data-testid={`table-input-${i}`}
                  >
                    <ColumnHeader
                      column={col}
                      kind="input"
                      disabled={!canWrite}
                      conceptOptions={conceptOptions}
                      project={project}
                      unitProblem={columnProblem(i)}
                      onChange={(next) => updateColumn(i, next)}
                      onRemove={() => removeColumn(i)}
                      {...(i > 0 ? { onLeft: () => moveInput(i, -1) } : {})}
                      {...(i < inputs - 1 ? { onRight: () => moveInput(i, 1) } : {})}
                      testId={`table-input-${i}`}
                    />
                  </th>
                ))}
                {table.outputs.map((col, j) => (
                  <th
                    key={`out-${j}`}
                    className="tricc-table-grid__output"
                    data-testid={`table-output-${j}`}
                  >
                    <ColumnHeader
                      column={col}
                      kind="output"
                      disabled={!canWrite}
                      conceptOptions={conceptOptions}
                      project={project}
                      unitProblem={columnProblem(inputs + j)}
                      onChange={(next) => updateColumn(inputs + j, next)}
                      onRemove={() => removeColumn(inputs + j)}
                      testId={`table-output-${j}`}
                    />
                  </th>
                ))}
                <th aria-label="Row actions" />
              </tr>
            </thead>
            <tbody>
              {table.rules.map((rule, r) => {
                const shape = rowProblem(r)
                return (
                  <tr
                    key={r}
                    data-testid={`table-rule-${r}`}
                    data-match={result?.matches.includes(r) ? 'true' : undefined}
                    data-kept={result?.kept.includes(r) ? 'true' : undefined}
                    draggable={canWrite}
                    onDragStart={(e) => {
                      setDragged(r)
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', String(r))
                    }}
                    onDragOver={(e) => {
                      if (dragged !== undefined) e.preventDefault()
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      if (dragged !== undefined)
                        mutate((tx) => tx.moveTableRow(table.id, dragged, r))
                      setDragged(undefined)
                    }}
                    onDragEnd={() => setDragged(undefined)}
                  >
                    <th
                      scope="row"
                      className="tricc-table-grid__handle"
                      title={shape?.message ?? 'Drag to reorder'}
                    >
                      {canWrite && <span aria-hidden="true">⠿</span>}
                      {r + 1}
                    </th>
                    {[...table.inputs, ...table.outputs].map((col, c) => {
                      const problem = problemAt(r, c)
                      return (
                        <td key={c} className={c < inputs ? undefined : 'tricc-table-grid__output'}>
                          {c >= inputs && col.type === 'activity' ? (
                            <ActivityCell
                              testId={`table-cell-${r}-${c}`}
                              value={rule[c] ?? ''}
                              disabled={!canWrite}
                              problem={problem}
                              label={`Row ${r + 1}, ${col.name}`}
                              onCommit={(value) =>
                                mutate((tx) => tx.setTableCell(table.id, r, c, value))
                              }
                            />
                          ) : (
                            <CommitInput
                              testId={`table-cell-${r}-${c}`}
                              value={rule[c] ?? ''}
                              disabled={!canWrite}
                              problem={problem}
                              label={`Row ${r + 1}, ${col.name}`}
                              onCommit={(value) =>
                                mutate((tx) => tx.setTableCell(table.id, r, c, value))
                              }
                            />
                          )}
                        </td>
                      )
                    })}
                    <td className="tricc-table-grid__actions">
                      {canWrite && (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            title="Move up"
                            aria-label={`Move row ${r + 1} up`}
                            disabled={r === 0}
                            data-testid={`table-rule-up-${r}`}
                            onClick={() => mutate((tx) => tx.moveTableRow(table.id, r, r - 1))}
                          >
                            ↑
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            title="Move down"
                            aria-label={`Move row ${r + 1} down`}
                            disabled={r === table.rules.length - 1}
                            data-testid={`table-rule-down-${r}`}
                            onClick={() => mutate((tx) => tx.moveTableRow(table.id, r, r + 1))}
                          >
                            ↓
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            title="Remove the row"
                            aria-label={`Remove row ${r + 1}`}
                            data-testid={`table-rule-remove-${r}`}
                            onClick={() => mutate((tx) => tx.removeTableRow(table.id, r))}
                          >
                            ×
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {canWrite && (
          <div className="tricc-table-editor__add">
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="table-add-rule"
              onClick={() =>
                mutate((tx) => tx.insertTableRow(table.id, table.rules.length, emptyRule()))
              }
            >
              + Row
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="table-add-input"
              onClick={() => addColumn('input')}
            >
              + Input
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="table-add-output"
              onClick={() => addColumn('output')}
            >
              + Output
            </Button>
          </div>
        )}
        <p className="tricc-nav__note">
          Input cells: <code>-</code> any value, <code>null</code> not entered,{' '}
          <code>{'>= 20'}</code>, a range <code>[3..6)</code> (a square bracket includes the bound),
          a value (a number, <code>'text'</code>, <code>true</code>) or a list{' '}
          <code>1, 2, [5..7)</code>.
        </p>
        {problems.length > 0 && (
          <ul className="tricc-tables__problems" data-testid="table-problems">
            {problems.map((p, i) => (
              <li key={i}>
                {p.row !== undefined ? `Row ${p.row + 1}: ` : ''}
                {p.message}
              </li>
            ))}
          </ul>
        )}

        <section
          className="tricc-table-editor__test"
          data-testid="table-test"
          aria-labelledby="table-test-heading"
        >
          <h2 id="table-test-heading">Test</h2>
          <div className="tricc-table-editor__fields">
            {table.inputs.map((col) => (
              <label key={col.name}>
                {columnLabel(col)}
                {col.type === 'boolean' ? (
                  <select
                    data-testid={`table-test-${col.name}`}
                    disabled={!cells}
                    value={testValues[col.name] ?? ''}
                    onChange={(e) => setTestValues({ ...testValues, [col.name]: e.target.value })}
                  >
                    <option value="">not entered</option>
                    <option value="true">yes</option>
                    <option value="false">no</option>
                  </select>
                ) : (
                  <Input
                    size="sm"
                    data-testid={`table-test-${col.name}`}
                    disabled={!cells}
                    placeholder={
                      col.type === 'quantity' && col.unit
                        ? `not entered (11.5 or 11.5 ${col.unit})`
                        : 'not entered'
                    }
                    title={
                      col.type === 'quantity'
                        ? `A number in ${col.unit ?? 'the column unit'}, or a number and its UCUM unit (11500 g): it is converted.`
                        : undefined
                    }
                    inputMode={
                      col.type === 'string' || col.type === 'quantity' ? undefined : 'decimal'
                    }
                    value={testValues[col.name] ?? ''}
                    onChange={(e) => setTestValues({ ...testValues, [col.name]: e.target.value })}
                  />
                )}
              </label>
            ))}
          </div>
          <p data-testid="table-test-result" aria-live="polite">
            {result
              ? describeResult(table, result)
              : cells
                ? 'Enter input values to see which rows match.'
                : 'Loading the cell parser…'}
          </p>
        </section>

        <section aria-labelledby="table-usage-heading">
          <h2 id="table-usage-heading">Called from</h2>
          {usage.length === 0 ? (
            <p className="tricc-nav__note" data-testid="table-unused">
              No expression calls this table yet. Use <code>DMN('{table.id}', …)</code> in a
              calculation.
            </p>
          ) : (
            <ul data-testid="table-usage">
              {usage.map((site, i) => (
                <li key={i}>
                  {site.activityId && site.nodeId && onOpenNode ? (
                    <button
                      type="button"
                      className="tricc-chip"
                      onClick={() => onOpenNode(site.activityId!, site.nodeId!)}
                    >
                      {siteName(project, site)}
                    </button>
                  ) : (
                    <span>{siteName(project, site)}</span>
                  )}{' '}
                  <code>{site.text}</code>
                </li>
              ))}
            </ul>
          )}
          {callIssues.length > 0 && (
            <ul className="tricc-tables__problems">
              {callIssues.map((i, n) => (
                <li key={n} data-rule={i.rule}>
                  {i.message}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {deleting && (
        <ConfirmDelete
          testId="table-delete-confirm"
          heading={`Delete the table "${table.id}"?`}
          onCancel={() => setDeleting(false)}
          onConfirm={() => {
            mutate((tx) => tx.removeDecisionTable(table.id))
            setDeleting(false)
            onOpen(undefined)
          }}
        >
          {usage.length > 0
            ? `${usage.length} expression${usage.length === 1 ? ' calls' : 's call'} it; they will show an error.`
            : 'No expression calls it.'}
        </ConfirmDelete>
      )}
    </section>
  )
}

/** A node by its name, else where the expression is. */
function siteName(
  project: Project,
  site: { activityId?: string; nodeId?: string; interventionId?: string },
): string {
  if (site.activityId && site.nodeId)
    return project.activities[site.activityId]?.nodes[site.nodeId]?.name ?? site.nodeId
  return site.interventionId ?? site.activityId ?? ''
}

function withoutTitle(table: DecisionTable): DecisionTable {
  const { title: _title, ...rest } = table
  return rest
}

function ColumnHeader({
  column,
  kind,
  disabled,
  conceptOptions,
  project,
  unitProblem,
  onChange,
  onRemove,
  onLeft,
  onRight,
  testId,
}: {
  column: TableColumn
  kind: 'input' | 'output'
  disabled: boolean
  conceptOptions: TypeaheadOption[]
  project: Project
  unitProblem?: TableProblem | undefined
  onChange: (next: TableColumn) => void
  onRemove: () => void
  onLeft?: () => void
  onRight?: () => void
  testId: string
}) {
  const concept = column.concept ? findConcept(project, column.concept) : undefined
  return (
    <div className="tricc-table-grid__column">
      <span className="tricc-table-grid__kind">{kind === 'input' ? 'Input' : 'Output'}</span>
      <CommitInput
        testId={`${testId}-name`}
        value={column.name}
        disabled={disabled}
        label={`${kind} name`}
        onCommit={(name) => name && onChange({ ...column, name })}
      />
      {column.type === 'quantity' && (
        <span
          className="tricc-table-grid__unit"
          data-testid={`${testId}-unit-label`}
          title={column.unit ? unitName(column.unit) : 'No unit yet'}
        >
          {columnLabel(column)}
        </span>
      )}
      <select
        data-testid={`${testId}-type`}
        aria-label={`${column.name} type`}
        value={column.type}
        disabled={disabled}
        onChange={(e) =>
          onChange(
            withType(column, e.target.value as TableColumnType, conceptUnit(project, column)),
          )
        }
      >
        {TABLE_COLUMN_TYPES.map((t) => (
          <option key={t} value={t}>
            {TYPE_TEXT[t]}
          </option>
        ))}
      </select>
      {column.type === 'quantity' && (
        <>
          <UnitInput
            size="sm"
            testId={`${testId}-unit`}
            value={column.unit ?? ''}
            disabled={disabled}
            aria-label={`${column.name} unit (UCUM)`}
            placeholder="Unit: kg, month, mL…"
            className={unitProblem ? 'tricc-table-grid__invalid' : undefined}
            title={unitProblem?.message}
            check={false}
            onChange={(unit) => onChange({ ...column, unit: unit.trim() })}
          />
          {unitProblem && (
            <span className="tricc-tables__error" data-testid={`${testId}-unit-problem`}>
              {unitProblem.message}
            </span>
          )}
        </>
      )}
      {kind === 'input' &&
        (column.concept ? (
          <span className="tricc-table-grid__concept" data-testid={`${testId}-concept`}>
            <code
              title={concept?.display ?? 'Not in any dictionary'}
              data-missing={concept ? undefined : 'true'}
            >
              {column.concept}
            </code>
            {!disabled && (
              <button
                type="button"
                className="tricc-table-grid__clear"
                aria-label={`Clear the concept of ${column.name}`}
                onClick={() => {
                  const { concept: _c, ...rest } = column
                  onChange(rest)
                }}
              >
                ×
              </button>
            )}
          </span>
        ) : (
          !disabled && (
            <Typeahead
              label={`Concept of ${column.name}`}
              testId={`${testId}-concept-search`}
              options={conceptOptions}
              placeholder="Concept (optional)"
              emptyMessage="No concept matches."
              initialSuggestions={0}
              onSelect={(code) => {
                const picked = findConcept(project, code)
                const type = columnTypeOf(picked?.dataType) ?? column.type
                onChange(withType({ ...column, concept: code }, type, picked?.unit))
              }}
            />
          )
        ))}
      {kind === 'input' && (
        <ColumnRetrievals
          column={column}
          project={project}
          disabled={disabled}
          testId={testId}
          onChange={onChange}
        />
      )}
      {!disabled && (
        <span className="tricc-table-grid__column-actions">
          {onLeft && (
            <button
              type="button"
              aria-label={`Move ${column.name} left`}
              title="Move left (argument order)"
              onClick={onLeft}
            >
              ←
            </button>
          )}
          {onRight && (
            <button
              type="button"
              aria-label={`Move ${column.name} right`}
              title="Move right (argument order)"
              onClick={onRight}
            >
              →
            </button>
          )}
          <button
            type="button"
            aria-label={`Remove the column ${column.name}`}
            title="Remove the column"
            data-testid={`${testId}-remove`}
            onClick={onRemove}
          >
            ×
          </button>
        </span>
      )}
    </div>
  )
}

/** A text box that commits on blur or Enter, so typing is one undo step and one sync. */
/**
 * A cell of an `activity` output column (a dispatch table, feature/20261224-segments-and-dispatch.md):
 * a picker over the project's activities and blocks, by title, with "nothing" (`null`, the row
 * calls nothing). A value that names no activity stays shown, marked unknown, until changed.
 */
function ActivityCell({
  value,
  onCommit,
  disabled,
  testId,
  problem,
  label,
}: {
  value: string
  onCommit: (value: string) => void
  disabled?: boolean
  testId: string
  problem?: TableProblem | undefined
  label?: string
}) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  const target = targetOfCell(value)
  const options = useMemo(() => {
    const all = Object.values(project.activities).map((a) => ({
      id: a.id,
      label: resolve(a.title, lang, lang) ?? a.id,
      block: activityKind(a) === 'block',
    }))
    all.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
    return { activities: all.filter((a) => !a.block), blocks: all.filter((a) => a.block) }
  }, [project.activities, lang])
  const text = (o: { id: string; label: string }) =>
    o.label === o.id ? o.id : `${o.label} · ${o.id}`
  return (
    <select
      data-testid={testId}
      aria-label={label}
      aria-invalid={problem ? true : undefined}
      title={problem?.message}
      className={`tricc-table-grid__activity${problem ? ' tricc-table-grid__invalid' : ''}`}
      value={target ?? 'null'}
      disabled={disabled}
      onChange={(e) => {
        if (e.target.value !== (target ?? 'null')) onCommit(e.target.value)
      }}
    >
      <option value="null">— nothing (null)</option>
      {target !== null && !project.activities[target] && (
        <option value={target}>{target} (unknown)</option>
      )}
      {options.activities.length > 0 && (
        <optgroup label="Activities">
          {options.activities.map((o) => (
            <option key={o.id} value={o.id}>
              {text(o)}
            </option>
          ))}
        </optgroup>
      )}
      {options.blocks.length > 0 && (
        <optgroup label="Blocks">
          {options.blocks.map((o) => (
            <option key={o.id} value={o.id}>
              {text(o)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  )
}

function CommitInput({
  value,
  onCommit,
  disabled,
  testId,
  problem,
  label,
  placeholder,
}: {
  value: string
  onCommit: (value: string) => void
  disabled?: boolean
  testId: string
  problem?: TableProblem | undefined
  label?: string
  placeholder?: string
}) {
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const commit = () => {
    if (draft !== undefined && draft !== value) onCommit(draft)
    setDraft(undefined)
  }
  return (
    <Input
      size="sm"
      data-testid={testId}
      aria-label={label}
      placeholder={placeholder}
      aria-invalid={problem ? true : undefined}
      title={problem?.message}
      className={problem ? 'tricc-table-grid__invalid' : undefined}
      value={draft ?? value}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setDraft(undefined)
      }}
    />
  )
}

/**
 * The retrievals a call that leaves this input out may read, next to its concept
 * (feature/20261201-calculate-functions.md §3): after the concept and an earlier call, in order.
 */
function ColumnRetrievals({
  column,
  project,
  disabled,
  testId,
  onChange,
}: {
  column: TableColumn
  project: Project
  disabled: boolean
  testId: string
  onChange: (next: TableColumn) => void
}) {
  const listed = column.retrievals ?? []
  const all = projectRetrievals(project)
  const labelOf = (code: string) => all.find((r) => r.code === code)?.label
  const options = all
    .filter((r) => !listed.includes(r.code))
    .map((r) => ({ id: r.code, label: r.label ?? r.code, hint: r.code }))
  const set = (retrievals: string[]) => {
    const { retrievals: _r, ...rest } = column
    onChange(retrievals.length ? { ...rest, retrievals } : rest)
  }
  if (disabled && listed.length === 0) return null
  return (
    <span className="tricc-table-grid__retrievals" data-testid={`${testId}-retrievals`}>
      {listed.map((code) => (
        <span
          key={code}
          className="tricc-table-grid__concept"
          data-testid={`${testId}-retrieval-${code}`}
        >
          <code title={labelOf(code) ?? 'Not a retrieval of the project'}>{code}</code>
          {!disabled && (
            <button
              type="button"
              className="tricc-table-grid__clear"
              aria-label={`Remove ${code} from ${column.name}`}
              onClick={() => set(listed.filter((r) => r !== code))}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {!disabled && options.length > 0 && (
        <Typeahead
          label={`Retrievals of ${column.name}`}
          testId={`${testId}-retrieval-search`}
          options={options}
          placeholder="Retrieval (optional)"
          emptyMessage="No retrieval matches."
          initialSuggestions={0}
          onSelect={(code) => set([...listed, code])}
        />
      )}
    </span>
  )
}

function conceptChoices(project: Project): TypeaheadOption[] {
  const out: TypeaheadOption[] = []
  const seen = new Set<string>()
  for (const cs of Object.values(project.codeSystems)) {
    for (const code of cs.conceptOrder) {
      const c = cs.concepts[code]
      if (!c || seen.has(code)) continue
      seen.add(code)
      out.push({
        id: code,
        label: c.display ?? code,
        hint: c.dataType ? `${code} · ${c.dataType}` : code,
      })
    }
  }
  return out
}

function findConcept(project: Project, code: string) {
  for (const cs of Object.values(project.codeSystems)) {
    const c = cs.concepts[code]
    if (c) return c
  }
  return undefined
}

/** The column type a concept's data type gives; undefined keeps the column's. */
export function columnTypeOf(dataType: string | undefined): TableColumnType | undefined {
  if (
    dataType === 'integer' ||
    dataType === 'decimal' ||
    dataType === 'boolean' ||
    dataType === 'string' ||
    dataType === 'quantity'
  )
    return dataType
  return undefined
}

/** `weight (kg)` for a quantity column, else its name. */
export function columnLabel(column: TableColumn): string {
  return column.type === 'quantity' ? `${column.name} (${column.unit || '?'})` : column.name
}

/**
 * The column with another type: a quantity keeps its unit or takes the concept's; any other
 * type drops the unit.
 */
function withType(
  column: TableColumn,
  type: TableColumnType,
  fromConcept: string | undefined,
): TableColumn {
  const { unit, ...rest } = column
  if (type !== 'quantity') return { ...rest, type }
  return { ...rest, type, unit: unit || fromConcept || '' }
}

/** The unit of the column's concept: a dictionary concept's, or a question's UCUM code. */
function conceptUnit(project: Project, column: TableColumn): string | undefined {
  if (!column.concept) return undefined
  const concept = findConcept(project, column.concept)
  if (concept?.unit) return concept.unit
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) {
      if (n.name === column.concept && (n.unit_code || n.unit)) return n.unit_code ?? n.unit
    }
  }
  return undefined
}

/** A test value: a number, or for a quantity column a number and a unit (`11500 g`). */
export function parseTestValue(text: string, column: TableColumn): InputValue {
  const t = text.trim()
  if (t === '') return null
  if (column.type === 'boolean') return t === 'true'
  if (column.type === 'string') return text
  const m = /^(-?\d+(?:[.,]\d+)?)\s*(.*)$/.exec(t)
  if (!m) return null
  const n = Number(m[1]!.replace(',', '.'))
  const unit = m[2]!.trim()
  if (unit && column.type === 'quantity') return { value: n, unit }
  return unit ? null : n
}

function show(values: (CellValue | undefined)[], table: DecisionTable): string {
  return values
    .map((v, i) => {
      const col = table.outputs[i]
      const name = table.outputs.length > 1 ? `${col?.name} = ` : ''
      if (v === undefined) return `${name}?`
      if (String(v) === '') return `${name}(empty)`
      const unit = col?.type === 'quantity' && col.unit ? ` ${col.unit}` : ''
      return `${name}${String(v)}${unit}`
    })
    .join(', ')
}

function describeResult(table: DecisionTable, result: ReturnType<typeof evaluateTable>): string {
  const rows = (list: number[]) => list.map((r) => r + 1).join(', ')
  const unread = result.inputProblems.map((p) => `${p.message} `).join('')
  if (result.matches.length === 0) return `${unread}No row matches: the result is empty.`
  const matched = `${unread}Matching rows: ${rows(result.matches)}.`
  if (result.policy === 'rule_order') {
    const list = result.value as (CellValue | undefined)[][]
    return `${matched} List: ${list.map((v) => `[${show(v, table)}]`).join(', ')}.`
  }
  const first = result.value as (CellValue | undefined)[]
  return `${matched} Row ${rows(result.kept)} gives ${show(first, table)}.`
}
