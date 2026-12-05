import { describe, expect, it } from 'vitest'
import {
  INITIAL_VIEW,
  isSideScreen,
  libraryOf,
  routeOfView,
  viewOfRoute,
  workspaceReducer,
  type WorkspaceAction,
  type WorkspaceView,
} from './workspace-view.js'
import { routeToPath, type WorkspaceRoute } from './route.js'

const run = (...actions: WorkspaceAction[]): WorkspaceView =>
  actions.reduce(workspaceReducer, INITIAL_VIEW)
const key = { system: 'http://example.org/cs', code: 'fever' }

describe('workspace view', () => {
  it('starts on the activity screen with the Tables list', () => {
    expect(INITIAL_VIEW).toEqual({ screen: 'activity', logicList: 'tables' })
    expect(isSideScreen(INITIAL_VIEW)).toBe(false)
  })

  it('opening a screen closes the one before: one screen at a time', () => {
    const screens = [
      run({ type: 'dictionary', system: 'x' }),
      run({ type: 'media' }),
      run({ type: 'logic' }),
      run({ type: 'show', view: 'blocks' }),
      run({ type: 'show', view: 'segments' }),
      run({ type: 'show', view: 'activities' }),
    ].map((v) => v.screen)
    expect(screens).toEqual(['dictionary', 'media', 'logic', 'blocks', 'segments', 'activities'])
    expect(run({ type: 'media' }, { type: 'activity' }).screen).toBe('activity')
  })

  it('maps the library screens to their kind', () => {
    expect(libraryOf(run({ type: 'show', view: 'segments' }))).toBe('process')
    expect(libraryOf(run({ type: 'show', view: 'activities' }))).toBe('activity')
    expect(libraryOf(run({ type: 'media' }))).toBeNull()
  })

  it('a table opened from a call is Logic › Tables › the table', () => {
    const v = run({ type: 'logic', list: 'functions' }, { type: 'table', id: 'dose' })
    expect(v).toMatchObject({ screen: 'logic', logicList: 'tables', tableId: 'dose' })
    expect(v.logicItem).toBeUndefined()
  })

  it('a Logic list opens on itself: a table left open is closed', () => {
    const v = run({ type: 'table', id: 'dose' }, { type: 'activity' }, { type: 'logic' })
    expect(v.tableId).toBeUndefined()
    expect(v.logicList).toBe('tables')
  })

  it('an item opens its list and stays over it', () => {
    const v = run({ type: 'logic', item: { kind: 'function', code: 'IsAdult' } })
    expect(v).toMatchObject({ screen: 'logic', logicList: 'functions' })
    expect(v.logicItem).toEqual({ kind: 'function', code: 'IsAdult' })
    expect(
      run({ type: 'logic', item: { kind: 'function', code: 'IsAdult' } }, { type: 'logic-list' })
        .logicItem,
    ).toBeUndefined()
  })

  it('the Logic list is kept between visits', () => {
    const v = run({ type: 'logic', list: 'retrievals' }, { type: 'media' }, { type: 'logic' })
    expect(v.logicList).toBe('retrievals')
  })

  it('a concept opens its dictionary on it; leaving the dictionary forgets the concept', () => {
    const v = run({ type: 'dictionary', system: key.system, concept: key })
    expect(v).toMatchObject({ screen: 'dictionary', dictionarySystem: key.system, concept: key })
    expect(
      run({ type: 'dictionary', system: key.system, concept: key }, { type: 'activity' }).concept,
    ).toBeUndefined()
    // Opening a dictionary from the navigator shows its list.
    expect(
      run(
        { type: 'dictionary', system: key.system, concept: key },
        { type: 'dictionary', system: 'y' },
      ).concept,
    ).toBeUndefined()
  })

  it('the overview views: old Tables view is the Logic Tables list, null is the overview', () => {
    expect(run({ type: 'show', view: 'tables' })).toMatchObject({
      screen: 'logic',
      logicList: 'tables',
    })
    expect(run({ type: 'show', view: 'retrievals' })).toMatchObject({
      screen: 'logic',
      logicList: 'retrievals',
    })
    expect(run({ type: 'media' }, { type: 'show', view: null }).screen).toBe('activity')
  })
})

describe('workspace view and route', () => {
  const routes: [WorkspaceRoute, string[]][] = [
    [{ view: 'overview' }, []],
    [{ view: 'activity', trail: ['a', 'b'] }, ['a', 'b']],
    [{ view: 'segments' }, []],
    [{ view: 'activities' }, []],
    [{ view: 'blocks' }, []],
    [{ view: 'media' }, []],
    [{ view: 'logic', list: 'tables' }, []],
    [{ view: 'logic', list: 'tables', open: 't1' }, []],
    [{ view: 'logic', list: 'functions', open: 'Score' }, []],
    [{ view: 'logic', list: 'retrievals', open: '#age' }, []],
    [{ view: 'dictionary' }, []],
    [{ view: 'dictionary', system: key.system }, []],
    [{ view: 'dictionary', system: key.system, concept: key }, []],
  ]

  it.each(routes)('shows %j and reports the same path', (route, trail) => {
    expect(routeToPath(routeOfView(viewOfRoute(route), trail))).toBe(routeToPath(route))
  })

  it('keeps what the route does not name: the Logic list and the dictionary', () => {
    const before = run(
      { type: 'logic', list: 'retrievals' },
      { type: 'dictionary', system: key.system },
    )
    const after = workspaceReducer(before, { type: 'route', route: { view: 'media' } })
    expect(after).toEqual({
      screen: 'media',
      logicList: 'retrievals',
      dictionarySystem: key.system,
    })
  })

  it('closes what was open over the previous screen', () => {
    const before = run({ type: 'table', id: 't1' }, { type: 'concept', key })
    const after = workspaceReducer(before, {
      type: 'route',
      route: { view: 'logic', list: 'functions' },
    })
    expect(after.tableId).toBeUndefined()
    expect(after.concept).toBeUndefined()
    expect(after.logicItem).toBeUndefined()
    expect(after.logicList).toBe('functions')
  })
})
