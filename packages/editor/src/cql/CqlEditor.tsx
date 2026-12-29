import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { DecisionTable, Project } from '@tricc/core'
import { CqlReadable } from './CqlReadable.js'
import { CqlSource, type CqlIssue, type CqlSourceHandle } from './CqlSource.js'
import { InsertMenu } from './InsertMenu.js'
import type { CqlMark } from './lint.js'
import type { ExpressionName } from './names.js'
import type { CallableFunction } from './project-functions.js'
import type { ReadableCql } from './readable.js'
import { Button } from '../components/ui/button.js'
import { Icon } from '../theme/Icon.js'
import { useEditorPreferences } from '../runtime/context.js'
import { usePeers, usePresenceWriter } from '../presence/PresenceProvider.js'
import type { RemoteCaret } from './codemirror.js'

/**
 * Editor width from which both sides are shown (feature/20261128-cql-editor-and-readable-view.md
 * §1.4): two panes of at least 360 px, a little over the right panel's 340 px minimum.
 */
export const CQL_DUAL_MIN = 720

export type CqlPane = 'source' | 'readable'

/** Both sides at `CQL_DUAL_MIN` and wider; one side below. */
export const paneLayout = (width: number): 'dual' | 'single' =>
  width >= CQL_DUAL_MIN ? 'dual' : 'single'

export interface CqlEditorContext {
  project: Project
  names: Map<string, ExpressionName>
  params: { name: string; label: string }[]
  retrievals: { code: string; label: string }[]
  tables: DecisionTable[]
  inBlock?: boolean
  /** The page the expression is on: its names come first in the search. */
  activityId?: string
  onReveal?: (activityId: string, nodeId: string) => void
  /** In a function body: its parameters, offered in completion and Insert. */
  bodyParams?: { name: string; type: string }[]
  /** Project functions not offered: in a function body, itself and those that call it. */
  excludeFunctions?: string[]
  /** The project functions offered and shown (without the excluded ones). */
  functions?: CallableFunction[]
}

/**
 * The CQL on the left and its readable version on the right. Either side folds (never both);
 * below `CQL_DUAL_MIN` one side shows with a switch. Read mode starts with the CQL folded.
 */
export function CqlEditor({
  id,
  testId,
  value,
  readOnly,
  rows,
  mode,
  readable,
  marks,
  issues,
  ctx,
  fill,
  actions,
  onChange,
  onCancel,
  presenceField,
}: {
  id: string
  testId: string
  value: string
  readOnly: boolean
  rows: number
  mode: 'edit' | 'read'
  readable: ReadableCql
  marks: CqlMark[]
  /** Validation problems shown in the CQL side beside the syntax ones. */
  issues?: CqlIssue[]
  ctx: CqlEditorContext
  /** Fill the height of the container (the large window). */
  fill?: boolean
  /** Buttons at the end of the toolbar (Open large, Done). */
  actions?: ReactNode
  onChange: (value: string) => void
  /** Cancel: the text goes back to what it was when the editor opened, then this runs. */
  onCancel?: () => void
  /**
   * Live presence: a key naming this expression the same way for everyone
   * (`<activityId>/<nodeId>/<property>`). Others with it open see this person's cursor here.
   */
  presenceField?: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const sourceRef = useRef<CqlSourceHandle>(null)
  const { cqlView } = useEditorPreferences()
  const [width, setWidth] = useState(0)
  // Read mode keeps the code folded; otherwise the viewer's preference decides how it opens.
  const readableFirst = mode === 'read' || cqlView === 'readable'
  const [folded, setFolded] = useState<CqlPane | null>(readableFirst ? 'source' : null)
  const [pane, setPane] = useState<CqlPane>(readableFirst ? 'readable' : 'source')
  const [fromSource, setFromSource] = useState<[number, number] | null>(null)
  const [fromReadable, setFromReadable] = useState<[number, number] | null>(null)
  const history = useCqlHistory(value, onChange, (at) => sourceRef.current?.select(at))
  const remote = useRemoteCarets(presenceField)
  const writePresence = usePresenceWriter()
  // The cursor is put at the end of the text when the editor opens.
  const [openedAt] = useState(value.length)
  // Open: the others see the cursor (at the end until it moves); closed: it goes away.
  useEffect(() => {
    if (!presenceField) return
    writePresence({ text: { field: presenceField, anchor: openedAt, head: openedAt } })
    return () => writePresence({ text: undefined })
  }, [presenceField, writePresence, openedAt])
  const onSelection = useMemo(
    () =>
      presenceField
        ? (anchor: number, head: number) =>
            writePresence({ text: { field: presenceField, anchor, head } })
        : undefined,
    [presenceField, writePresence],
  )

  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const measure = () => setWidth(el.offsetWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const layout = paneLayout(width)
  const shows = (p: CqlPane) => (layout === 'single' ? pane === p : folded !== p)
  const fold = (p: CqlPane) => setFolded((current) => (current === p ? null : p))
  // Folding the last open side opens the other one.
  const toggle = (p: CqlPane) => (folded && folded !== p ? setFolded(p) : fold(p))

  const source = (
    <CqlSource
      ref={sourceRef}
      id={id}
      testId={testId}
      value={value}
      readOnly={readOnly}
      rows={rows}
      singleLine={rows <= 2 && !fill}
      project={ctx.project}
      complete={{
        names: ctx.names,
        params: ctx.params,
        inBlock: ctx.inBlock,
        activityId: ctx.activityId,
        bodyParams: ctx.bodyParams,
        functions: ctx.functions,
      }}
      marks={marks}
      issues={issues}
      highlight={fromReadable}
      onPoint={setFromSource}
      onChange={history.change}
      onUndo={history.undo}
      onRedo={history.redo}
      fill={fill}
      remote={remote}
      onSelection={onSelection}
    />
  )
  const read = (
    <CqlReadable
      readable={readable}
      testId={testId}
      names={ctx.names}
      functions={ctx.functions}
      tables={ctx.project.decisionTables}
      onReveal={ctx.onReveal}
      highlight={fromSource}
      onHover={setFromReadable}
    />
  )

  const header = (p: CqlPane, title: string) =>
    layout === 'dual' && (
      <div className="tricc-cql-pane__head">
        <span>{title}</span>
        <button
          type="button"
          className="tricc-cql-pane__fold"
          aria-label={`Fold ${title}`}
          title={`Fold ${title}`}
          data-testid={`${testId}-fold-${p}`}
          onClick={() => toggle(p)}
        >
          {p === 'source' ? '‹' : '›'}
        </button>
      </div>
    )
  const rail = (p: CqlPane, title: string) => (
    <button
      type="button"
      className="tricc-cql-pane__rail"
      aria-label={`Show ${title}`}
      title={`Show ${title}`}
      data-testid={`${testId}-unfold-${p}`}
      onClick={() => setFolded(null)}
    >
      <span>{title}</span>
    </button>
  )

  return (
    <div
      ref={boxRef}
      className={fill ? 'tricc-cql-editor tricc-cql-editor--fill' : 'tricc-cql-editor'}
      data-testid={`${testId}-editor`}
      data-layout={layout}
      data-folded={layout === 'dual' ? (folded ?? undefined) : undefined}
    >
      <div className="tricc-cql-editor__bar">
        {!readOnly && shows('source') && (
          <InsertMenu
            testId={testId}
            tables={ctx.tables}
            names={ctx.names}
            params={ctx.params}
            retrievals={ctx.retrievals}
            bodyParams={ctx.bodyParams}
            functions={ctx.functions}
            inBlock={ctx.inBlock}
            onInsert={(text, select) => sourceRef.current?.insert(text, select)}
          />
        )}
        {layout === 'single' && (
          <div
            className="tricc-cql-editor__switch"
            role="group"
            aria-label="Side"
            data-testid={`${testId}-pane-switch`}
          >
            {(['source', 'readable'] as const).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={pane === p}
                data-testid={`${testId}-pane-${p}`}
                onClick={() => setPane(p)}
              >
                {p === 'source' ? 'CQL' : 'Readable'}
              </button>
            ))}
          </div>
        )}
        <span className="tricc-cql-editor__spacer" />
        {!readOnly && (
          <>
            <button
              type="button"
              className="tricc-cql-editor__icon"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!history.canUndo}
              data-testid={`${testId}-undo`}
              onClick={history.undo}
            >
              ↶
            </button>
            <button
              type="button"
              className="tricc-cql-editor__icon"
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              disabled={!history.canRedo}
              data-testid={`${testId}-redo`}
              onClick={history.redo}
            >
              ↷
            </button>
          </>
        )}
        {!readOnly && onCancel && (
          <EditorButton
            testId={`${testId}-cancel`}
            label="Cancel"
            icon="close"
            onClick={() => {
              history.revert()
              onCancel()
            }}
          />
        )}
        {actions}
      </div>
      <div className="tricc-cql-editor__panes">
        {layout === 'dual' && folded === 'source' && rail('source', 'CQL')}
        {shows('source') && (
          <section className="tricc-cql-pane tricc-cql-pane--source" aria-label="CQL">
            {header('source', 'CQL')}
            {source}
          </section>
        )}
        {shows('readable') && (
          <section className="tricc-cql-pane tricc-cql-pane--readable" aria-label="Readable">
            {header('readable', 'Readable')}
            {readable.lines.length > 0 ? (
              read
            ) : (
              <p className="tricc-cql-pane__empty">Nothing written yet.</p>
            )}
          </section>
        )}
        {layout === 'dual' && folded === 'readable' && rail('readable', 'Readable')}
      </div>
    </div>
  )
}

const NO_CARETS: RemoteCaret[] = []

/** The carets of the other people who have this expression open. */
function useRemoteCarets(field: string | undefined): RemoteCaret[] {
  const peers = usePeers()
  return useMemo(() => {
    if (!field) return NO_CARETS
    const carets = peers.flatMap((p, index) => {
      const text = p.presence?.text
      if (text?.field !== field) return []
      return [
        {
          key: `${p.id}-${index}`,
          name: p.displayName,
          colour: p.colour,
          anchor: text.anchor,
          head: text.head,
        },
      ]
    })
    return carets.length ? carets : NO_CARETS
  }, [peers, field])
}

/** Shown for the read view's Edit action and the toolbar. */
export function EditorButton({
  testId,
  label,
  icon,
  onClick,
}: {
  testId: string
  label: string
  /** A Material Symbols name: the button shows it, `label` is its accessible name and tooltip. */
  icon?: string
  onClick: () => void
}) {
  if (icon) {
    return (
      <Button
        variant="outline"
        size="icon-sm"
        type="button"
        data-testid={testId}
        aria-label={label}
        title={label}
        onClick={onClick}
      >
        <Icon name={icon} size={18} />
      </Button>
    )
  }
  return (
    <Button variant="outline" size="sm" type="button" data-testid={testId} onClick={onClick}>
      {label}
    </Button>
  )
}

/** Typing within this many milliseconds of the last change is one undo step. */
const GROUP_MS = 800

/**
 * The editor's own history: the text as it was before each change, from the moment the editor
 * opened. One undo step per burst of typing; an insertion or a completion is a step of its own.
 */
export function useCqlHistory(
  value: string,
  onChange: (value: string) => void,
  place: (at: number) => void,
) {
  const initial = useRef(value)
  const past = useRef<string[]>([])
  const future = useRef<string[]>([])
  const last = useRef(0)
  const [, rerender] = useState(0)

  const go = (from: string[], to: string[]) => {
    const previous = from.pop()
    if (previous === undefined) return
    to.push(value)
    last.current = 0
    onChange(previous)
    place(changedEnd(value, previous))
    rerender((n) => n + 1)
  }

  return {
    change: (next: string) => {
      const now = Date.now()
      const typed = Math.abs(next.length - value.length) <= 1
      if (!(typed && now - last.current < GROUP_MS && past.current.length > 0)) {
        past.current.push(value)
      }
      last.current = typed ? now : 0
      future.current = []
      onChange(next)
      rerender((n) => n + 1)
    },
    undo: () => go(past.current, future.current),
    redo: () => go(future.current, past.current),
    revert: () => {
      if (value !== initial.current) onChange(initial.current)
    },
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  }
}

/** Where the text differs at the end, in `next`: the cursor after an undo or redo. */
export function changedEnd(before: string, next: string): number {
  let p = 0
  while (p < before.length && p < next.length && before[p] === next[p]) p++
  let q = 0
  while (
    q < before.length - p &&
    q < next.length - p &&
    before[before.length - 1 - q] === next[next.length - 1 - q]
  )
    q++
  return next.length - q
}
