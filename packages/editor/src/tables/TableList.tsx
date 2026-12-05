import { useMemo, useRef, useState } from 'react'
import { validateTables, type DecisionTable, type Project } from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot } from '../runtime/context.js'

import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { TABLE_FILE_ACCEPT, readTableFile } from './files.js'
import { errorMessage } from '../lib/error-message.js'
import { useLang } from '../cql/lang.js'
import { POLICY_TEXT } from './columns.js'

export function TableList({ onOpen }: { onOpen: (id: string) => void }) {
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
