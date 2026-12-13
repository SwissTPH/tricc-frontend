import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import type { Activity } from '@tricc/core'
import { ActivityDiff } from './ActivityDiff.js'

const before: Activity = {
  id: 'a',
  nodeOrder: ['s', 'q', 'old'],
  edgeOrder: ['e1'],
  nodes: {
    s: { id: 's', type: 'activity_start', name: 'start', ui: { x: 0, y: 0 } },
    q: { id: 'q', type: 'integer', name: 'weight', ui: { x: 0, y: 100 } },
    old: { id: 'old', type: 'activity_end', name: 'old', ui: { x: 200, y: 0 } },
  },
  edges: { e1: { id: 'e1', source: 's', target: 'q' } },
}

describe('ActivityDiff', () => {
  it('colours nodes and links added, changed, removed and the same', () => {
    const after: Activity = structuredClone(before)
    delete after.nodes['old']
    after.nodes['q']!.name = 'weight_kg'
    after.nodes['new'] = { id: 'new', type: 'integer', name: 'height', ui: { x: 0, y: 200 } }
    after.edges['e2'] = { id: 'e2', source: 'q', target: 'new' }
    const { container } = render(
      <ActivityDiff before={before} after={after} focus="new" lang="en" />,
    )
    const status = (sel: string) => container.querySelector(sel)?.getAttribute('data-status')
    expect(status('[data-node="s"]')).toBe('same')
    expect(status('[data-node="q"]')).toBe('changed')
    expect(status('[data-node="old"]')).toBe('removed')
    expect(status('[data-node="new"]')).toBe('added')
    expect(status('[data-edge="e2"]')).toBe('added')
    expect(container.querySelector('[data-node="new"]')).toHaveClass('tricc-activity-diff--focus')
    expect(container.querySelector('figcaption')).toHaveTextContent(
      '1 added · 1 changed · 1 removed',
    )
  })

  it('draws a whole new activity as added', () => {
    const { container } = render(<ActivityDiff before={undefined} after={before} lang="en" />)
    expect(container.querySelectorAll('[data-status="added"]').length).toBe(4)
  })
})
