import { useEffect, useRef, type ReactNode } from 'react'
import { type LibraryTab } from './library-types.js'

export function LibraryPanel({
  tab,
  panelLabel,
  listTestId,
  ids,
  selected,
  query,
  expanded,
  itemLabel,
  onOverflow,
  action,
  empty,
  filter,
  renderItem,
}: {
  tab: LibraryTab
  panelLabel: string
  listTestId: string
  ids: string[]
  selected: string | undefined
  query: string
  expanded: boolean
  itemLabel: (id: string) => string
  onOverflow: (overflows: boolean) => void
  /** A control at the end of the list row, after the chips. */
  action?: ReactNode
  empty?: ReactNode
  /** The search over this list, at the start of its row. */
  filter?: ReactNode
  renderItem: (id: string) => ReactNode
}) {
  const listRef = useRef<HTMLUListElement>(null)
  const needle = query.trim().toLowerCase()
  const shown = needle
    ? ids.filter(
        (id) => itemLabel(id).toLowerCase().includes(needle) || id.toLowerCase().includes(needle),
      )
    : ids
  const signature = `${shown.join('|')}|${expanded ? 'open' : 'closed'}`

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const update = () => onOverflow(listOverflows(el, expanded))
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [signature, expanded, onOverflow])

  // Collapsed, the row scrolls sideways: a vertical wheel moves it left and right.
  useEffect(() => {
    const el = listRef.current
    if (!el || expanded) return
    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      if (el.scrollWidth <= el.clientWidth) return
      event.preventDefault()
      el.scrollLeft += event.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [expanded])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    if (typeof el.scrollTo === 'function') el.scrollTo({ left: 0, top: 0 })
    else {
      el.scrollLeft = 0
      el.scrollTop = 0
    }
  }, [query])

  useEffect(() => {
    if (!selected || !shown.includes(selected)) return
    const button = listRef.current?.querySelector<HTMLElement>(
      `[data-testid="nav-activity-${cssEscape(selected)}"]`,
    )
    if (button && typeof button.scrollIntoView === 'function') {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    // `signature` stands for `shown` (a new array on every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, signature])

  return (
    <section
      role="tabpanel"
      id={`${tab}-panel`}
      aria-label={panelLabel}
      aria-labelledby={`tab-${tab === 'process' ? 'processes' : tab === 'block' ? 'blocks' : 'activities'}`}
    >
      <div className="tricc-nav__row">
        {filter}
        <ul ref={listRef} data-testid={listTestId}>
          {shown.map((id) => (
            <li key={id}>{renderItem(id)}</li>
          ))}
        </ul>
        {action}
      </div>
      {shown.length === 0 && needle !== '' && (
        <p className="tricc-nav__empty" data-testid={`${tab}-no-match`}>
          No {tab === 'process' ? 'segments' : tab === 'block' ? 'blocks' : 'activities'} match.
        </p>
      )}
      {shown.length === 0 && needle === '' ? empty : null}
    </section>
  )
}

/** A collapsed row overflows sideways. An expanded panel overflows downward. */
function listOverflows(el: HTMLElement, expanded: boolean): boolean {
  if (expanded) return el.scrollHeight > el.clientHeight + 4
  const children = [...el.children] as HTMLElement[]
  const need = children.reduce(
    (sum, child, index) => sum + child.getBoundingClientRect().width + (index > 0 ? 4 : 0),
    0,
  )
  return need > el.clientWidth + 4
}

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/"/g, '\\"')
}
