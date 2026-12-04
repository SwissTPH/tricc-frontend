import type { ConceptKey } from '@tricc/core'
import { logicListOf, type LogicItem, type LogicList } from '../logic/LogicView.js'
import type { LibraryKind } from './LibraryView.js'
import type { OverviewView } from './Overview.js'

/**
 * Which screen the project workspace shows beside its navigator, and what is open on it
 * (fix/20261204-public-api-and-god-files.md, rule R5). One screen at a time: opening one closes
 * the others.
 */
export type WorkspaceScreen =
  | 'activity'
  | 'dictionary'
  | 'logic'
  | 'media'
  | 'blocks'
  /** The Segments or Activities grid, from its navigator tab. */
  | 'segments'
  | 'activities'

export interface WorkspaceView {
  screen: WorkspaceScreen
  /** The Logic tab's open list (feature/20261201-calculate-functions.md §3), kept between visits. */
  logicList: LogicList
  /** What is open over the Logic list: a function, a library, a retrieval. */
  logicItem?: LogicItem
  /** The decision table open in the Tables list. */
  tableId?: string
  /** The concept open in the dictionary. */
  concept?: ConceptKey
  /** The dictionary on screen (canonical url); undefined until one is chosen. */
  dictionarySystem?: string
}

export type WorkspaceAction =
  /** An activity (or the overview) replaces the side screen. */
  | { type: 'activity' }
  /** The Logic tab: an item over its list, or a list (the one last open without either). */
  | { type: 'logic'; item?: LogicItem; list?: LogicList }
  /** From inside the Logic view: the list follows the item opened. */
  | { type: 'logic-item'; item: LogicItem | undefined }
  /** Logic › Tables › the table, as a Tables list row (a decision-table call's Open table). */
  | { type: 'table'; id: string }
  /** A table chosen inside the Tables list (undefined: back to the list). */
  | { type: 'table-id'; id: string | undefined }
  /** Back to the open Logic list: nothing open over it. */
  | { type: 'logic-list' }
  /** A dictionary, optionally on one of its concepts. */
  | { type: 'dictionary'; system: string | undefined; concept?: ConceptKey }
  /** A concept chosen inside the dictionary (undefined: back to its list). */
  | { type: 'concept'; key: ConceptKey | undefined }
  | { type: 'media' }
  /** A view of the overview or of the Go to commands; null is the overview itself. */
  | { type: 'show'; view: OverviewView | null }

export const INITIAL_VIEW: WorkspaceView = { screen: 'activity', logicList: 'tables' }

/** The library grid on screen, if any. */
export function libraryOf(view: WorkspaceView): LibraryKind | null {
  return view.screen === 'segments' ? 'process' : view.screen === 'activities' ? 'activity' : null
}

/** A screen other than an activity: the navigator then has no activity selected. */
export const isSideScreen = (view: WorkspaceView): boolean => view.screen !== 'activity'

function without<K extends keyof WorkspaceView>(view: WorkspaceView, ...keys: K[]): WorkspaceView {
  const next = { ...view }
  for (const k of keys) delete next[k]
  return next
}

export function workspaceReducer(view: WorkspaceView, action: WorkspaceAction): WorkspaceView {
  switch (action.type) {
    case 'activity':
      return { ...without(view, 'concept'), screen: 'activity' }
    case 'logic': {
      const next: WorkspaceView = {
        ...without(view, 'concept', 'logicItem'),
        screen: 'logic',
        logicList: action.list ?? logicListOf(action.item, view.logicList),
      }
      if (action.item) next.logicItem = action.item
      // Each list opens on itself, as the other tabs do: a table left open is closed.
      return action.item ? next : without(next, 'tableId')
    }
    case 'logic-item': {
      const next = without(view, 'logicItem')
      if (!action.item) return next
      return {
        ...next,
        logicItem: action.item,
        logicList: logicListOf(action.item, view.logicList),
      }
    }
    case 'table':
      return {
        ...without(view, 'concept', 'logicItem'),
        screen: 'logic',
        logicList: 'tables',
        tableId: action.id,
      }
    case 'table-id':
      return action.id === undefined ? without(view, 'tableId') : { ...view, tableId: action.id }
    case 'logic-list':
      return without(view, 'logicItem', 'tableId')
    case 'dictionary': {
      const next: WorkspaceView = {
        ...without(view, 'concept', 'dictionarySystem'),
        screen: 'dictionary',
      }
      if (action.system !== undefined) next.dictionarySystem = action.system
      if (action.concept) next.concept = action.concept
      return next
    }
    case 'concept':
      return action.key === undefined ? without(view, 'concept') : { ...view, concept: action.key }
    case 'media':
      return { ...without(view, 'concept'), screen: 'media' }
    case 'show': {
      const v = action.view
      // The decision tables were a tab of their own; they are now a list of the Logic tab.
      const list = v === 'tables' || v === 'functions' || v === 'retrievals' ? v : undefined
      const screen: WorkspaceScreen =
        v === 'dictionary' || v === 'media' || v === 'blocks'
          ? v
          : v === 'logic' || list
            ? 'logic'
            : v === 'segments' || v === 'activities'
              ? v
              : 'activity'
      // Each view opens on its list, as the Activities tab does: a table left open is closed.
      const next = without(view, 'logicItem', 'tableId', 'concept')
      return { ...next, screen, ...(list ? { logicList: list } : {}) }
    }
  }
}
