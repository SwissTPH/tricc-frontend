import { useSyncExternalStore } from 'react'
import {
  Annotation,
  RangeSet,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  gutter,
  hoverTooltip,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { presentCql } from './present.js'

/**
 * CodeMirror pieces of the CQL side (CqlSource.tsx): token colours from the same tokenizer as
 * the readable view; problems shown as in an IDE (underline, message at the end of the line,
 * hover text, gutter mark); the linked range; a theme drawn from the `--tricc-*` tokens.
 */

/** A change that comes from the `value` prop (or undo), not from the author: not echoed back. */
export const external = Annotation.define<boolean>()

/** A problem in the text: where it is (`at`, offsets), or the whole expression when unknown. */
export interface CqlDiagnostic {
  message: string
  severity: string
  at?: [number, number]
  /** The validation rule, for an issue from `@tricc/core`. */
  rule?: string
}

export interface CqlRanges {
  diagnostics?: CqlDiagnostic[]
  highlight?: [number, number] | null
  /** Prefix of the test ids of the messages shown in the editor. */
  testId?: string
}

/** The problems and the range linked from the readable side, set from props. */
export const setRanges = StateEffect.define<CqlRanges>()

const severityOf = (d: CqlDiagnostic) => (d.severity === 'error' ? 'error' : 'warning')

/**
 * The messages of one line, after its last character, as an IDE shows them: the first, then how
 * many more; all of them in the hover text. The widget takes no width, so the message never
 * moves to a row of its own: it overlays the rest of the row and is cut with … to fit
 * (`problemFit`).
 */
class ProblemWidget extends WidgetType {
  constructor(
    readonly problems: CqlDiagnostic[],
    readonly testId: string | undefined,
  ) {
    super()
  }
  override eq(other: ProblemWidget) {
    return (
      other.testId === this.testId &&
      other.problems.length === this.problems.length &&
      other.problems.every((p, i) => p.message === this.problems[i]!.message)
    )
  }
  override toDOM() {
    const first = this.problems[0]!
    const el = document.createElement('span')
    el.className = 'cm-tricc-problem'
    el.dataset.severity = severityOf(first)
    if (first.rule) el.dataset.rule = this.problems.map((p) => p.rule ?? '').join(' ')
    if (this.testId) el.dataset.testid = `${this.testId}-problem`
    el.title = this.problems.map((p) => p.message).join('\n')
    el.setAttribute('role', 'status')
    const text = document.createElement('span')
    text.className = 'cm-tricc-problem-text'
    text.textContent = first.message
    if (this.problems.length > 1) {
      const more = document.createElement('span')
      more.className = 'cm-tricc-problem-more'
      more.textContent = ` (+${this.problems.length - 1} more)`
      text.append(more)
    }
    el.append(text)
    return el
  }
  override ignoreEvent() {
    return false
  }
}

/** Fit each message into what is left of its row: cut with …, hidden when too little is left. */
export const problemFit = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      this.fit(view)
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.geometryChanged ||
        u.viewportChanged ||
        u.startState.field(cqlDecorations) !== u.state.field(cqlDecorations)
      )
        this.fit(u.view)
    }
    fit(view: EditorView) {
      view.requestMeasure({
        key: this,
        read: (v) => {
          const content = v.contentDOM.getBoundingClientRect()
          const right = content.right - 8
          return [...v.contentDOM.querySelectorAll<HTMLElement>('.cm-tricc-problem-text')].map(
            (el) => [el, right - el.getBoundingClientRect().left] as const,
          )
        },
        write: (items) => {
          for (const [el, room] of items) {
            el.style.maxWidth = `${Math.max(0, room)}px`
            el.style.visibility = room < 48 ? 'hidden' : ''
          }
        },
      })
    }
  },
)

/** Where a problem sits in the current text: its range, or the end of the text. */
function placed(d: CqlDiagnostic, length: number): { from: number; to: number } {
  if (!d.at) return { from: length, to: length }
  const from = Math.max(0, Math.min(length, d.at[0]))
  return { from, to: Math.max(from, Math.min(length, d.at[1])) }
}

function decorate(state: EditorState, ranges: CqlRanges): DecorationSet {
  const text = state.doc.toString()
  const out: Range<Decoration>[] = []
  let offset = 0
  for (const t of presentCql(text).tokens) {
    const end = offset + t.text.length
    if (t.kind !== 'text' && end > offset) {
      out.push(Decoration.mark({ class: `tricc-cql-src__tok--${t.kind}` }).range(offset, end))
    }
    offset = end
  }
  const byLine = new Map<number, CqlDiagnostic[]>()
  for (const d of ranges.diagnostics ?? []) {
    const { from, to } = placed(d, text.length)
    if (to > from) {
      out.push(Decoration.mark({ class: `tricc-cql-src__tok--${severityOf(d)}` }).range(from, to))
    }
    const line = state.doc.lineAt(from).number
    byLine.set(line, [...(byLine.get(line) ?? []), d])
  }
  for (const [n, problems] of byLine) {
    const line = state.doc.line(n)
    const severity = problems.some((p) => p.severity === 'error') ? 'error' : 'warning'
    problems.sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'))
    out.push(Decoration.line({ class: `cm-tricc-line-${severity}` }).range(line.from))
    out.push(
      Decoration.widget({ widget: new ProblemWidget(problems, ranges.testId), side: 1 }).range(
        line.to,
      ),
    )
  }
  const { highlight } = ranges
  const clamp = (n: number) => Math.max(0, Math.min(text.length, n))
  if (highlight && clamp(highlight[1]) > clamp(highlight[0])) {
    out.push(
      Decoration.mark({ class: 'is-linked' }).range(clamp(highlight[0]), clamp(highlight[1])),
    )
  }
  return Decoration.set(out, true)
}

/** Problem ranges follow the edits typed before the next check arrives. */
function mapRanges(ranges: CqlRanges, changes: ChangeDesc): CqlRanges {
  if (!ranges.diagnostics?.length) return ranges
  return {
    ...ranges,
    diagnostics: ranges.diagnostics.map((d) =>
      d.at
        ? {
            ...d,
            at: [changes.mapPos(d.at[0], -1), changes.mapPos(d.at[1], 1)] as [number, number],
          }
        : d,
    ),
  }
}

/** Token colours, problems and the linked range, recomputed when the text or the marks change. */
export const cqlDecorations = StateField.define<{ ranges: CqlRanges; deco: DecorationSet }>({
  create: (state) => ({ ranges: {}, deco: decorate(state, {}) }),
  update(value, tr) {
    let ranges = tr.docChanged ? mapRanges(value.ranges, tr.changes) : value.ranges
    for (const e of tr.effects) if (e.is(setRanges)) ranges = e.value
    if (!tr.docChanged && ranges === value.ranges) return value
    return { ranges, deco: decorate(tr.state, ranges) }
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
})

/** The full messages of the problems under the pointer. */
export const problemTooltip = hoverTooltip((view, pos) => {
  const { ranges } = view.state.field(cqlDecorations)
  const length = view.state.doc.length
  const here = (ranges.diagnostics ?? []).filter((d) => {
    const { from, to } = placed(d, length)
    return d.at && from <= pos && pos <= to
  })
  if (here.length === 0) return null
  const from = Math.min(...here.map((d) => placed(d, length).from))
  const to = Math.max(...here.map((d) => placed(d, length).to))
  return {
    pos: from,
    end: to,
    above: true,
    create: () => {
      const dom = document.createElement('div')
      dom.className = 'cm-tricc-tooltip'
      for (const d of here) {
        const row = document.createElement('div')
        row.dataset.severity = severityOf(d)
        row.textContent = d.message
        dom.append(row)
      }
      return { dom }
    },
  }
})

class ProblemMarker extends GutterMarker {
  constructor(readonly severity: string) {
    super()
  }
  override eq(other: ProblemMarker) {
    return other.severity === this.severity
  }
  override toDOM() {
    const el = document.createElement('span')
    el.className = `cm-tricc-marker-${this.severity}`
    el.textContent = this.severity === 'error' ? '●' : '▲'
    return el
  }
}

/** A mark beside each line with a problem (the large window, beside the line numbers). */
export const problemGutter = gutter({
  class: 'cm-tricc-gutter',
  markers: (view) => {
    const { ranges } = view.state.field(cqlDecorations)
    const length = view.state.doc.length
    const lines = new Map<number, string>()
    for (const d of ranges.diagnostics ?? []) {
      const line = view.state.doc.lineAt(placed(d, length).from)
      const worst = lines.get(line.from) === 'error' ? 'error' : severityOf(d)
      lines.set(line.from, worst)
    }
    return RangeSet.of(
      [...lines]
        .sort((a, b) => a[0] - b[0])
        .map(([from, sev]) => new ProblemMarker(sev).range(from)),
    )
  },
})

/**
 * The editor's look, on the app's tokens: the same variables switch between the light and the
 * dark scheme, so one theme serves both.
 */
export const cqlTheme = EditorView.theme({
  '&': {
    color: 'var(--tricc-text)',
    backgroundColor: 'transparent',
    fontSize: '12px',
    borderRadius: '4px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    lineHeight: '1.5',
    // Lines wrap; a problem message overlays its row and never scrolls it sideways.
    overflowX: 'hidden',
  },
  '.cm-content': {
    padding: '6px 0',
    caretColor: 'var(--tricc-text)',
    // The width of the field, not of a long problem message (cut with … instead).
    minWidth: '0',
  },
  '.cm-line': { padding: '0 8px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--tricc-text)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    {
      backgroundColor: 'color-mix(in srgb, var(--tricc-primary) 30%, transparent)',
    },
  // The line with the cursor, and its number, while the editor has focus.
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--tricc-primary) 7%, transparent)',
  },
  '&.cm-focused .cm-activeLineGutter': {
    backgroundColor: 'color-mix(in srgb, var(--tricc-primary) 7%, transparent)',
    color: 'var(--tricc-text)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--tricc-subtle)',
    color: 'var(--tricc-text-muted)',
    borderRight: '1px solid var(--tricc-border)',
    borderRadius: '4px 0 0 4px',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 8px', minWidth: '2.5ch' },
  // The bracket at the cursor and its partner; a bracket without one in the error colour.
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--tricc-primary) 22%, transparent)',
    outline: '1px solid color-mix(in srgb, var(--tricc-primary) 60%, transparent)',
    borderRadius: '2px',
  },
  // Problems, as in an IDE: the line tinted, the message after the code on the same row.
  '.cm-tricc-line-error': {
    backgroundColor: 'color-mix(in srgb, var(--tricc-error) 7%, transparent)',
  },
  '.cm-tricc-line-warning': {
    backgroundColor: 'color-mix(in srgb, var(--tricc-warning) 7%, transparent)',
  },
  '.cm-tricc-problem': {
    position: 'relative',
    display: 'inline-block',
    width: '0',
    height: '1.5em',
    verticalAlign: 'top',
  },
  '.cm-tricc-problem-text': {
    position: 'absolute',
    top: '50%',
    left: '2ch',
    transform: 'translateY(-50%)',
    boxSizing: 'border-box',
    padding: '0 6px',
    borderRadius: '3px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    fontSize: '0.92em',
    lineHeight: '1.5',
    color: 'var(--tricc-error)',
    backgroundColor: 'color-mix(in srgb, var(--tricc-error) 10%, transparent)',
    cursor: 'default',
  },
  '.cm-tricc-problem[data-severity=warning] .cm-tricc-problem-text': {
    color: 'var(--tricc-warning)',
    backgroundColor: 'color-mix(in srgb, var(--tricc-warning) 12%, transparent)',
  },
  '.cm-tricc-problem-more': { color: 'var(--tricc-text-muted)' },
  '.cm-tooltip.cm-tooltip-hover': {
    border: 'none',
    background: 'transparent',
  },
  '.cm-tricc-tooltip': {
    maxWidth: '28rem',
    padding: '4px 8px',
    border: '1px solid var(--tricc-border-strong)',
    borderRadius: '6px',
    background: 'var(--tricc-surface)',
    color: 'var(--tricc-text)',
    boxShadow: 'var(--tricc-shadow-md)',
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    fontSize: '12px',
    lineHeight: '1.4',
  },
  '.cm-tricc-tooltip > div + div': { marginTop: '4px' },
  '.cm-tricc-gutter .cm-gutterElement': { padding: '0 0 0 4px', fontSize: '9px' },
  '.cm-tricc-marker-error': { color: 'var(--tricc-error)' },
  '.cm-tricc-marker-warning': { color: 'var(--tricc-warning)' },
  '.cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--tricc-error) 22%, transparent)',
    outline: '1px solid var(--tricc-error)',
    borderRadius: '2px',
  },
})

/**
 * How tall the editor is. In the panel: at least `rows` lines, growing with the text. In the
 * large window: the whole height, the text area included, so a click anywhere in it reaches the
 * editor (below the last line it puts the cursor at the end).
 */
export function cqlSize(rows: number, fill: boolean): Extension {
  return fill
    ? EditorView.theme({
        '&': { flex: '1 1 auto', height: '100%', minHeight: '0', fontSize: '13px' },
        '.cm-scroller': { overflowY: 'auto' },
        '.cm-scroller .cm-content': { minHeight: '100%' },
      })
    : EditorView.theme({
        '.cm-scroller .cm-content': { minHeight: `${rows * 1.5}em` },
      })
}

/** Whether the app shows its dark scheme: `data-theme` on <html>, followed as it changes. */
export function useDarkScheme(): boolean {
  return useSyncExternalStore(subscribeScheme, isDark, () => false)
}

const isDark = () => document.documentElement.dataset.theme === 'dark'

function subscribeScheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  })
  return () => observer.disconnect()
}

/**
 * Another person's cursor and selection in the same expression (feature/20261217-live-presence.md
 * §1). The text is a string bound to the document, not a shared Y.Text, so the positions come
 * from presence and are only clamped to this editor's text.
 */
export interface RemoteCaret {
  /** Key for the widget: the person's id and their place in the list. */
  key: string
  name: string
  /** A plain hex colour (`participantColour`). */
  colour: string
  anchor: number
  head: number
}

/** The carets to show, set from props. */
export const setRemoteCarets = StateEffect.define<RemoteCaret[]>()

class RemoteCaretWidget extends WidgetType {
  constructor(
    readonly caret: RemoteCaret,
    readonly testId: string,
  ) {
    super()
  }

  override eq(other: RemoteCaretWidget): boolean {
    return (
      other.caret.key === this.caret.key &&
      other.caret.name === this.caret.name &&
      other.caret.colour === this.caret.colour &&
      other.testId === this.testId
    )
  }

  toDOM(): HTMLElement {
    // Built from text nodes: a name from another client is never read as HTML.
    const caret = document.createElement('span')
    caret.className = 'tricc-remote-caret'
    caret.style.borderLeftColor = this.caret.colour
    caret.dataset.testid = this.testId
    caret.setAttribute('aria-hidden', 'true')
    const name = document.createElement('span')
    name.className = 'tricc-remote-caret__name'
    name.style.background = this.caret.colour
    name.textContent = this.caret.name
    caret.appendChild(name)
    return caret
  }

  override ignoreEvent(): boolean {
    return true
  }
}

const clamp = (n: number, length: number) => Math.min(Math.max(0, Math.floor(n)), length)

function remoteDecorations(state: EditorState, carets: RemoteCaret[]): DecorationSet {
  const length = state.doc.length
  const ranges: Range<Decoration>[] = []
  for (const caret of carets) {
    const anchor = clamp(caret.anchor, length)
    const head = clamp(caret.head, length)
    const from = Math.min(anchor, head)
    const to = Math.max(anchor, head)
    if (from < to) {
      ranges.push(
        Decoration.mark({
          class: 'tricc-remote-text-selection',
          attributes: {
            style: `background-color: color-mix(in srgb, ${caret.colour} 25%, transparent)`,
          },
        }).range(from, to),
      )
    }
    ranges.push(
      Decoration.widget({
        widget: new RemoteCaretWidget(caret, `remote-caret-${caret.key}`),
        side: 1,
      }).range(head),
    )
  }
  return Decoration.set(ranges, true)
}

/** The other people's carets and selections; they follow local edits until the next update. */
export const remoteCursors = StateField.define<{ carets: RemoteCaret[]; deco: DecorationSet }>({
  create: () => ({ carets: [], deco: Decoration.none }),
  update(value, tr) {
    let carets = value.carets
    if (tr.docChanged && carets.length) {
      carets = carets.map((c) => ({
        ...c,
        anchor: tr.changes.mapPos(clamp(c.anchor, tr.startState.doc.length)),
        head: tr.changes.mapPos(clamp(c.head, tr.startState.doc.length)),
      }))
    }
    for (const e of tr.effects) if (e.is(setRemoteCarets)) carets = e.value
    if (carets === value.carets) return value
    return { carets, deco: remoteDecorations(tr.state, carets) }
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
})
