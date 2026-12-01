import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Project } from '@tricc/core'
import { presentCql } from './present.js'
import {
  NAME_SCOPES,
  completionAt,
  functionCallAt,
  type CompletionContext,
  type NameScope,
} from './complete.js'
import { FUNCTION_LABELS } from './function-labels.js'
import { TableAssist, tableNamePrefix } from './TableAssist.js'
import type { CqlMark } from './lint.js'

export interface CqlSourceHandle {
  /** Insert at the cursor (or over the selection); `select` is relative to `text`. */
  insert: (text: string, select?: [number, number], spaced?: boolean) => void
  focus: () => void
  /** Put the cursor or a selection, and focus. */
  select: (start: number, end?: number) => void
}

const NAVIGATION = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

/** The complete reference `"…"` ending just before `at` (Backspace) or starting at `at` (Delete). */
export function referenceAround(
  text: string,
  at: number,
  side: 'before' | 'after',
): [number, number] | undefined {
  const quotesBefore = (n: number) => (text.slice(0, n).match(/"/g) ?? []).length
  if (side === 'before') {
    if (text[at - 1] !== '"' || quotesBefore(at - 1) % 2 === 0) return undefined
    const open = text.lastIndexOf('"', at - 2)
    return open >= 0 ? [open, at] : undefined
  }
  if (text[at] !== '"' || quotesBefore(at) % 2 === 1) return undefined
  const close = text.indexOf('"', at + 1)
  return close >= 0 && !text.slice(at, close).includes('\n') ? [at, close + 1] : undefined
}

/**
 * The CQL side (feature/20261128-cql-editor-and-readable-view.md §1.5): a textarea over a
 * highlighted copy of the text, with error marks, completion at the cursor and signature help.
 * The textarea holds the stored text unchanged.
 */
export const CqlSource = forwardRef<
  CqlSourceHandle,
  {
    id: string
    testId: string
    value: string
    readOnly: boolean
    rows: number
    singleLine?: boolean
    project: Project
    complete: Omit<CompletionContext, 'testId' | 'project'>
    marks: CqlMark[]
    highlight?: [number, number] | null
    /** The cursor moved: the range of the token it is in, for the readable side. */
    onPoint?: (range: [number, number] | null) => void
    onChange: (value: string) => void
    /** Ctrl+Z / Ctrl+Shift+Z in the field: the editor's own history. */
    onUndo?: () => void
    onRedo?: () => void
    fill?: boolean
  }
>(function CqlSource(
  {
    id,
    testId,
    value,
    readOnly,
    rows,
    singleLine,
    project,
    complete,
    marks,
    highlight,
    onPoint,
    onChange,
    onUndo,
    onRedo,
    fill,
  },
  ref,
) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const layerRef = useRef<HTMLPreElement>(null)
  const caretRef = useRef<HTMLSpanElement>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const last = useRef<{ start: number; end: number }>({ start: value.length, end: value.length })
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [caret, setCaret] = useState<{ top: number; left: number } | null>(null)
  // Suggestions follow typing only: a click, an arrow key or leaving the field ends the search,
  // and a finished reference is then removed whole by Backspace.
  const [typing, setTyping] = useState(false)
  const [scope, setScope] = useState<NameScope>('main')

  const place = (start: number, end = start) => {
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(start, end)
      setCursor(start === end ? start : null)
      last.current = { start, end }
    })
  }

  const replace = (from: number, to: number, text: string, select?: [number, number]) => {
    onChange(value.slice(0, from) + text + value.slice(to))
    if (select) place(from + select[0], from + select[1])
    else place(from + text.length)
  }

  useImperativeHandle(ref, () => ({
    insert: (text, select, spaced = true) => {
      const { start, end } = last.current
      const from = Math.min(start, value.length)
      const to = Math.min(end, value.length)
      const sep = spaced && from > 0 && !/\s/.test(value[from - 1]!) ? ' ' : ''
      const shifted = select
        ? ([select[0] + sep.length, select[1] + sep.length] as [number, number])
        : undefined
      replace(from, to, sep + text, shifted)
    },
    focus: () => inputRef.current?.focus(),
    select: (start, end = start) => place(start, end),
  }))

  const ctx = useMemo<CompletionContext>(
    () => ({ ...complete, project, testId, scope }),
    [complete, project, testId, scope],
  )
  const completion =
    !readOnly && typing && cursor !== null ? completionAt(value, cursor, ctx) : undefined
  const key = completion ? `${completion.kind}:${completion.from}:${value}` : null
  const shown = completion && dismissed !== key ? completion : undefined
  const typingTable = typing && cursor !== null && !!tableNamePrefix(value, cursor, project)
  const call = cursor !== null ? functionCallAt(value, cursor) : undefined

  const track = (el: HTMLTextAreaElement) => {
    last.current = { start: el.selectionStart, end: el.selectionEnd }
    const at = el.selectionStart === el.selectionEnd ? el.selectionStart : null
    setCursor(at)
    setActive(0)
    if (onPoint) onPoint(at === null ? [el.selectionStart, el.selectionEnd] : tokenAt(value, at))
  }

  useLayoutEffect(() => {
    const mark = caretRef.current
    const next =
      key !== null && key !== dismissed && mark
        ? { top: mark.offsetTop, left: mark.offsetLeft }
        : null
    setCaret((prev) => (prev?.top === next?.top && prev?.left === next?.left ? prev : next))
  }, [key, dismissed, cursor, value])

  // Grow with the wrapped text (not in the large window, where it fills the height).
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el || fill) return
    el.style.height = 'auto'
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + 2}px`
  }, [value, fill])

  const accept = (index: number) => {
    const item = shown?.items[index]
    if (!shown || !item || item.disabled || cursor === null) return
    replace(shown.from, shown.to ?? cursor, item.insert, item.select)
    setTyping(false)
  }

  const lines = Math.max(rows, value.split('\n').length)
  const at = marks.find((m) => m.at)?.at
  return (
    <div
      className={fill ? 'tricc-cql-src tricc-cql-src--fill' : 'tricc-cql-src'}
      data-readonly={readOnly || undefined}
      data-own-undo
    >
      <div className="tricc-cql-src__box">
        <pre ref={layerRef} className="tricc-cql-src__layer" aria-hidden="true">
          {highlightLayer(value, { error: at, highlight, caret: shown ? cursor : null, caretRef })}
          {'\n'}
        </pre>
        <textarea
          id={id}
          ref={inputRef}
          rows={lines}
          className="tricc-cql-src__input tricc-cql__input"
          data-testid={testId}
          value={value}
          readOnly={readOnly}
          disabled={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={!!shown}
          onChange={(e) => {
            onChange(e.target.value)
            setTyping(true)
            track(e.target)
          }}
          onSelect={(e) => track(e.currentTarget)}
          onClick={(e) => {
            setTyping(false)
            track(e.currentTarget)
          }}
          onBlur={() => {
            setCursor(null)
            setTyping(false)
          }}
          onScroll={(e) => {
            if (layerRef.current) layerRef.current.scrollTop = e.currentTarget.scrollTop
          }}
          onKeyDown={(e) => {
            const mod = (e.ctrlKey || e.metaKey) && !e.altKey
            const k = e.key.toLowerCase()
            if (mod && (k === 'z' || k === 'y')) {
              e.preventDefault()
              if (k === 'y' || e.shiftKey) onRedo?.()
              else onUndo?.()
              return
            }
            if (shown) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                const n = shown.items.length
                if (n) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
                return
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault()
                accept(active)
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setDismissed(key)
                return
              }
            }
            if (NAVIGATION.has(e.key)) setTyping(false)
            const el = e.currentTarget
            if (
              !typing &&
              (e.key === 'Backspace' || e.key === 'Delete') &&
              el.selectionStart === el.selectionEnd
            ) {
              const ref = referenceAround(
                value,
                el.selectionStart,
                e.key === 'Backspace' ? 'before' : 'after',
              )
              if (ref) {
                e.preventDefault()
                replace(ref[0], ref[1], '')
                return
              }
            }
            if (singleLine && e.key === 'Enter') e.preventDefault()
          }}
        />
        {shown && (
          <ul
            className="tricc-cql-src__complete"
            role="listbox"
            aria-label={shown.kind === 'table' ? 'Tables' : 'Suggestions'}
            data-testid={shown.kind === 'table' ? `${testId}-tables` : `${testId}-complete`}
            style={
              caret
                ? {
                    top: caret.top + 20,
                    left: Math.max(
                      0,
                      Math.min(caret.left - 8, (inputRef.current?.offsetWidth ?? 0) - 256),
                    ),
                  }
                : undefined
            }
          >
            {shown.kind === 'name' && (
              <li className="tricc-cql-src__scopes" role="presentation">
                {NAME_SCOPES.map((s) => (
                  <button
                    key={s.scope}
                    type="button"
                    aria-pressed={scope === s.scope}
                    data-testid={`${testId}-scope-${s.scope}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setScope(s.scope)
                      setActive(0)
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </li>
            )}
            {shown.items.length === 0 && (
              <li className="tricc-cql-src__none" role="presentation">
                Nothing matches in {NAME_SCOPES.find((s) => s.scope === scope)?.label}.
              </li>
            )}
            {shown.items.map((item, i) => (
              <li key={item.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  aria-disabled={!!item.disabled || undefined}
                  title={item.disabled}
                  data-testid={item.testId ?? `${testId}-complete-${item.key}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => accept(i)}
                >
                  <code>{item.label}</code>
                  {item.detail && <span> — {item.detail}</span>}
                  {item.disabled && <em> {item.disabled}</em>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!readOnly && !typingTable && (
        <TableAssist
          project={project}
          text={value}
          cursor={cursor}
          testId={testId}
          onComplete={(from, text) => replace(from, cursor ?? value.length, text)}
        />
      )}
      {call && (
        <p className="tricc-cql__signature" data-testid={`${testId}-fn-signature`}>
          <code>
            {call.name}(
            {FUNCTION_LABELS[call.name]!.params.map((p, i) => (
              <span key={p}>
                {i > 0 && ', '}
                {i === call.arg ? <strong>{p}</strong> : p}
              </span>
            ))}
            )
          </code>{' '}
          — {FUNCTION_LABELS[call.name]!.help}
        </p>
      )}
    </div>
  )
})

/** The token range the cursor is in. */
function tokenAt(text: string, at: number): [number, number] | null {
  let offset = 0
  for (const t of presentCql(text).tokens) {
    const end = offset + t.text.length
    if (at >= offset && at <= end && !/^\s+$/.test(t.text)) return [offset, end]
    offset = end
  }
  return null
}

/** The highlighted copy behind the textarea: token colours, the error mark, the linked range. */
function highlightLayer(
  text: string,
  opts: {
    error?: [number, number]
    highlight?: [number, number] | null
    caret: number | null
    caretRef: React.RefObject<HTMLSpanElement>
  },
): ReactNode[] {
  const out: ReactNode[] = []
  let offset = 0
  let key = 0
  const cuts = new Set<number>()
  for (const r of [opts.error, opts.highlight ?? undefined]) if (r) r.forEach((n) => cuts.add(n))
  if (opts.caret !== null) cuts.add(opts.caret)
  for (const t of presentCql(text).tokens) {
    // Split a token at the mark boundaries so each piece gets its own classes.
    const points = [
      offset,
      ...[...cuts].filter((n) => n > offset && n < offset + t.text.length).sort((a, b) => a - b),
      offset + t.text.length,
    ]
    for (let p = 0; p < points.length - 1; p++) {
      const from = points[p]!
      const to = points[p + 1]!
      if (from === opts.caret) out.push(<span key={`c${key++}`} ref={opts.caretRef} />)
      const piece = text.slice(from, to)
      // Colour only: anything changing widths would move the text off the caret.
      const cls = [`tricc-cql-src__tok--${t.kind}`]
      if (opts.error && from < opts.error[1] && opts.error[0] < to)
        cls.push('tricc-cql-src__tok--error')
      if (opts.highlight && from < opts.highlight[1] && opts.highlight[0] < to)
        cls.push('is-linked')
      out.push(
        <span key={key++} className={cls.join(' ')}>
          {piece}
        </span>,
      )
    }
    offset += t.text.length
  }
  if (opts.caret !== null && opts.caret >= offset)
    out.push(<span key={`c${key++}`} ref={opts.caretRef} />)
  return out
}
