import type { SelectOption } from '@tricc/core'

/** Mark one answer as processed as `None` (or none of them): at most one per question. */
export function withNone(options: SelectOption[], noneId: string | undefined): SelectOption[] {
  return options.map((o) => {
    const { is_none: _was, ...rest } = o
    return o.id === noneId ? { ...rest, is_none: true } : rest
  })
}
