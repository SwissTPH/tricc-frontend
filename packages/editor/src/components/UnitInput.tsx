import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { suggestUnits, validateUnit, type UnitSuggestion } from '@tricc/core'
import { Input, type InputProps } from './ui/input.js'

/**
 * A UCUM unit field (feature/20261127-decision-table-quantities.md) that searches units by
 * code or by name, as an author types them (`month`, `months`, `millilitre`, `celsius`), and
 * fills in the UCUM code picked (`mo`).
 *
 * The field shows the unit's name (`month`) with its code beside it; the code is what is saved.
 * Focusing the field selects the name, so typing searches again.
 *
 * The value is committed when an option is picked, on Enter and on leaving the field, not on
 * every key. Enter keeps a valid code typed in full (`mg/kg/d`) and otherwise picks the
 * highlighted unit. When `check` is on, a committed unit that is not UCUM shows why, with
 * suggestions to click.
 */
export function UnitInput({
  value,
  onChange,
  check,
  testId,
  className,
  ...rest
}: Omit<InputProps, 'value' | 'onChange' | 'list' | 'role'> & {
  value: string
  onChange: (value: string) => void
  /** Validate against UCUM (a quantity concept, a question whose system is UCUM, a column). */
  check: boolean
  testId: string
}) {
  const listId = useId()
  const rootRef = useRef<HTMLSpanElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  /** The text being typed; undefined while it is the committed value. */
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  /** The name shown for the saved code; the code itself when it is not UCUM. */
  const shown = useMemo(() => {
    const v = value.trim() ? validateUnit(value) : undefined
    return v?.valid ? v.name : value
  }, [value])
  const labelled = draft === undefined && shown !== value
  const text = draft ?? shown
  const options = useMemo<UnitSuggestion[]>(
    () => (open ? suggestUnits(draft ?? '', 12) : []),
    [open, draft],
  )
  const verdict = useMemo(
    () => (check && value.trim() ? validateUnit(value) : undefined),
    [check, value],
  )
  const invalid = verdict && !verdict.valid ? verdict : undefined
  const locked = rest.disabled || rest.readOnly

  useEffect(() => setHighlight(0), [draft])
  useEffect(() => {
    if (open) listRef.current?.children[highlight]?.scrollIntoView?.({ block: 'nearest' })
  }, [highlight, open])

  const commit = (next: string) => {
    setDraft(undefined)
    setOpen(false)
    if (next !== value) onChange(next)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault()
        if (!open) return setOpen(true)
        const n = options.length || 1
        setHighlight((h) => (h + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
        break
      }
      case 'Enter': {
        e.preventDefault()
        if (draft === undefined && !open) return
        const typed = (draft ?? value).trim()
        const valid = typed !== '' && validateUnit(typed).valid
        const picked = open ? options[highlight] : undefined
        // A valid code typed in full stays, unless the author moved to another option.
        commit(picked && (!valid || highlight > 0) ? picked.code : typed)
        break
      }
      case 'Escape':
        if (open || draft !== undefined) {
          e.preventDefault()
          setDraft(undefined)
          setOpen(false)
        }
        break
      case 'Tab':
        setOpen(false)
        break
    }
  }

  return (
    <span className="tricc-unit-input" ref={rootRef}>
      <span className="tricc-unit-input__box">
        <Input
          {...rest}
          className={[className, labelled ? 'tricc-unit-input__field--labelled' : '']
            .filter(Boolean)
            .join(' ')}
          data-testid={testId}
          data-value={value}
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[highlight] ? `${listId}-${highlight}` : undefined}
          aria-invalid={invalid ? true : undefined}
          autoComplete="off"
          value={text}
          onChange={(e) => {
            setDraft(e.target.value)
            setOpen(true)
          }}
          onFocus={(e) => {
            if (locked) return
            e.currentTarget.select()
            setOpen(true)
          }}
          onBlur={(e) => {
            if (rootRef.current?.contains(e.relatedTarget as Node)) return
            if (draft !== undefined) commit(draft.trim())
            else setOpen(false)
          }}
          onKeyDown={onKeyDown}
        />
        {labelled && (
          <code className="tricc-unit-input__code" data-testid={`${testId}-code`} aria-hidden>
            {value}
          </code>
        )}
      </span>
      {open && !locked && options.length > 0 && (
        <ul
          id={listId}
          ref={listRef}
          role="listbox"
          aria-label="UCUM units"
          className="tricc-typeahead__list tricc-unit-input__list"
          data-testid={`${testId}-list`}
        >
          {options.map((o, i) => (
            <li
              key={o.code}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === highlight}
              className={i === highlight ? 'is-highlighted' : ''}
              data-testid={`${testId}-option-${o.code}`}
              // Keep the focus in the field so its blur does not commit the typed text first.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHighlight(i)}
              onClick={() => commit(o.code)}
            >
              <span className="tricc-typeahead__label">{o.name}</span>
              <code className="tricc-typeahead__hint">{o.code}</code>
            </li>
          ))}
        </ul>
      )}
      {invalid && (
        <span className="tricc-unit-input__warning" role="status" data-testid={`${testId}-warning`}>
          {invalid.message}
          {invalid.suggestions.slice(0, 3).map((s) => (
            <button
              key={s.code}
              type="button"
              className="tricc-chip"
              data-testid={`${testId}-suggestion-${s.code}`}
              title={s.name}
              disabled={locked}
              onClick={() => commit(s.code)}
            >
              {s.code}
            </button>
          ))}
        </span>
      )}
    </span>
  )
}
