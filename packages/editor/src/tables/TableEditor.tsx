import { useMemo, useState } from 'react'
import {
  HIT_POLICIES,
  evaluateTable,
  tableProblems,
  tableUsage,
  validateTables,
  type DecisionTable,
  type HitPolicy,
  type InputValue,
  type Project,
  type TableColumn,
} from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot } from '../runtime/context.js'
import { ConfirmDelete } from '../components/Dialog.js'

import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { downloadTable, type TableFormat } from './files.js'
import {
  conceptChoices,
  parseTestValue,
  POLICY_TEXT,
  columnLabel,
  describeResult,
} from './columns.js'
import { CommitInput, ColumnHeader } from './ColumnHeader.js'
import { useLang } from '../cql/lang.js'

const ID = /^[A-Za-z][A-Za-z0-9_]*$/

export function TableEditor({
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
      validateTables(project).filter(
        (i) =>
          i.location.tableId === table.id &&
          i.location.row === undefined &&
          i.rule !== 'dmn.unused',
      ),
    [project, table.id],
  )
  const conceptOptions = useMemo(() => conceptChoices(project), [project])
  const inputs = table.inputs.length
  const set = (next: DecisionTable) => mutate((tx) => tx.setDecisionTable(next))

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
    columns[isInput ? index : index - inputs] = next
    set(isInput ? { ...table, inputs: columns } : { ...table, outputs: columns })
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
                <li key={n}>{i.message}</li>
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
