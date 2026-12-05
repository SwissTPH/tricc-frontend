import { describe, expect, it } from 'vitest'
import { routeFromPath, routeToPath, type WorkspaceRoute } from './route.js'

describe('workspace route', () => {
  const cases: [WorkspaceRoute, string][] = [
    [{ view: 'overview' }, ''],
    [{ view: 'activity', trail: ['triage', 'a/b%c'] }, 'activity/triage/a%2Fb%25c'],
    [{ view: 'segments' }, 'segments'],
    [{ view: 'activities' }, 'activities'],
    [{ view: 'blocks' }, 'blocks'],
    [{ view: 'media' }, 'media'],
    [{ view: 'logic', list: 'tables' }, 'logic/tables'],
    [{ view: 'logic', list: 'tables', open: 't 1' }, 'logic/tables/t%201'],
    [{ view: 'logic', list: 'functions', open: 'BMI' }, 'logic/functions/BMI'],
    [{ view: 'logic', list: 'retrievals', open: '#weight' }, 'logic/retrievals/%23weight'],
    [{ view: 'dictionary' }, 'dictionary'],
    [
      { view: 'dictionary', system: 'http://snomed.info/sct' },
      'dictionary?system=http%3A%2F%2Fsnomed.info%2Fsct',
    ],
    [
      {
        view: 'dictionary',
        system: 'http://x/cs',
        concept: { system: 'http://x/cs', code: 'fever&cough' },
      },
      'dictionary?system=http%3A%2F%2Fx%2Fcs&code=fever%26cough',
    ],
  ]
  it.each(cases)('round-trips %j', (route, path) => {
    expect(routeToPath(route)).toBe(path)
    expect(routeFromPath(path)).toEqual(route)
  })

  it('reads an old Tables link as Logic › Tables', () => {
    expect(routeFromPath('tables')).toEqual({ view: 'logic', list: 'tables' })
    expect(routeFromPath('tables/t1')).toEqual({ view: 'logic', list: 'tables', open: 't1' })
  })

  it('reads anything unknown as the overview', () => {
    expect(routeFromPath('nowhere')).toEqual({ view: 'overview' })
    expect(routeFromPath('activity')).toEqual({ view: 'overview' })
    expect(routeFromPath('?settings=1')).toEqual({ view: 'overview' })
  })
})
