import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { Compartment, EditorState, Prec } from '@codemirror/state'
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { bracketMatching } from '@codemirror/language'
import { insertNewline, standardKeymap } from '@codemirror/commands'
import { bundledStatements, outputContexts, projectStatements, type Project } from '@tricc/core'
import { presentCql } from './present.js'
import { functionHelpByOutput } from './function-labels.js'
import {
  NAME_SCOPES,
  completionAt,
  functionCallAt,
  type CompletionContext,
  type NameScope,
} from './complete.js'
import { TableAssist, tableNamePrefix } from './TableAssist.js'
import type { CqlMark } from './lint.js'
import {
  cqlDecorations,
  cqlSize,
  cqlTheme,
  external,
  problemFit,
  problemGutter,
  problemTooltip,
  remoteCursors,
  setRanges,
  setRemoteCarets,
  useDarkScheme,
  type CqlDiagnostic,
  type RemoteCaret,
} from './codemirror.js'

/** A validation problem of the expression (`Issue` of `@tricc/core`, the fields used here). */
export interface CqlIssue {
  rule: string
  severity: string
  message: string
  location?: { range?: [number, number] }
}

export interface CqlSourceHandle {
  /** Insert at the cursor (or over the selection); `select` is relative to `text`. */
  insert: (text: string, select?: [number, number], spaced?: boolean) => void
  focus: () => void
  /** Put the cursor or a selection, and focus. */
  select: (start: number, end?: number) => void
}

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
 * The CQL side (feature/20261128-cql-editor-and-readable-view.md §1.5): a CodeMirror editor with
 * token colours, error marks, completion at the cursor and signature help. The editor holds the
 * stored text unchanged; its look follows the app's light or dark scheme.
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
    /** Problems found by validation (tables, functions), at their call when it is known. */
    issues?: CqlIssue[]
    highlight?: [number, number] | null
    /** The cursor moved: the range of the token it is in, for the readable side. */
    onPoint?: (range: [number, number] | null) => void
    onChange: (value: string) => void
    /** Ctrl+Z / Ctrl+Shift+Z in the field: the editor's own history. */
    onUndo?: () => void
    onRedo?: () => void
    fill?: boolean
    /** Other people's carets and selections in this expression (live presence). */
    remote?: RemoteCaret[]
    /** This person's selection moved, in characters: for the others to see. */
    onSelection?: (anchor: number, head: number) => void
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
    issues,
    highlight,
    onPoint,
    onChange,
    onUndo,
    onRedo,
    fill,
    remote,
    onSelection,
  },
  ref,
) {
  const boxRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const [compartments] = useState(() => ({
    editable: new Compartment(),
    attributes: new Compartment(),
    scheme: new Compartment(),
    gutter: new Compartment(),
    size: new Compartment(),
  }))
  const dark = useDarkScheme()
  const [cursor, setCursor] = useState<number | null>(null)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [caret, setCaret] = useState<{ top: number; left: number } | null>(null)
  // Suggestions follow typing only: a click, an arrow key or leaving the field ends the search,
  // and a finished reference is then removed whole by Backspace.
  const [typing, setTyping] = useState(false)
  const [scope, setScope] = useState<NameScope>('main')

  /** Replace `[from, to)` by `text` as one change of the author's, then put the cursor. */
  const replace = (from: number, to: number, text: string, select?: [number, number]) => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      changes: { from, to, insert: text },
      selection: select
        ? { anchor: from + select[0], head: from + select[1] }
        : { anchor: from + text.length },
      userEvent: 'input.complete',
      scrollIntoView: true,
    })
    view.focus()
  }

  useImperativeHandle(ref, () => ({
    insert: (text, select, spaced = true) => {
      const view = viewRef.current
      if (!view) return
      const { from, to } = view.state.selection.main
      const doc = view.state.doc.toString()
      const sep = spaced && from > 0 && !/\s/.test(doc[from - 1]!) ? ' ' : ''
      const shifted = select
        ? ([select[0] + sep.length, select[1] + sep.length] as [number, number])
        : undefined
      replace(from, to, sep + text, shifted)
    },
    focus: () => viewRef.current?.focus(),
    // After an undo the new text arrives with the next render: place the cursor after it.
    select: (start, end = start) =>
      requestAnimationFrame(() => {
        const view = viewRef.current
        if (!view) return
        const n = view.state.doc.length
        view.dispatch({
          selection: { anchor: Math.min(start, n), head: Math.min(end, n) },
          scrollIntoView: true,
        })
        view.focus()
      }),
  }))

  const staticArgs = useMemo(() => staticFunctionArgs(project), [project])
  const ctx = useMemo<CompletionContext>(
    () => ({ ...complete, project, testId, scope, staticArgs }),
    [complete, project, testId, scope, staticArgs],
  )
  const completion =
    !readOnly && typing && cursor !== null ? completionAt(value, cursor, ctx) : undefined
  const key = completion ? `${completion.kind}:${completion.from}:${value}` : null
  const shown = completion && dismissed !== key ? completion : undefined
  const typingTable = typing && cursor !== null && !!tableNamePrefix(value, cursor, project)
  const call = cursor !== null ? functionCallAt(value, cursor, complete.functions) : undefined

  const accept = (index: number) => {
    const item = shown?.items[index]
    if (!shown || !item || item.disabled || cursor === null) return
    replace(shown.from, shown.to ?? cursor, item.insert, item.select)
    setTyping(false)
  }

  // The editor's handlers are made once: they read what they need from here.
  const live = useRef({
    shown,
    active,
    key,
    typing,
    singleLine,
    accept,
    onChange,
    onPoint,
    onSelection,
  })
  live.current = {
    shown,
    active,
    key,
    typing,
    singleLine,
    accept,
    onChange,
    onPoint,
    onSelection,
  }
  const history = useRef({ onUndo, onRedo })
  history.current = { onUndo, onRedo }

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return

    /** The cursor (or selection) moved: completion, signature help and the readable side follow. */
    const track = (view: EditorView) => {
      const sel = view.state.selection.main
      const at = sel.empty ? sel.head : null
      setCursor(at)
      setActive(0)
      live.current.onPoint?.(
        at === null ? [sel.from, sel.to] : tokenAt(view.state.doc.toString(), at),
      )
    }
    const shownKeys = (run: () => void) => () => {
      if (!live.current.shown) return false
      run()
      return true
    }
    const removeReference = (side: 'before' | 'after') => (view: EditorView) => {
      const sel = view.state.selection.main
      if (live.current.typing || !sel.empty) return false
      const range = referenceAround(view.state.doc.toString(), sel.head, side)
      if (!range) return false
      view.dispatch({
        changes: { from: range[0], to: range[1] },
        userEvent: side === 'before' ? 'delete.backward' : 'delete.forward',
      })
      return true
    }
    const redo = () => {
      history.current.onRedo?.()
      return true
    }

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        // Insert adds at the end until the author puts the cursor somewhere.
        selection: { anchor: value.length },
        extensions: [
          Prec.highest(
            keymap.of([
              {
                key: 'Mod-z',
                preventDefault: true,
                run: () => {
                  history.current.onUndo?.()
                  return true
                },
              },
              { key: 'Mod-Shift-z', preventDefault: true, run: redo },
              // Shift makes the key `Z`, which some keyboards report without a key code.
              { key: 'Mod-Z', preventDefault: true, run: redo },
              { key: 'Mod-y', preventDefault: true, run: redo },
              {
                key: 'ArrowDown',
                run: shownKeys(() => {
                  const n = live.current.shown!.items.length
                  if (n) setActive((i) => (i + 1) % n)
                }),
              },
              {
                key: 'ArrowUp',
                run: shownKeys(() => {
                  const n = live.current.shown!.items.length
                  if (n) setActive((i) => (i + n - 1) % n)
                }),
              },
              { key: 'Tab', run: shownKeys(() => live.current.accept(live.current.active)) },
              {
                key: 'Enter',
                run: (v) => {
                  if (live.current.shown) live.current.accept(live.current.active)
                  else if (!live.current.singleLine) insertNewline(v)
                  return true
                },
              },
              {
                key: 'Escape',
                stopPropagation: true,
                run: shownKeys(() => setDismissed(live.current.key)),
              },
              { key: 'Backspace', run: removeReference('before') },
              { key: 'Delete', run: removeReference('after') },
            ]),
          ),
          keymap.of(standardKeymap),
          EditorView.lineWrapping,
          bracketMatching(),
          highlightActiveLine(),
          compartments.gutter.of([]),
          compartments.size.of([]),
          EditorState.tabSize.of(2),
          cqlDecorations,
          remoteCursors,
          problemTooltip,
          problemFit,
          cqlTheme,
          compartments.editable.of([]),
          compartments.attributes.of([]),
          compartments.scheme.of([]),
          EditorView.domEventHandlers({
            mousedown: () => {
              setTyping(false)
              return false
            },
          }),
          EditorView.updateListener.of((u) => {
            const own = !u.transactions.some((tr) => tr.annotation(external))
            if (u.docChanged && own) {
              live.current.onChange(u.state.doc.toString())
              const typed = u.transactions.some(
                (tr) =>
                  (tr.isUserEvent('input') || tr.isUserEvent('delete')) &&
                  !tr.isUserEvent('input.complete'),
              )
              if (typed) setTyping(true)
            }
            if (u.selectionSet || u.docChanged) {
              const { anchor, head } = u.state.selection.main
              live.current.onSelection?.(anchor, head)
              if (u.transactions.some((tr) => tr.isUserEvent('select'))) setTyping(false)
              track(u.view)
            }
            if (u.focusChanged) {
              if (u.view.hasFocus) track(u.view)
              else {
                setCursor(null)
                setTyping(false)
              }
            }
          }),
        ],
      }),
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // The editor is made once; the effects below keep it in step with the props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The text changed outside the editor (undo, revert, another field): only the part that differs.
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    const doc = view.state.doc.toString()
    if (doc === value) return
    let p = 0
    while (p < doc.length && p < value.length && doc[p] === value[p]) p++
    let q = 0
    while (
      q < doc.length - p &&
      q < value.length - p &&
      doc[doc.length - 1 - q] === value[value.length - 1 - q]
    )
      q++
    view.dispatch({
      changes: { from: p, to: doc.length - q, insert: value.slice(p, value.length - q) },
      annotations: external.of(true),
    })
  }, [value])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.editable.reconfigure([
        EditorView.editable.of(!readOnly),
        EditorState.readOnly.of(readOnly),
      ]),
    })
  }, [readOnly, compartments])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: setRemoteCarets.of(remote ?? []) })
  }, [remote])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.size.reconfigure(cqlSize(rows, !!fill)),
    })
  }, [rows, fill, compartments])

  // Line numbers in the large window, where an expression runs over many lines.
  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.gutter.reconfigure(
        fill ? [problemGutter, lineNumbers(), highlightActiveLineGutter()] : [],
      ),
    })
  }, [fill, compartments])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.scheme.reconfigure(EditorView.darkTheme.of(dark)),
    })
  }, [dark, compartments])

  const expanded = !!shown
  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.attributes.reconfigure(
        EditorView.contentAttributes.of({
          id,
          'data-testid': testId,
          'aria-labelledby': `${id}-label`,
          'aria-readonly': String(readOnly),
          'aria-autocomplete': 'list',
          'aria-expanded': String(expanded),
          spellcheck: 'false',
          autocapitalize: 'off',
          autocorrect: 'off',
          autocomplete: 'off',
        }),
      ),
    })
  }, [id, testId, readOnly, expanded, compartments])

  const diagnostics = useMemo<CqlDiagnostic[]>(
    () => [
      ...marks.map((m) => ({ message: m.message, severity: m.severity, at: m.at })),
      ...(issues ?? []).map((i) => ({
        message: i.message,
        severity: i.severity,
        at: i.location?.range,
        rule: i.rule,
      })),
    ],
    [marks, issues],
  )
  // Compared by content: a new array of the same problems changes nothing.
  const diagnosticsKey = JSON.stringify(diagnostics)
  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: setRanges.of({ diagnostics, highlight, testId }),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagnosticsKey, highlight?.[0], highlight?.[1], testId])

  // The suggestions open under the cursor.
  useLayoutEffect(() => {
    const view = viewRef.current
    const box = boxRef.current
    let next: { top: number; left: number } | null = null
    if (view && box && key !== null && key !== dismissed && cursor !== null) {
      try {
        const at = view.coordsAtPos(Math.min(cursor, view.state.doc.length))
        const rect = box.getBoundingClientRect()
        if (at) next = { top: at.bottom - rect.top + 2, left: at.left - rect.left }
      } catch {
        // No layout (a test without one): the list stays under the field.
      }
    }
    setCaret((prev) => (prev?.top === next?.top && prev?.left === next?.left ? prev : next))
  }, [key, dismissed, cursor, value])

  return (
    <div
      className={fill ? 'tricc-cql-src tricc-cql-src--fill' : 'tricc-cql-src'}
      style={fill ? FILL : undefined}
      data-readonly={readOnly || undefined}
      data-own-undo
    >
      <div ref={boxRef} className="tricc-cql-src__box" style={fill ? FILL : undefined}>
        <div ref={hostRef} className="tricc-cql-src__host" style={fill ? FILL : undefined} />
        {shown && (
          <ul
            className="tricc-cql-src__complete"
            role="listbox"
            aria-label={shown.kind === 'table' ? 'Tables' : 'Suggestions'}
            data-testid={shown.kind === 'table' ? `${testId}-tables` : `${testId}-complete`}
            style={
              caret
                ? {
                    top: caret.top,
                    left: Math.max(
                      0,
                      Math.min(caret.left - 8, (boxRef.current?.offsetWidth ?? 0) - 256),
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
        <p
          className="tricc-cql__signature"
          data-testid={`${testId}-fn-signature`}
          title={functionHelpByOutput(call.name)}
        >
          <code>
            {call.name}(
            {call.params.map((p, i) => (
              <span key={p}>
                {i > 0 && ', '}
                {i === call.arg ? <strong>{p}</strong> : p}
              </span>
            ))}
            )
          </code>{' '}
          — {call.help}
        </p>
      )}
    </div>
  )
})

/** In the large window the field, its frame and the editor's host take the whole height. */
const FILL: CSSProperties = {
  flex: '1 1 auto',
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
}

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

/**
 * What `HasCapability('…` and `OutputOption('…` offer: the features and contexts of the outputs'
 * capability statements, and the settings of their options (feature/20261224-segments-and-dispatch.md §3).
 */
function staticFunctionArgs(project: Project): { capabilities: string[]; options: string[] } {
  const outputs = outputContexts(project)
  const capabilities = new Set<string>()
  const options = new Set<string>()
  for (const o of outputs) {
    for (const c of o.capabilities) capabilities.add(c)
    for (const name of Object.keys(o.options)) options.add(name)
  }
  for (const s of [...bundledStatements(), ...projectStatements(project).loaded.values()]) {
    const props = (s as { options?: { schema?: { properties?: Record<string, unknown> } } }).options
      ?.schema?.properties
    for (const name of Object.keys(props ?? {})) options.add(name)
  }
  return { capabilities: [...capabilities].sort(), options: [...options].sort() }
}
