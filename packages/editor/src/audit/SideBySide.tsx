import { useMemo } from 'react'
import { lineDiff, sideBySide } from '@tricc/core'

/** A value as the lines a reviewer reads: text as it is, anything else as indented JSON. */
export function valueText(value: unknown): string {
  if (value === undefined) return ''
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

/**
 * Two columns: the value before on the left, after on the right, removed and added lines
 * highlighted. Shared by the audit History and the proposal review
 * (feature/20261213-proposed-changes.md §5).
 */
export function SideBySide({
  before,
  after,
  testId = 'side-by-side',
  labels = ['Before', 'After'],
}: {
  before: unknown
  after: unknown
  testId?: string
  /** Column headings: what the left and right values are. */
  labels?: [string, string]
}) {
  const rows = useMemo(
    () => sideBySide(lineDiff(valueText(before), valueText(after))),
    [before, after],
  )
  return (
    <table className="tricc-side-by-side" data-testid={testId}>
      {/* A fixed layout takes its widths from the first row, the two-column headings: without
          these the line numbers get as much room as the text. */}
      <colgroup>
        <col className="tricc-side-by-side__no-col" />
        <col />
        <col className="tricc-side-by-side__no-col" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th colSpan={2}>{labels[0]}</th>
          <th colSpan={2}>{labels[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            <td className="tricc-side-by-side__no">{row.left?.no ?? ''}</td>
            <td
              className={`tricc-side-by-side__text tricc-side-by-side__text--${row.left?.kind ?? 'empty'}`}
            >
              {row.left?.text ?? ''}
            </td>
            <td className="tricc-side-by-side__no">{row.right?.no ?? ''}</td>
            <td
              className={`tricc-side-by-side__text tricc-side-by-side__text--${row.right?.kind ?? 'empty'}`}
            >
              {row.right?.text ?? ''}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
