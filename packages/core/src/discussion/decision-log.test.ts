import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import type { Discussion, Person, Project } from '../model/types.js'
import { decisionLog, decisionLogCsv, decisionLogMarkdown } from './decision-log.js'

const alice: Person = { id: 'alice', name: 'Alice Martin' }

function discussion(id: string, over: Partial<Discussion> = {}): Discussion {
  return {
    id,
    about: { kind: 'node', activityId: 'a', nodeId: 'n' },
    label: 'Weight',
    status: 'resolved',
    labels: [],
    comments: [{ id: 'c1', author: alice, at: '2026-10-01T10:00:00Z', text: 'Is 3 kg too low?' }],
    events: [],
    resolution: { by: alice, at: '2026-10-02T10:00:00Z', note: 'Keep 3 kg', version: '0.3.0' },
    ...over,
  }
}

function projectWith(...items: Discussion[]): Project {
  const project = sampleProject()
  project.discussionLabels = [{ id: 'clinical', name: 'Clinical', color: 'blue' }]
  project.discussions = Object.fromEntries(items.map((d) => [d.id, d]))
  return project
}

describe('decisionLog', () => {
  it('keeps resolved and wont-change discussions only, newest first', () => {
    const rows = decisionLog(
      projectWith(
        discussion('old'),
        discussion('new', {
          status: 'wont_change',
          resolution: { by: alice, at: '2026-11-02T10:00:00Z' },
        }),
        discussion('open', { status: 'open', resolution: undefined }),
      ),
    )
    expect(rows.map((r) => [r.status, r.decidedAt])).toEqual([
      ['wont_change', '2026-11-02T10:00:00Z'],
      ['resolved', '2026-10-02T10:00:00Z'],
    ])
    expect(rows[1]).toMatchObject({
      element: 'Node · Weight',
      question: 'Is 3 kg too low?',
      decision: 'Keep 3 kg',
      version: '0.3.0',
      decidedBy: 'Alice Martin',
      comments: 1,
    })
    expect(rows[0]).not.toHaveProperty('decision')
    expect(rows[0]).not.toHaveProperty('version')
  })

  it('filters by date and by category, naming categories and ignoring deleted comments', () => {
    const project = projectWith(
      discussion('a', { labels: ['clinical'] }),
      discussion('b', {
        labels: ['custom'],
        resolution: { by: alice, at: '2026-12-01T00:00:00Z' },
        comments: [
          { id: 'c1', author: alice, at: 'x', text: 'gone', deleted: true },
          { id: 'c2', author: alice, at: 'x', text: 'kept' },
        ],
      }),
    )
    expect(decisionLog(project, { since: '2026-11-01' }).map((r) => r.labels)).toEqual([['custom']])
    expect(decisionLog(project, { labels: ['clinical'] }).map((r) => r.labels)).toEqual([
      ['Clinical'],
    ])
    const b = decisionLog(project, { labels: ['custom'] })[0]!
    expect(b.question).toBe('kept')
    expect(b.comments).toBe(1)
  })

  it('is empty for a project without discussions', () => {
    expect(decisionLog(sampleProject())).toEqual([])
  })
})

describe('decision log export', () => {
  it('writes markdown with the optional lines only when present', () => {
    const project = projectWith(discussion('a', { labels: ['clinical'] }))
    const md = decisionLogMarkdown(project, decisionLog(project))
    expect(md).toContain('# Decision log — smart-imci')
    expect(md).toContain('## Node · Weight')
    expect(md).toContain('- Status: Resolved')
    expect(md).toContain('- Category: Clinical')
    expect(md).toContain('- Decision: Keep 3 kg')
    expect(md).toContain('- Version: 0.3.0')
    expect(decisionLogMarkdown(project, [])).toContain('No decisions yet.')
  })

  it('writes CSV with a byte-order mark, CRLF and quoted cells', () => {
    const project = projectWith(
      discussion('a', {
        comments: [{ id: 'c', author: alice, at: 'x', text: 'say "hi", then\nleave' }],
      }),
    )
    const csv = decisionLogCsv(decisionLog(project))
    expect(csv.startsWith('﻿decidedAt,status,element,labels,question,decision,')).toBe(true)
    const [header, row] = csv.slice(1).split('\r\n')
    expect(header).toBe(
      'decidedAt,status,element,labels,question,decision,decidedBy,version,comments',
    )
    expect(row).toBe(
      '2026-10-02T10:00:00Z,resolved,Node · Weight,,"say ""hi"", then\nleave",Keep 3 kg,Alice Martin,0.3.0,1',
    )
    expect(csv.endsWith('\r\n')).toBe(true)
  })
})
