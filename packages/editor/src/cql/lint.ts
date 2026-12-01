import type { CqlDiagnostic } from './present.js'
import type { LangModule } from './lang.js'

export interface CqlMark extends CqlDiagnostic {
  /** Where the error is in the text, when the parser says: `[from, to)`. */
  at?: [number, number]
}

/**
 * The field's messages: the shared parser's once it is loaded (the build's own rules), the fast
 * tokenizer's until then. A plain syntax error keeps the tokenizer's wording when it has one
 * ("missing its closing quote"); a construct outside the profile uses `errors.json`.
 */
export function lintCql(
  value: string,
  quick: CqlDiagnostic[],
  lang: LangModule | undefined,
): CqlMark[] {
  if (!lang || value.trim() === '') return quick
  const [error] = lang.parseCql(value).errors
  if (!error) return []
  if (error.code === 'E_CQL_SYNTAX' && quick.length > 0) return quick
  const where = value.includes('\n')
    ? `line ${error.line}, column ${error.column + 1}`
    : `column ${error.column + 1}`
  const at = offsetRange(value, error.line, error.column)
  const message =
    error.code === 'E_CQL_SYNTAX'
      ? syntaxMessage(value, at, error.message, where)
      : `${error.message} (${where})`
  return [{ severity: 'error', message, at }]
}

/**
 * ANTLR's wording ("mismatched input '…' expecting <EOF>") rewritten for an author: where it
 * breaks, and a hint when a complete expression is followed by more text.
 */
export function syntaxMessage(
  text: string,
  at: [number, number],
  raw: string,
  where: string,
): string {
  if (/missing '\)'/.test(raw)) return `Error in CQL syntax: a bracket is not closed (${where}).`
  if (at[0] >= text.trimEnd().length) {
    return `Error in CQL syntax: the expression is not finished (${where}).`
  }
  const near = text.slice(at[0], at[1])
  const shown = near.length > 24 ? `${near.slice(0, 23)}…` : near
  const quoted = shown.startsWith('"') ? shown : `"${shown}"`
  const hint = /expecting <EOF>/.test(raw)
    ? ' Is an operator such as and / or missing before it?'
    : ''
  return `Error in CQL syntax near ${quoted} (${where}).${hint}`
}

/** The word at a 1-based line and 0-based column, or one character when there is none. */
export function offsetRange(text: string, line: number, column: number): [number, number] {
  const lines = text.split('\n')
  let from = 0
  for (let l = 0; l < Math.min(line - 1, lines.length - 1); l++) from += lines[l]!.length + 1
  from = Math.min(text.length, from + column)
  const word = /^[A-Za-z0-9_]+|^"[^"\n]*"?|^'[^'\n]*'?/.exec(text.slice(from))
  const to = Math.min(text.length, from + Math.max(1, word?.[0].length ?? 1))
  return [from, Math.max(from, to)]
}
