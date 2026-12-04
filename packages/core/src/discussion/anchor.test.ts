import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import type { Anchor } from '../model/types.js'
import {
  anchorFromParam,
  anchorKey,
  anchorKindName,
  anchorLabel,
  anchorToParam,
  resolveAnchor,
} from './anchor.js'

const ACTIVITY = 'triage-danger-signs'

const ALL: Anchor[] = [
  { kind: 'project' },
  { kind: 'intervention', interventionId: 'sick-child' },
  { kind: 'activity', activityId: ACTIVITY },
  { kind: 'node', activityId: ACTIVITY, nodeId: 'n-weight' },
  { kind: 'edge', activityId: ACTIVITY, edgeId: 'e1' },
  { kind: 'group', activityId: ACTIVITY, groupId: 'g1' },
  { kind: 'comment', activityId: ACTIVITY, commentId: 'note' },
  // A system without a slash: `anchorFromParam` splits at the first one, so a URL system
  // does not round-trip (listed as a bug in REPORT-code-quality.md, not changed here).
  { kind: 'concept', system: 'tricc-x', code: 'weight' },
  { kind: 'image', imageId: 'logo.png' },
]

describe('anchor keys and deep-link parameters', () => {
  it('turns every anchor kind into a parameter and back', () => {
    for (const anchor of ALL) {
      expect(anchorFromParam(anchorToParam(anchor))).toEqual(anchor)
    }
  })

  it('gives each anchor its own key and names every kind', () => {
    const keys = ALL.map(anchorKey)
    expect(new Set(keys).size).toBe(ALL.length)
    expect(keys).toContain('node:triage-danger-signs/n-weight')
    expect(ALL.map((a) => anchorKindName(a.kind))).toEqual([
      'Project',
      'Intervention',
      'Activity',
      'Node',
      'Connection',
      'Group',
      'Sticky note',
      'Concept',
      'Image',
    ])
  })

  it('keeps a slash inside an element id', () => {
    expect(anchorFromParam('node:act/n/1')).toEqual({
      kind: 'node',
      activityId: 'act',
      nodeId: 'n/1',
    })
  })

  it('rejects text that is not an anchor', () => {
    for (const bad of ['', 'node', 'node:noslash', 'concept:noslash', 'planet:a/b', 'Project']) {
      expect(anchorFromParam(bad)).toBeUndefined()
    }
  })
})

describe('resolving and naming an anchor', () => {
  const project = sampleProject()

  it('finds what exists and returns undefined for what was deleted', () => {
    expect(resolveAnchor(project, { kind: 'project' })).toBe(project)
    expect(resolveAnchor(project, { kind: 'activity', activityId: ACTIVITY })).toBe(
      project.activities[ACTIVITY],
    )
    expect(resolveAnchor(project, { kind: 'node', activityId: ACTIVITY, nodeId: 'n-weight' })).toBe(
      project.activities[ACTIVITY]?.nodes['n-weight'],
    )
    for (const gone of [
      { kind: 'intervention', interventionId: 'nope' },
      { kind: 'activity', activityId: 'nope' },
      { kind: 'node', activityId: 'nope', nodeId: 'n' },
      { kind: 'node', activityId: ACTIVITY, nodeId: 'nope' },
      { kind: 'edge', activityId: ACTIVITY, edgeId: 'nope' },
      { kind: 'group', activityId: ACTIVITY, groupId: 'nope' },
      { kind: 'comment', activityId: ACTIVITY, commentId: 'nope' },
      { kind: 'concept', system: 'http://nowhere', code: 'x' },
      { kind: 'image', imageId: 'nope.png' },
    ] satisfies Anchor[]) {
      expect(resolveAnchor(project, gone)).toBeUndefined()
    }
  })

  it('finds a concept through the code system url', () => {
    const system = Object.values(project.codeSystems)[0]!
    const code = Object.keys(system.concepts)[0]!
    expect(resolveAnchor(project, { kind: 'concept', system: system.url, code })).toBe(
      system.concepts[code],
    )
  })

  it('names an element from its current text, falling back to the id', () => {
    expect(anchorLabel(project, { kind: 'project' }, 'en')).toBe('IMCI sick child')
    expect(anchorLabel(project, { kind: 'project' }, 'fr')).toBe('PCIME enfant malade')
    expect(anchorLabel(project, { kind: 'intervention', interventionId: 'ghost' }, 'en')).toBe(
      'ghost',
    )
    expect(anchorLabel(project, { kind: 'activity', activityId: 'ghost' }, 'en')).toBe('ghost')
    expect(anchorLabel(project, { kind: 'node', activityId: 'ghost', nodeId: 'n9' }, 'en')).toBe(
      'n9',
    )
    expect(anchorLabel(project, { kind: 'edge', activityId: ACTIVITY, edgeId: 'e7' }, 'en')).toBe(
      'e7',
    )
    expect(anchorLabel(project, { kind: 'concept', system: 's', code: 'weight' }, 'en')).toBe(
      'weight',
    )
    expect(anchorLabel(project, { kind: 'image', imageId: 'a.png' }, 'en')).toBe('a.png')
    expect(
      anchorLabel(project, { kind: 'comment', activityId: ACTIVITY, commentId: 'ghost' }, 'en'),
    ).toBe('Sticky note')
    expect(
      anchorLabel(project, { kind: 'group', activityId: ACTIVITY, groupId: 'ghost' }, 'en'),
    ).toBe('ghost')
  })
})
