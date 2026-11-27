import { useId, useMemo } from 'react'
import { suggestUnits, validateUnit } from '@tricc/core'
import { Input, type InputProps } from './ui/input.js'

/**
 * A UCUM unit field (feature/20261127-decision-table-quantities.md): completion from the
 * common clinical units and the UCUM synonyms, and, when `check` is on, the reason a unit is
 * not UCUM with suggestions to click.
 */
export function UnitInput({
  value,
  onChange,
  check,
  testId,
  ...rest
}: Omit<InputProps, 'value' | 'onChange' | 'list'> & {
  value: string
  onChange: (value: string) => void
  /** Validate against UCUM (a quantity concept, or a question whose system is UCUM). */
  check: boolean
  testId: string
}) {
  const listId = useId()
  const options = useMemo(() => suggestUnits(value, 15), [value])
  const verdict = useMemo(
    () => (check && value.trim() ? validateUnit(value) : undefined),
    [check, value],
  )
  const invalid = verdict && !verdict.valid ? verdict : undefined
  return (
    <>
      <Input
        {...rest}
        data-testid={testId}
        value={value}
        list={listId}
        aria-invalid={invalid ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.name}
          </option>
        ))}
      </datalist>
      {invalid && (
        <p className="tricc-unit-input__warning" role="status" data-testid={`${testId}-warning`}>
          {invalid.message}
          {invalid.suggestions.slice(0, 3).map((s) => (
            <button
              key={s.code}
              type="button"
              className="tricc-chip"
              data-testid={`${testId}-suggestion-${s.code}`}
              title={s.name}
              disabled={rest.disabled}
              onClick={() => onChange(s.code)}
            >
              {s.code}
            </button>
          ))}
        </p>
      )}
    </>
  )
}
