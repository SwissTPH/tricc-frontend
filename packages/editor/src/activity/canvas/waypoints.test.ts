import { describe, expect, it } from 'vitest'
import { insertWaypoint, removeWaypoint, waypointPath, withWaypoints } from './waypoints.js'

describe('edge waypoints', () => {
  const source = { x: 0, y: 0 }
  const target = { x: 0, y: 300 }

  it('adds the first bend', () => {
    expect(insertWaypoint([], source, target, { x: 50, y: 150 })).toEqual([{ x: 50, y: 150 }])
  })

  it('puts a new bend between the two it lies between', () => {
    const points = [
      { x: 100, y: 0 },
      { x: 100, y: 300 },
    ]
    // On the stretch between the two bends.
    expect(insertWaypoint(points, source, target, { x: 110, y: 150 })).toEqual([
      { x: 100, y: 0 },
      { x: 110, y: 150 },
      { x: 100, y: 300 },
    ])
    // Before the first bend.
    expect(insertWaypoint(points, source, target, { x: 50, y: -5 })[0]).toEqual({ x: 50, y: -5 })
    // After the last bend.
    expect(insertWaypoint(points, source, target, { x: 50, y: 305 })[2]).toEqual({ x: 50, y: 305 })
  })

  it('removes a bend', () => {
    const points = [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ]
    expect(removeWaypoint(points, 0)).toEqual([{ x: 3, y: 4 }])
  })

  it('draws through every bend with rounded corners, the label halfway', () => {
    const { path, labelX, labelY } = waypointPath(source, [{ x: 100, y: 0 }], { x: 100, y: 100 })
    expect(path).toBe('M 0,0 L 92,0 Q 100,0 100,8 L 100,100')
    expect([labelX, labelY]).toEqual([100, 0])
  })

  it('stores bends on the edge and drops an empty ui when they are all removed', () => {
    const edge = { id: 'e1', source: 'a', target: 'b' }
    const bent = withWaypoints(edge, [{ x: 1, y: 2 }])
    expect(bent).toEqual({ ...edge, ui: { waypoints: [{ x: 1, y: 2 }] } })
    expect(withWaypoints(bent, [])).toEqual(edge)
    const labelled = { ...bent, ui: { ...bent.ui, labelOffset: { x: 3, y: 4 } } }
    expect(withWaypoints(labelled)).toEqual({ ...edge, ui: { labelOffset: { x: 3, y: 4 } } })
  })
})
