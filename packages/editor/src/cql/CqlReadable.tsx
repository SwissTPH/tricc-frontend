import { useLayoutEffect, useRef, useState } from 'react'
import type { ExpressionName } from './names.js'
import type { ReadableCql, ReadableSegment } from './readable.js'
import { readableLineCount } from './readable.js'
import { FUNCTION_LABELS } from './function-labels.js'
import {
  callableOf,
  useOpenFunction,
  useOpenTable,
  type CallableFunction,
} from './project-functions.js'
import {
  bindFunctionCall,
  bindTableCall,
  planRows,
  type CallProblem,
  type DecisionTable,
  type PlanRow,
  type PlanStep,
} from '@tricc/core'
import { Button } from '../components/ui/button.js'

/** Up to this many lines are shown in full; more shows `CLAMP_SHOWN` and Show all (§1.3). */
export const CLAMP_FULL = 5
export const CLAMP_SHOWN = 3

/**
 * The readable version of an expression (feature/20261128-cql-editor-and-readable-view.md §1.1).
 * Chips for names, settings and tables; `clamp` folds a long one to three lines.
 */
export function CqlReadable({
  readable,
  testId,
  names,
  functions,
  tables,
  onReveal,
  clamp,
  onShowAll,
  onActivate,
  highlight,
  onHover,
}: {
  readable: ReadableCql
  testId: string
  names: Map<string, ExpressionName>
  /** The project's functions: a call opens where each parameter's value comes from. */
  functions?: readonly CallableFunction[]
  /** The project's decision tables: a table call opens where each input's value comes from. */
  tables?: Record<string, DecisionTable>
  onReveal?: (activityId: string, nodeId: string) => void
  clamp?: boolean
  onShowAll?: () => void
  /** A click on the text (not on a chip): start editing. */
  onActivate?: () => void
  /** Source range to mark, from the CQL side. */
  highlight?: [number, number] | null
  onHover?: (range: [number, number] | null) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const [lines, setLines] = useState(() => readableLineCount(readable))

  useLayoutEffect(() => {
    const el = ref.current
    if (!clamp || !el) return
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight)
      // No layout (jsdom): count the logical lines.
      setLines(
        el.scrollHeight > 0 && lineHeight > 0
          ? Math.round(el.scrollHeight / lineHeight)
          : readableLineCount(readable),
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [clamp, readable])

  if (readable.lines.length === 0) return null
  const folded = !!clamp && lines > CLAMP_FULL

  let index = -1
  return (
    <>
      <div
        ref={ref}
        className={folded ? 'tricc-cql__read tricc-cql__read--folded' : 'tricc-cql__read'}
        data-testid={`${testId}-display`}
        data-lines={lines}
        onClick={(e) => {
          if (onActivate && (e.target as HTMLElement).closest('button') === null) onActivate()
        }}
        onMouseLeave={() => onHover?.(null)}
      >
        {readable.lines.map((line, l) => (
          <div
            key={l}
            className="tricc-cql__line"
            style={line.indent ? { paddingLeft: `${line.indent * 1.25}em` } : undefined}
          >
            {line.segments.map((seg) => {
              index += 1
              const i = index
              const linked =
                !!highlight && seg.source[0] < highlight[1] && highlight[0] < seg.source[1]
              return (
                <Segment
                  key={i}
                  seg={seg}
                  index={i}
                  testId={testId}
                  linked={linked}
                  info={seg.kind === 'name' ? names.get(seg.code!) : undefined}
                  fn={seg.kind === 'call' ? callableOf(functions, seg.code!) : undefined}
                  table={seg.kind === 'table' && seg.code ? tables?.[seg.code] : undefined}
                  names={names}
                  open={openIndex === i}
                  onToggle={() => setOpenIndex((current) => (current === i ? null : i))}
                  onReveal={onReveal}
                  onHover={onHover}
                />
              )
            })}
          </div>
        ))}
      </div>
      {folded && onShowAll && (
        <Button
          variant="link"
          size="sm"
          type="button"
          className="tricc-cql__show-all"
          data-testid={`${testId}-show-all`}
          onClick={onShowAll}
        >
          Show all ({lines} lines)
        </Button>
      )}
    </>
  )
}

function Segment({
  seg,
  index,
  testId,
  linked,
  info,
  fn,
  table,
  names,
  open,
  onToggle,
  onReveal,
  onHover,
}: {
  seg: ReadableSegment
  index: number
  testId: string
  linked: boolean
  info: ExpressionName | undefined
  fn?: CallableFunction
  table?: DecisionTable
  names: Map<string, ExpressionName>
  open: boolean
  onToggle: () => void
  onReveal?: (activityId: string, nodeId: string) => void
  onHover?: (range: [number, number] | null) => void
}) {
  const hover = onHover ? { onMouseEnter: () => onHover(seg.source) } : {}
  const mark = linked ? ' is-linked' : ''
  switch (seg.kind) {
    case 'name':
      return (
        <NameChip
          testId={testId}
          index={index}
          code={seg.code!}
          shown={seg.text}
          info={info}
          open={open}
          onToggle={onToggle}
          onReveal={onReveal}
          className={mark}
          hover={hover}
        />
      )
    case 'call':
      return (
        <CallChip
          testId={testId}
          index={index}
          seg={seg}
          fn={fn}
          names={names}
          open={open}
          onToggle={onToggle}
          className={mark}
          hover={hover}
        />
      )
    case 'param':
      return (
        <span
          className={`tricc-cql__name ${seg.unknown ? 'tricc-cql__name--unknown' : 'tricc-cql__param'}${mark}`}
          data-testid={`${testId}-param-${index}`}
          data-param={seg.code}
          title={
            seg.unknown
              ? `{{${seg.code}}} — this page has no such setting`
              : `Setting ${seg.text} — {{${seg.code}}}, set where the page is used`
          }
          {...hover}
        >
          {seg.text}
        </span>
      )
    case 'table':
      if (table && seg.call && !seg.unknown)
        return (
          <TableCallChip
            testId={testId}
            index={index}
            seg={seg}
            table={table}
            names={names}
            open={open}
            onToggle={onToggle}
            className={mark}
            hover={hover}
          />
        )
      return (
        <span
          className={`tricc-cql__name tricc-cql__table${seg.unknown ? ' tricc-cql__name--unknown' : ''}${mark}`}
          data-testid={`${testId}-table-ref-${index}`}
          data-table={seg.code}
          title={
            seg.unknown ? `${seg.code} — no such decision table` : `Decision table ${seg.code}`
          }
          {...hover}
        >
          {seg.text}
        </span>
      )
    case 'function':
      return (
        <span
          className={`tricc-cql__function${mark}`}
          title={
            FUNCTION_LABELS[seg.code!]
              ? `${seg.code} — ${FUNCTION_LABELS[seg.code!]!.help}`
              : seg.code
          }
          {...hover}
        >
          {seg.text}
        </span>
      )
    case 'text':
      return (
        <span className={mark.trim() || undefined} {...hover}>
          {seg.text}
        </span>
      )
    default:
      return (
        <span className={`tricc-cql__${seg.kind}${mark}`} {...hover}>
          {seg.text}
        </span>
      )
  }
}

export function NameChip({
  testId,
  index,
  code,
  shown,
  info,
  open,
  onToggle,
  onReveal,
  className = '',
  hover,
}: {
  testId: string
  index: number
  code: string
  shown: string
  info: ExpressionName | undefined
  open: boolean
  onToggle: () => void
  onReveal?: (activityId: string, nodeId: string) => void
  className?: string
  hover?: { onMouseEnter?: () => void }
}) {
  const named = !!info && info.label !== code
  const tip = nameTip(code, info)
  const canShow = !!(info?.activityId && info.nodeId && onReveal)

  return (
    <span
      className={`${named ? 'tricc-cql__name' : 'tricc-cql__name tricc-cql__name--unknown'}${className}`}
      {...hover}
    >
      <span data-testid={`${testId}-term-${index}`} data-code={code} title={tip}>
        {shown}
      </span>
      <button
        type="button"
        className="tricc-cql__about"
        aria-expanded={open}
        aria-label={`About ${shown}`}
        title={tip}
        data-testid={`${testId}-about-${index}`}
        onClick={onToggle}
      >
        i
      </button>
      {open && (
        <span className="tricc-cql__card" role="note" data-testid={`${testId}-card-${index}`}>
          <strong>{info?.label ?? code}</strong>
          <span>{code}</span>
          {info?.definition && <span>{info.definition}</span>}
          {info?.system && <span>{info.system}</span>}
          {info?.source === 'retrieval' && <span>Read before the consultation</span>}
          {info?.activityTitle && <span>Question in {info.activityTitle}</span>}
          {!info && <span>This name has no concept label in the project.</span>}
          {canShow && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid={`${testId}-show-${index}`}
              onClick={() => onReveal!(info!.activityId!, info!.nodeId!)}
            >
              Show question
            </Button>
          )}
        </span>
      )}
    </span>
  )
}

function nameTip(code: string, info: ExpressionName | undefined): string {
  if (info && info.label !== code) return `${info.label} — ${code}`
  if (info?.activityTitle) return `${code} — question in ${info.activityTitle}`
  return `${code} — no concept label in this project`
}

/**
 * A project function call in the readable view (feature/20261201-calculate-functions.md §3):
 * its label; the card lists each parameter and where its value comes from (given in the call,
 * no value, or left out: fallback concept, earlier call, retrieval, nothing), and opens the
 * function. "Earlier call" is possible, not resolved: only the build knows the walk order.
 */
function CallChip({
  testId,
  index,
  seg,
  fn,
  names,
  open,
  onToggle,
  className,
  hover,
}: {
  testId: string
  index: number
  seg: ReadableSegment
  fn: CallableFunction | undefined
  names: Map<string, ExpressionName>
  open: boolean
  onToggle: () => void
  className: string
  hover: { onMouseEnter?: () => void }
}) {
  const openFunction = useOpenFunction()
  const binding = fn ? bindFunctionCall({ name: seg.code!, args: seg.args ?? [] }, fn) : undefined
  const rows: PlanRow[] = fn && binding ? planRows(binding, fn.params) : []
  return (
    <span className={`tricc-cql__name tricc-cql__call${className}`} {...hover}>
      <span data-testid={`${testId}-call-${index}`} data-function={seg.code} title={fn?.help}>
        {seg.text}
      </span>
      <button
        type="button"
        className="tricc-cql__about"
        aria-expanded={open}
        aria-label={`About the call to ${seg.code}`}
        data-testid={`${testId}-call-about-${index}`}
        onClick={onToggle}
      >
        i
      </button>
      {open && (
        <span className="tricc-cql__card" role="note" data-testid={`${testId}-call-card-${index}`}>
          <strong>{fn?.label ?? seg.code}</strong>
          <span>
            {seg.code}({fn?.params.map((p) => p.name).join(', ')})
            {fn?.fn.returns ? ` → ${fn.fn.returns}` : ''}
          </span>
          <BindingRows
            rowTestId={`${testId}-call-row`}
            rows={rows}
            problems={binding?.problems}
            names={names}
          />
          {openFunction && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid={`${testId}-open-function-${index}`}
              onClick={() => openFunction(seg.code!)}
            >
              Open function
            </Button>
          )}
        </span>
      )}
    </span>
  )
}

/**
 * A decision-table call in the readable view (feature/20261201-calculate-functions.md §3): the
 * table's title; the card lists each input and where its value comes from (given, no value, or
 * left out: the column's concept, earlier call, retrieval, nothing), and opens the table.
 * An unknown table has no card: its error is shown under the field.
 */
function TableCallChip({
  testId,
  index,
  seg,
  table,
  names,
  open,
  onToggle,
  className,
  hover,
}: {
  testId: string
  index: number
  seg: ReadableSegment
  table: DecisionTable
  names: Map<string, ExpressionName>
  open: boolean
  onToggle: () => void
  className: string
  hover: { onMouseEnter?: () => void }
}) {
  const openTable = useOpenTable()
  const binding = bindTableCall(seg.call!, table)
  const params = table.inputs.map((c) => ({
    name: c.name,
    type: c.type,
    ...(c.concept ? { fallback: c.concept } : {}),
    ...(c.retrievals ? { retrievals: c.retrievals } : {}),
  }))
  const rows = planRows(binding, params)
  return (
    <span className={`tricc-cql__name tricc-cql__table${className}`} {...hover}>
      <span
        data-testid={`${testId}-table-ref-${index}`}
        data-table={seg.code}
        title={`Decision table ${seg.code}`}
      >
        {seg.text}
      </span>
      <button
        type="button"
        className="tricc-cql__about"
        aria-expanded={open}
        aria-label={`About the call to the table ${table.id}`}
        data-testid={`${testId}-table-about-${index}`}
        onClick={onToggle}
      >
        i
      </button>
      {open && (
        <span className="tricc-cql__card" role="note" data-testid={`${testId}-table-card-${index}`}>
          <strong>{table.title || table.id}</strong>
          <span>
            {seg.call!.alias
              ? `${seg.call!.name}(${seg.call!.alias.args.join(', ')})`
              : `${seg.call!.name}('${table.id}'${table.inputs.map((c) => `, ${c.name}`).join('')})`}
          </span>
          <BindingRows
            rowTestId={`${testId}-table-row`}
            rows={rows}
            problems={binding.problems}
            names={names}
          />
          {openTable && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid={`${testId}-open-table-${index}`}
              onClick={() => openTable(table.id)}
            >
              Open table
            </Button>
          )}
        </span>
      )}
    </span>
  )
}

/** Per parameter or input: given, no value (`null`), or left out and where it comes from. */
function BindingRows({
  rowTestId,
  rows,
  problems,
  names,
}: {
  rowTestId: string
  rows: PlanRow[]
  problems: CallProblem[] | undefined
  names: Map<string, ExpressionName>
}) {
  const nameOf = (code: string) => names.get(code)?.label ?? code
  return (
    <>
      {rows.map((row) => (
        <span
          key={row.param.name}
          className="tricc-cql__binding"
          data-testid={`${rowTestId}-${row.param.name}`}
          data-given={row.given}
        >
          <code>{row.param.name}</code>:{' '}
          {row.given === 'passed'
            ? `given — ${row.text}`
            : row.given === 'null'
              ? 'no value (null)'
              : `left out — ${row.steps.map((s) => stepText(s, nameOf)).join(', else ')}`}
        </span>
      ))}
      {problems?.map((p) => (
        <span key={p.code + p.message} className="tricc-cql__binding" data-rule={p.code}>
          {p.message}
        </span>
      ))}
    </>
  )
}

function stepText(step: PlanStep, nameOf: (code: string) => string): string {
  switch (step.kind) {
    case 'fallback':
      return `the latest ${nameOf(step.concept)} (${step.concept})`
    case 'earlierCall':
      return 'what an earlier call passed'
    case 'retrieval':
      return `the record (${step.code})`
    default:
      return 'no value'
  }
}
