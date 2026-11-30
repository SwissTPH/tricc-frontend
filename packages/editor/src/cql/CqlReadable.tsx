import { useLayoutEffect, useRef, useState } from 'react'
import type { ExpressionName } from './names.js'
import type { ReadableCql, ReadableSegment } from './readable.js'
import { readableLineCount } from './readable.js'
import { FUNCTION_LABELS } from './function-labels.js'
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
