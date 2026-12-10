import { act } from '@testing-library/react'
import { EditorView } from '@codemirror/view'

/**
 * Tests drive the CQL editor (CqlSource.tsx, CodeMirror) through its own API: jsdom has no
 * layout, and user-event's typing into a contenteditable does not reach CodeMirror reliably.
 * Each change carries the user event CodeMirror gives the same keys in a browser, so
 * completion, typing state and history follow as they do there. Keys that are not text
 * (Enter, arrows, Ctrl+Z) still go through `user.keyboard` to the focused editor.
 */

function viewOf(field: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(field)
  if (!view) throw new Error('Not a CQL editor field')
  return view
}

/** The text in a CQL field. */
export function cqlText(field: HTMLElement): string {
  return viewOf(field).state.doc.toString()
}

/** Focus the field and put the cursor (or a selection) at these offsets. */
export function selectCql(field: HTMLElement, anchor: number, head = anchor) {
  const view = viewOf(field)
  act(() => {
    view.focus()
    view.dispatch({ selection: { anchor, head }, userEvent: 'select' })
  })
}

/** Type `text` at the cursor, one character at a time; the cursor goes to the end first. */
export function typeCql(field: HTMLElement, text: string, opts: { atEnd?: boolean } = {}) {
  const view = viewOf(field)
  act(() => {
    view.focus()
    if (opts.atEnd ?? true) view.dispatch({ selection: { anchor: view.state.doc.length } })
  })
  for (const ch of text) {
    act(() => {
      view.dispatch(view.state.replaceSelection(ch), {
        userEvent: 'input.type',
        scrollIntoView: true,
      })
    })
  }
}

/** Remove all the text, as select-all then Delete. */
export function clearCql(field: HTMLElement) {
  const view = viewOf(field)
  act(() => {
    view.focus()
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length },
      userEvent: 'delete.selection',
    })
  })
}
