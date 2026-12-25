import { useState } from 'react'
import Autocomplete from '@mui/material/Autocomplete'
import Chip from '@mui/material/Chip'
import TextField from '@mui/material/TextField'
import { normalizeLabels, parseLabels } from '@tricc/core'

/** Free labels as chips; a comma (or Enter) ends one. */
export function LabelsField({
  value,
  onChange,
  suggestions,
  testId = 'labels',
  label = 'Labels',
  disabled,
  size,
  helperText = 'Separate labels with a comma.',
  chipKind,
  openOnFocus,
}: {
  value: string[]
  onChange: (labels: string[]) => void
  suggestions: string[]
  testId?: string
  label?: string
  disabled?: boolean
  size?: 'small' | 'medium'
  helperText?: string
  /** A label drawn differently (a process chip): its `data-kind`, and the primary colour. */
  chipKind?: (label: string) => string | undefined
  /** Offer the suggestions on focus, not only while typing. */
  openOnFocus?: boolean
}) {
  const [input, setInput] = useState('')
  const [open, setOpen] = useState(false)
  return (
    <Autocomplete
      multiple
      freeSolo
      disabled={disabled}
      size={size}
      filterSelectedOptions
      options={suggestions}
      value={value}
      inputValue={input}
      // Suggestions only while typing, so the list never sits over the dialog's buttons.
      open={open && (openOnFocus || input.trim() !== '')}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      onInputChange={(_, text) => {
        if (text.includes(',')) {
          onChange(normalizeLabels([...value, ...parseLabels(text)]))
          setInput('')
        } else setInput(text)
      }}
      onChange={(_, next) => onChange(normalizeLabels(next as string[]))}
      onBlur={() => {
        if (input.trim()) onChange(normalizeLabels([...value, input]))
        setInput('')
      }}
      renderValue={(selected, getItemProps) =>
        selected.map((option, index) => {
          const { key, ...rest } = getItemProps({ index })
          const kind = chipKind?.(option)
          return (
            <Chip
              key={key}
              label={option}
              size="small"
              color={kind ? 'primary' : 'default'}
              data-kind={kind}
              data-testid={`${testId}-chip-${option}`}
              {...rest}
            />
          )
        })
      }
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          helperText={helperText}
          inputProps={{ ...params.inputProps, 'data-testid': testId }}
        />
      )}
    />
  )
}
