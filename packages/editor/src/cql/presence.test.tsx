import { beforeEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { createProject, createTriccRuntime } from '@tricc/core'
import { MemoryCollaboration, MemoryPresenceHub, memoryAdapters } from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { PresenceProvider } from '../presence/PresenceProvider.js'
import { CqlExpressionField } from './CqlExpressionField.js'
import { remoteCursors, setRemoteCarets, type RemoteCaret } from './codemirror.js'
import { selectCql } from './testing.js'

/** Live presence in CQL expressions (feature/20261217-live-presence.md §3). */

beforeEach(cleanup)

const caret = (over: Partial<RemoteCaret> = {}): RemoteCaret => ({
  key: 'ana-0',
  name: 'Ana',
  colour: '#ff0000',
  anchor: 0,
  head: 0,
  ...over,
})

function viewWith(doc: string, carets: RemoteCaret[]) {
  const parent = document.createElement('div')
  document.body.appendChild(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc, extensions: [remoteCursors] }),
  })
  view.dispatch({ effects: setRemoteCarets.of(carets) })
  return view
}

describe('remoteCursors extension', () => {
  it('places a caret with the name, and marks the selection in the colour', () => {
    const view = viewWith('1 + 2 = 3', [caret({ anchor: 0, head: 5 })])
    const widget = view.dom.querySelector<HTMLElement>('[data-testid="remote-caret-ana-0"]')
    expect(widget).not.toBeNull()
    expect(widget!.textContent).toBe('Ana')
    const mark = view.dom.querySelector<HTMLElement>('.tricc-remote-text-selection')
    expect(mark?.textContent).toBe('1 + 2')
    view.destroy()
  })

  it('clamps offsets to the length of the text', () => {
    const view = viewWith('abc', [caret({ anchor: 1, head: 999 })])
    const { deco } = view.state.field(remoteCursors)
    const ends: number[] = []
    deco.between(0, view.state.doc.length, (from, to) => {
      ends.push(from, to)
    })
    expect(Math.max(...ends)).toBe(3)
    expect(view.dom.querySelector('.tricc-remote-text-selection')?.textContent).toBe('bc')
    view.destroy()
  })

  it('renders a name as text, never as HTML', () => {
    const view = viewWith('x', [caret({ name: '<img src=x onerror=alert(1)>' })])
    const widget = view.dom.querySelector('[data-testid="remote-caret-ana-0"]')
    expect(widget?.querySelector('img')).toBeNull()
    expect(widget?.textContent).toBe('<img src=x onerror=alert(1)>')
    view.destroy()
  })

  it('moves a caret with local edits before it', () => {
    const view = viewWith('abc', [caret({ anchor: 2, head: 2 })])
    view.dispatch({ changes: { from: 0, insert: 'xx' } })
    expect(view.state.field(remoteCursors).carets[0]).toMatchObject({ anchor: 4, head: 4 })
    view.destroy()
  })
})

async function setup(field = 'a1/n1/calculate') {
  const hub = new MemoryPresenceHub()
  const runtime = createTriccRuntime(memoryAdapters())
  const open = await runtime.create('P', createProject({ id: 'p', title: 'P' }))
  // The memory adapter keeps no document: it is never read.
  const doc = undefined as unknown as Parameters<MemoryCollaboration['connect']>[0]
  const ana = await new MemoryCollaboration({
    hub,
    participant: { id: 'ana', displayName: 'Ana', colour: '#ff0000' },
  }).connect(doc, open.ref)
  const bo = await new MemoryCollaboration({
    hub,
    participant: { id: 'bo', displayName: 'Bo' },
  }).connect(doc, open.ref)
  function Field() {
    const [value, setValue] = useState('1 + 2 = 3')
    const [shown, setShown] = useState(true)
    return (
      <>
        <button type="button" data-testid="close" onClick={() => setShown(false)} />
        {shown && (
          <CqlExpressionField
            id="f"
            testId="f"
            label="Calculation"
            value={value}
            readOnly={false}
            presenceField={field}
            onChange={setValue}
          />
        )}
      </>
    )
  }
  render(
    <TriccRuntimeProvider runtime={runtime}>
      <OpenProjectProvider project={open}>
        <PresenceProvider session={bo}>
          <Field />
        </PresenceProvider>
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
  act(() => screen.getByTestId('f-edit').click())
  await screen.findByTestId('f')
  return { ana, bo }
}

describe('CqlEditor presence', () => {
  it("shows another person's caret in the same expression only", async () => {
    const { ana } = await setup()
    act(() => ana.setPresence?.({ text: { field: 'a1/n1/other', anchor: 1, head: 1 } }))
    expect(document.querySelector('.tricc-remote-caret')).toBeNull()
    act(() => ana.setPresence?.({ text: { field: 'a1/n1/calculate', anchor: 0, head: 5 } }))
    await waitFor(() => expect(document.querySelector('.tricc-remote-caret')).not.toBeNull())
    expect(document.querySelector('.tricc-remote-caret')).toHaveTextContent('Ana')
    expect(document.querySelector('.tricc-remote-text-selection')).toHaveTextContent('1 + 2')
  })

  it('tells the others where this person is in the text, and clears it on closing', async () => {
    const { ana } = await setup()
    await waitFor(() =>
      expect(ana.participants()[0]?.presence?.text?.field).toBe('a1/n1/calculate'),
    )
    selectCql(screen.getByTestId('f'), 2, 5)
    await waitFor(() =>
      expect(ana.participants()[0]?.presence?.text).toEqual({
        field: 'a1/n1/calculate',
        anchor: 2,
        head: 5,
      }),
    )
    act(() => screen.getByTestId('close').click())
    await waitFor(() => expect(ana.participants()[0]?.presence?.text).toBeUndefined())
  })
})
