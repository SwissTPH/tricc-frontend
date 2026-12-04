import { describe, expect, it } from 'vitest'
import {
  INITIAL_VIEW,
  isSideScreen,
  libraryOf,
  workspaceReducer,
  type WorkspaceAction,
  type WorkspaceView,
} from './workspace-view.js'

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
