import { describe, expect, it } from 'vitest'
import { isoPeriodToUcum, ucumSeconds, withFollowUp } from './follow-up.js'

describe('follow-up durations', () => {
  it('reads UCUM like tricc_oo parse_duration', () => {
    expect(ucumSeconds('0 d')).toBe(0)
    expect(ucumSeconds('3 d')).toBe(259200)
    expect(ucumSeconds('90 min')).toBe(5400)
    expect(ucumSeconds('1.5 h')).toBe(5400)
    expect(ucumSeconds('2 mo')).toBe(5184000)
    expect(ucumSeconds('3 days')).toBeUndefined()
    expect(ucumSeconds('-1 d')).toBeUndefined()
    expect(ucumSeconds('P3D')).toBeUndefined()
  })

  it('turns a continue_with ISO period into UCUM in its largest whole unit', () => {
    expect(isoPeriodToUcum('P3D')).toBe('3 d')
    expect(isoPeriodToUcum('P0D')).toBe('0 d')
    expect(isoPeriodToUcum('P2W')).toBe('2 wk')
    expect(isoPeriodToUcum('P14D')).toBe('2 wk')
    expect(isoPeriodToUcum('PT36H')).toBe('36 h')
    expect(isoPeriodToUcum('PT90M')).toBe('90 min')
    expect(isoPeriodToUcum('P1Y2M')).toBe('14 mo')
    expect(isoPeriodToUcum('P1M3D')).toBeUndefined()
    expect(isoPeriodToUcum('3 d')).toBeUndefined()
    expect(isoPeriodToUcum('P')).toBeUndefined()
  })
})

describe('withFollowUp', () => {
  it('creates a start, or updates condition and due keeping the window', () => {
    const iv = { id: 'b', activities: [] }
    const created = withFollowUp(iv, { intervention: 'a', due: '1 d', condition: 'x' })
    expect(created.followUps).toEqual([{ intervention: 'a', due: '1 d', condition: 'x' }])
    const kept = withFollowUp(
      {
        ...iv,
        followUps: [{ intervention: 'a', due: '0 d', condition: 'y', window: { before: '1 d' } }],
      },
      { intervention: 'a', due: '2 d' },
    )
    expect(kept.followUps).toEqual([{ intervention: 'a', due: '2 d', window: { before: '1 d' } }])
  })
})

describe('continueWithStatus', () => {
  it('follows block parameters: a path whose relevance is false does not reach the node', async () => {
    const { continueWithStatus } = await import('./follow-up.js')
    const { sampleProject } = await import('../format/__fixtures__.js')
    const { createBlock } = await import('../format/serialize/index.js')
    const p = sampleProject()
    const block = createBlock({ id: 'order', title: 'Order test' })
    block.params = [{ name: 'after_test', type: 'string' } as never]
    block.nodes['go'] = {
      id: 'go',
      type: 'continue_with',
      intervention: '{{after_test}}',
      relevance: { expression: "'{{after_test}}' = 'after-a'" },
      delay: 'P0D',
    }
    block.nodeOrder.push('go')
    p.activities['order'] = block
    const host = p.activities['triage-danger-signs']!
    host.nodes['use'] = { id: 'use', type: 'block', link: 'order' }
    host.nodeOrder.push('use')
    p.interventions = [
      { id: 'a', activities: [{ ref: 'triage-danger-signs' }], args: { after_test: 'after-a' } },
      { id: 'b', activities: [{ ref: 'triage-danger-signs' }], args: { after_test: 'after-b' } },
      { id: 'after-a', activities: [], followUps: [{ intervention: 'a', due: '0 d' }] },
      { id: 'after-b', activities: [] },
    ]
    const rows = continueWithStatus(p, 'order', block.nodes['go']!)
    expect(rows.map((r) => [r.parent, r.target, r.state])).toEqual([['a', 'after-a', 'matches']])
  })
})
