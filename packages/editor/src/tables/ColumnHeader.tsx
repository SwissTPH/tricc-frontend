import { useState } from 'react'
import {
  TABLE_COLUMN_TYPES,
  projectRetrievals,
  unitName,
  type Project,
  type TableColumn,
  type TableColumnType,
  type TableProblem,
} from '@tricc/core'

import { Typeahead, type TypeaheadOption } from '../components/Typeahead.js'
import { UnitInput } from '../components/UnitInput.js'

import { Input } from '../components/ui/input.js'
import { findConcept, columnLabel, withType, conceptUnit, columnTypeOf } from './columns.js'

const TYPE_TEXT: Record<TableColumnType, string> = {
  string: 'Text',
  integer: 'Whole number',
  decimal: 'Number',
  boolean: 'Yes/no',
  quantity: 'Quantity',
}

export function ColumnHeader({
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
export function CommitInput({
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
