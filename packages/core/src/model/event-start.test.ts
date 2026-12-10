import { describe, expect, it } from 'vitest'
import { ucumSeconds } from './event-start.js'

describe('event start durations', () => {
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
})
