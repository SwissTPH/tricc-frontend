/**
 * The named messages shared with tricc_oo: `@tricc/lang` `errors.json` `messages` (contract
 * C15). The editor shows the same text as tricc_oo's export, with the editor's fix. Light (a JSON
 * file, no parser), so the main entry imports it.
 */
import errors from '@tricc/lang/errors.json' with { type: 'json' }

export type MessageSurface = 'editor' | 'export'

/** A hint: a text, or one text per surface (a surface without an entry has no hint). */
type Hint = string | Partial<Record<MessageSurface, string>>

export interface LangMessage {
  severity: 'error' | 'warning' | 'info'
  text: string
  fix: Record<MessageSurface, string>
  hints?: Record<string, Hint>
}

export type MessageCode = keyof typeof errors.messages

/** `errors.json` `messages`, by code. */
export const LANG_MESSAGES = errors.messages as Readonly<Record<MessageCode, LangMessage>>

/** `errors.json` `message_cases`: inputs and the rendered text, run by both sides. */
export const MESSAGE_CASES = errors.message_cases as unknown as readonly {
  code: MessageCode
  surface: MessageSurface
  hints: string[]
  values: Record<string, string | number>
  rendered: string
}[]

/**
 * As tricc_oo `render_message`: `text`, then `fix.<surface>` (the editor's by default), then one
 * hint (the first of `hintKeys` found in the message's `hints`, else `hints.default`), joined with
 * one space; then each `{placeholder}` is replaced by its value (`{{` and `}}` are literal braces,
 * as in Python's `format_map`). A placeholder with no value is left as written.
 */
export function langMessage(
  code: MessageCode,
  values: Record<string, string | number> = {},
  surface: MessageSurface = 'editor',
  hintKeys: readonly string[] = [],
): string {
  const m = LANG_MESSAGES[code]
  const parts = [m.text, m.fix[surface]]
  const hints = m.hints ?? {}
  const key = hintKeys.find((k) => k in hints) ?? ('default' in hints ? 'default' : undefined)
  const hint = key === undefined ? undefined : hints[key]
  const text = typeof hint === 'string' ? hint : hint?.[surface]
  if (text) parts.push(text)
  return parts
    .join(' ')
    .replace(/\{\{|\}\}|\{(\w+)\}/g, (all, name: string | undefined) =>
      all === '{{' ? '{' : all === '}}' ? '}' : name! in values ? String(values[name!]) : all,
    )
}
