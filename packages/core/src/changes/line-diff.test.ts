import { describe, expect, it } from 'vitest'
import { lineDiff, sideBySide } from './line-diff.js'

const kinds = (before: string, after: string) =>
  lineDiff(before, after).map((l) => `${l.kind[0]}${l.text}`)

describe('lineDiff', () => {
  it('keeps equal texts', () => {
    expect(kinds('a\nb', 'a\nb')).toEqual(['sa', 'sb'])
  })
  it('finds an insert, a delete and a change', () => {
    expect(kinds('a\nc', 'a\nb\nc')).toEqual(['sa', 'ab', 'sc'])
    expect(kinds('a\nb\nc', 'a\nc')).toEqual(['sa', 'rb', 'sc'])
    expect(kinds('a\nb\nc', 'a\nx\nc')).toEqual(['sa', 'rb', 'ax', 'sc'])
  })
  it('handles empty sides', () => {
    expect(kinds('', 'a\nb')).toEqual(['aa', 'ab'])
    expect(kinds('a', '')).toEqual(['ra'])
    expect(kinds('', '')).toEqual([])
  })
  it('falls back to all removed, all added above the size limit', () => {
    const big = (p: string) => Array.from({ length: 4100 }, (_, i) => `${p}${i % 7}`).join('\n')
    const out = lineDiff(big('x'), big('y'))
    expect(out.slice(0, 4100).every((l) => l.kind === 'removed')).toBe(true)
    expect(out.slice(4100).every((l) => l.kind === 'added')).toBe(true)
  })
})

describe('sideBySide', () => {
  it('pairs removed and added runs and numbers each side', () => {
    expect(sideBySide(lineDiff('a\nb\nc', 'a\nx\ny\nc'))).toEqual([
      { left: { no: 1, text: 'a', kind: 'same' }, right: { no: 1, text: 'a', kind: 'same' } },
      { left: { no: 2, text: 'b', kind: 'removed' }, right: { no: 2, text: 'x', kind: 'added' } },
      { right: { no: 3, text: 'y', kind: 'added' } },
      { left: { no: 3, text: 'c', kind: 'same' }, right: { no: 4, text: 'c', kind: 'same' } },
    ])
  })
})
