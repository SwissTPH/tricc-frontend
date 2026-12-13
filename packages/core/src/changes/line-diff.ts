/** One line of a line diff. */
export interface DiffLine {
  kind: 'same' | 'removed' | 'added'
  text: string
}

/** One row of the two-column view: the left (before) and right (after) line, either may be absent. */
export interface SideBySideRow {
  left?: { no: number; text: string; kind: 'same' | 'removed' }
  right?: { no: number; text: string; kind: 'same' | 'added' }
}

/** Above this many cells, the middle of the texts is shown as all removed, then all added. */
const MAX_CELLS = 4000 * 4000

/**
 * The lines removed, added and kept between two texts: a longest common subsequence over the
 * lines left after trimming the common start and end (feature/20261213-proposed-changes.md §5).
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const head: DiffLine[] = a.slice(0, start).map((text) => ({ kind: 'same', text }))
  const tail: DiffLine[] = a.slice(endA).map((text) => ({ kind: 'same', text }))
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  return [...head, ...middle(midA, midB), ...tail]
}

function middle(a: string[], b: string[]): DiffLine[] {
  const removed = (text: string): DiffLine => ({ kind: 'removed', text })
  const added = (text: string): DiffLine => ({ kind: 'added', text })
  if (a.length === 0 || b.length === 0 || a.length * b.length > MAX_CELLS) {
    return [...a.map(removed), ...b.map(added)]
  }
  const n = a.length
  const m = b.length
  // lcs[i][j]: the LCS length of a[i..] and b[j..], row by row in one array.
  const lcs = new Uint32Array((n + 1) * (m + 1))
  const at = (i: number, j: number) => i * (m + 1) + j
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[at(i, j)] =
        a[i] === b[j]
          ? lcs[at(i + 1, j + 1)]! + 1
          : Math.max(lcs[at(i + 1, j)]!, lcs[at(i, j + 1)]!)
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! })
      i++
      j++
    } else if (lcs[at(i + 1, j)]! >= lcs[at(i, j + 1)]!) out.push(removed(a[i++]!))
    else out.push(added(b[j++]!))
  }
  while (i < n) out.push(removed(a[i++]!))
  while (j < m) out.push(added(b[j++]!))
  return out
}

/**
 * The two-column view of a line diff: kept lines side by side, and each run of removed lines
 * paired with the run of added lines after it.
 */
export function sideBySide(lines: DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = []
  let left = 0
  let right = 0
  let k = 0
  while (k < lines.length) {
    const line = lines[k]!
    if (line.kind === 'same') {
      rows.push({
        left: { no: ++left, text: line.text, kind: 'same' },
        right: { no: ++right, text: line.text, kind: 'same' },
      })
      k++
      continue
    }
    const removed: string[] = []
    const added: string[] = []
    while (k < lines.length && lines[k]!.kind === 'removed') removed.push(lines[k++]!.text)
    while (k < lines.length && lines[k]!.kind === 'added') added.push(lines[k++]!.text)
    for (let r = 0; r < Math.max(removed.length, added.length); r++) {
      const row: SideBySideRow = {}
      if (r < removed.length) row.left = { no: ++left, text: removed[r]!, kind: 'removed' }
      if (r < added.length) row.right = { no: ++right, text: added[r]!, kind: 'added' }
      rows.push(row)
    }
  }
  return rows
}
