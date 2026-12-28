import { beforeEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createProject,
  createTriccRuntime,
  DEFAULT_PREFERENCES,
  type PreferencesPort,
  type Project,
} from '@tricc/core'
import {
  MemoryCatalog,
  MemoryIdentity,
  MemoryPersistence,
  memoryAdapters,
} from '@tricc/adapters-memory'
import { OpenProjectProvider, TriccRuntimeProvider } from '../runtime/context.js'
import { CqlExpressionField } from './CqlExpressionField.js'
import { CQL_DUAL_MIN, changedEnd, paneLayout } from './CqlEditor.js'
import { completionAt, functionCallAt } from './complete.js'
import { offsetRange, syntaxMessage } from './lint.js'
import { referenceAround } from './CqlSource.js'
import { clearCql, cqlText, selectCql, typeCql } from './testing.js'

/** feature/20261128-cql-editor-and-readable-view.md §3 */

function seed(): Project {
  const project = createProject({ id: 'p', title: 'P' })
  project.decisionTables = {
    dose: {
      id: 'dose',
      title: 'Paracetamol dose',
      hitPolicy: 'first',
      inputs: [{ name: 'weight', concept: 'weight', type: 'decimal' }],
      outputs: [{ name: 'mg', type: 'string' }],
      rules: [['>= 3', '100']],
    },
  }
  return project
}

async function renderField(
  props: { initial?: string; readOnly?: boolean; preferences?: PreferencesPort } = {},
) {
  const runtime = createTriccRuntime(
    memoryAdapters({
      persistence: new MemoryPersistence(),
      catalog: new MemoryCatalog(),
      identity: new MemoryIdentity(),
    }),
  )
  const open = await runtime.create('P', seed())
  let current = props.initial ?? ''
  function Field() {
    const [value, setValue] = useState(props.initial ?? '')
    current = value
    return (
      <CqlExpressionField
        id="f"
        testId="f"
        label="Calculation"
        value={value}
        readOnly={!!props.readOnly}
        onChange={setValue}
      />
    )
  }
  render(
    <TriccRuntimeProvider runtime={runtime} preferences={props.preferences}>
      <OpenProjectProvider project={open}>
        <Field />
      </OpenProjectProvider>
    </TriccRuntimeProvider>,
  )
  return { value: () => current }
}

const LONG = ['1 = 1', 'and 2 = 2', 'and 3 = 3', 'and 4 = 4', 'and 5 = 5', 'and 6 = 6'].join(' ')

beforeEach(cleanup)

describe('readable view', () => {
  it('shows an expression of up to five lines in full, without the CQL', async () => {
    await renderField({ initial: '1 = 1 and 2 = 2 and 3 = 3 and 4 = 4 and 5 = 5' })
    expect(screen.queryByTestId('f')).not.toBeInTheDocument()
    expect(screen.getByTestId('f-display')).toHaveAttribute('data-lines', '5')
    expect(screen.queryByTestId('f-show-all')).not.toBeInTheDocument()
  })

  it('folds a longer one and opens it in the window with the CQL folded', async () => {
    const user = userEvent.setup()
    await renderField({ initial: LONG, readOnly: true })
    expect(screen.getByTestId('f-display')).toHaveClass('tricc-cql__read--folded')
    expect(screen.queryByTestId('f-edit')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('f-show-all'))
    const window = screen.getByTestId('f-window')
    expect(within(window).getByTestId('f-dialog-display')).toHaveTextContent('6 is 6')
    expect(within(window).getByTestId('f-dialog-editor')).toHaveAttribute('data-folded', 'source')
    expect(within(window).queryByTestId('f-dialog-edit')).not.toBeInTheDocument()
    await user.click(within(window).getByTestId('f-dialog-unfold-source'))
    expect(cqlText(within(window).getByTestId('f-dialog'))).toBe(LONG)
    expect(within(window).getByTestId('f-dialog')).toHaveAttribute('contenteditable', 'false')
  })

  it('opens the editor from Edit and returns to the readable view with Done', async () => {
    const user = userEvent.setup()
    await renderField({ initial: '"weight" > 3' })
    await user.click(screen.getByTestId('f-edit'))
    expect(cqlText(screen.getByTestId('f'))).toBe('"weight" > 3')
    await user.click(screen.getByTestId('f-done'))
    expect(screen.queryByTestId('f')).not.toBeInTheDocument()
    expect(screen.getByTestId('f-display')).toHaveTextContent('weight')
  })
})

describe('editor', () => {
  it('shows both sides when wide and one side below the threshold', () => {
    expect(paneLayout(CQL_DUAL_MIN)).toBe('dual')
    expect(paneLayout(CQL_DUAL_MIN - 1)).toBe('single')
  })

  it('opens on the readable side with the code folded when cqlView is readable', async () => {
    const preferences: PreferencesPort = {
      current: () => ({ ...DEFAULT_PREFERENCES, cqlView: 'readable' }),
      update: () => undefined,
      onChange: () => () => undefined,
    }
    await renderField({ preferences })
    expect(screen.getByTestId('f-editor')).toHaveAttribute('data-folded', 'source')
  })

  it('folds one side at a time', async () => {
    const user = userEvent.setup()
    await renderField()
    const editor = screen.getByTestId('f-editor')
    expect(editor).toHaveAttribute('data-layout', 'dual') // jsdom measures 800 px
    await user.click(screen.getByTestId('f-fold-readable'))
    expect(editor).toHaveAttribute('data-folded', 'readable')
    await user.click(screen.getByTestId('f-fold-source'))
    // Folding the last open side opens the other one.
    expect(editor).toHaveAttribute('data-folded', 'source')
    expect(screen.queryByTestId('f')).not.toBeInTheDocument()
  })

  it('inserts a function at the cursor with its first argument selected', async () => {
    const user = userEvent.setup()
    const field = await renderField({ initial: '1 + 2' })
    await user.click(screen.getByTestId('f-edit'))
    selectCql(screen.getByTestId('f'), 1)
    await user.click(screen.getByTestId('f-insert'))
    await user.click(screen.getByTestId('f-insert-function-Round'))
    expect(field.value()).toBe('1 Round(value, precision) + 2')
  })

  it('completes a quoted name and a function as you type', async () => {
    const user = userEvent.setup()
    const field = await renderField()
    typeCql(screen.getByTestId('f'), 'AgeInM')
    expect(screen.getByTestId('f-complete')).toHaveTextContent('age in months')
    await user.keyboard('{Enter}')
    expect(field.value()).toBe('AgeInMonths()')
    expect(screen.getByTestId('f-display')).toHaveTextContent('age in months')
  })

  it('reads a table call by its title', async () => {
    await renderField({ initial: `DMN('dose', "weight")` })
    // The table's title, then the other arguments; the chip has an About button like a call.
    const display = screen.getByTestId('f-display')
    expect(display.querySelector('[data-table="dose"]')).toHaveTextContent(/^Paracetamol dose$/)
    expect(display).toHaveTextContent(/^Paracetamol dosei\(weight/)
  })
})

describe('history and cancel', () => {
  it('undoes a burst of typing in one step, and an insertion in another', async () => {
    const user = userEvent.setup()
    const field = await renderField()
    typeCql(screen.getByTestId('f'), '1 + ')
    await user.click(screen.getByTestId('f-insert'))
    await user.click(screen.getByTestId('f-insert-function-Today'))
    expect(field.value()).toBe('1 + Today()')
    await user.click(screen.getByTestId('f-undo'))
    expect(field.value()).toBe('1 + ')
    await user.click(screen.getByTestId('f-undo'))
    expect(field.value()).toBe('')
    expect(screen.getByTestId('f-undo')).toBeDisabled()
    await user.click(screen.getByTestId('f-redo'))
    expect(field.value()).toBe('1 + ')
  })

  it('takes Ctrl+Z in the field', async () => {
    const user = userEvent.setup()
    const field = await renderField({ initial: '1' })
    await user.click(screen.getByTestId('f-edit'))
    typeCql(screen.getByTestId('f'), ' + 2')
    expect(field.value()).toBe('1 + 2')
    await user.keyboard('{Control>}z{/Control}')
    expect(field.value()).toBe('1')
    await user.keyboard('{Control>}{Shift>}Z{/Shift}{/Control}')
    expect(field.value()).toBe('1 + 2')
  })

  it('cancels back to the text the editor opened with', async () => {
    const user = userEvent.setup()
    const field = await renderField({ initial: '"weight" > 3' })
    await user.click(screen.getByTestId('f-edit'))
    clearCql(screen.getByTestId('f'))
    typeCql(screen.getByTestId('f'), 'oops')
    await user.click(screen.getByTestId('f-cancel'))
    expect(field.value()).toBe('"weight" > 3')
    expect(screen.queryByTestId('f')).not.toBeInTheDocument()
  })
})

describe('references', () => {
  it('searches only while typing, and removes a finished reference whole', async () => {
    const user = userEvent.setup()
    const field = await renderField()
    const input = screen.getByTestId('f')
    typeCql(input, '1 + "zz')
    expect(screen.getByTestId('f-complete')).toHaveTextContent(
      'Nothing matches in Inputs and calculated',
    )
    // A click ends the search.
    fireEvent.mouseDown(input)
    expect(screen.queryByTestId('f-complete')).not.toBeInTheDocument()
    typeCql(input, '"')
    expect(field.value()).toBe('1 + "zz"')
    // Moving the cursor ends typing: Backspace then takes the whole reference.
    selectCql(input, 8)
    await user.keyboard('{Backspace}')
    expect(field.value()).toBe('1 + ')
  })
})

describe('helpers', () => {
  const ctx = {
    project: seed(),
    names: new Map([['weight', { code: 'weight', label: 'Weight', source: 'concept' as const }]]),
    params: [{ name: 'limit', label: 'Upper limit' }],
    testId: 't',
  }

  it('offers the static functions, and their arguments from the capability statements', () => {
    expect(completionAt('Outp', 4, ctx)?.items.map((i) => i.key)).toContain('OutputOption')
    expect(completionAt('Outp', 4, ctx)?.items.map((i) => i.key)).toContain('OutputStrategy')
    // Output() was renamed OutputStrategy() (no alias): not a function any more
    expect(completionAt('Outp', 4, ctx)?.items.map((i) => i.key)).not.toContain('Output')
    expect(completionAt('HasCap', 6, ctx)?.items[0]).toMatchObject({
      key: 'HasCapability',
      insert: 'HasCapability(name)',
    })
    const args = {
      ...ctx,
      staticArgs: { capabilities: ['patient', 'custom'], options: ['app_id'] },
    }
    expect(completionAt("HasCapability('pa", 17, args)).toMatchObject({
      kind: 'function',
      from: 15,
      items: [{ key: 'patient', insert: "patient'" }],
    })
    // what the feature or context means, from @tricc/lang texts/en.json
    expect(completionAt("HasCapability('pa", 17, args)?.items[0]?.detail).toMatch(
      /^The patient's record/,
    )
    expect(completionAt("OutputOption('", 14, args)?.items.map((i) => i.key)).toEqual(['app_id'])
  })

  it('completes names, settings, tables and functions', () => {
    expect(completionAt('"wei', 4, ctx)).toMatchObject({
      kind: 'name',
      from: 1,
      items: [{ insert: 'weight"' }],
    })
    const many = {
      ...ctx,
      names: new Map(
        [
          { code: 'page_count', label: 'Pages' },
          { code: 'dosage', label: 'Dosage' },
          { code: 'CHE.B23.DE46', label: 'Fever' },
          { code: 'age', label: 'Age in years' },
        ].map((n) => [n.code, { ...n, source: 'concept' as const }]),
      ),
    }
    // The code is searched as well as the label, and a code match ranks first.
    expect(completionAt('"age', 4, many)?.items.map((i) => i.key)).toEqual([
      'age',
      'page_count',
      'dosage',
    ])
    expect(completionAt('"de46', 5, many)?.items.map((i) => i.key)).toEqual(['CHE.B23.DE46'])
    expect(completionAt('{{li', 4, ctx)).toMatchObject({
      kind: 'param',
      items: [{ insert: 'limit}}' }],
    })
    expect(completionAt("DMN('d", 6, ctx)).toMatchObject({
      kind: 'table',
      items: [{ insert: "dose'" }],
    })
    expect(completionAt("'Ro", 3, ctx)).toBeUndefined()
    const blocked = completionAt('GetPat', 6, { ...ctx, inBlock: true })
    expect(blocked?.items[0]).toMatchObject({
      key: 'GetPatientValue',
      disabled: expect.any(String),
    })
  })

  it('finds the function call and argument at the cursor', () => {
    expect(functionCallAt('Round(1, ', 9)).toMatchObject({
      name: 'Round',
      arg: 1,
      params: ['value', 'precision'],
    })
    expect(functionCallAt("DMN('dose', ", 12)).toBeUndefined()
  })

  it('offers inputs and calculated values together by default, prefilled by scope', () => {
    const names = new Map([
      ['q', { code: 'q', label: 'Cough', source: 'question' as const, kind: 'input' as const }],
      [
        'p',
        {
          code: 'p',
          label: 'Cough last visit',
          source: 'retrieval' as const,
          kind: 'prefilled' as const,
        },
      ],
      [
        'c',
        {
          code: 'c',
          label: 'Cough score',
          source: 'concept' as const,
          kind: 'calculated' as const,
        },
      ],
    ])
    const at = (scope?: 'all' | 'prefilled') =>
      completionAt('"cou', 4, { ...ctx, names, scope })?.items.map((i) => i.key)
    expect(at()).toEqual(['q', 'c'])
    expect(at('prefilled')).toEqual(['p'])
    expect(at('all')).toEqual(['q', 'p', 'c'])
    // A calculated value says so beside its code.
    expect(completionAt('"cou', 4, { ...ctx, names })?.items[1]?.detail).toBe('c · calculated')
    // Typing inside a reference replaces it up to its closing quote.
    expect(completionAt('"cou" > 1', 4, { ...ctx, names })).toMatchObject({ from: 1, to: 5 })
  })

  it('finds a whole reference beside the cursor', () => {
    expect(referenceAround('1 + "w" > 2', 7, 'before')).toEqual([4, 7])
    expect(referenceAround('1 + "w" > 2', 4, 'after')).toEqual([4, 7])
    expect(referenceAround('1 + "w', 5, 'before')).toBeUndefined()
  })

  it('places the cursor after an undo', () => {
    expect(changedEnd('1 + Today()', '1 + ')).toBe(4)
    expect(changedEnd('ab', 'aXb')).toBe(2)
  })

  it('words a syntax error for an author', () => {
    const raw = `extraneous input '"CHE.B23.DE46"' expecting <EOF>`
    expect(syntaxMessage('"a" = 1 "CHE.B23.DE46"', [8, 22], raw, 'column 9')).toBe(
      'Error in CQL syntax near "CHE.B23.DE46" (column 9). Is an operator such as and / or missing before it?',
    )
    expect(syntaxMessage('Round(1', [7, 7], "missing ')' at '<EOF>'", 'column 8')).toBe(
      'Error in CQL syntax: a bracket is not closed (column 8).',
    )
    expect(syntaxMessage('"a" = ', [6, 6], 'mismatched input', 'column 7')).toBe(
      'Error in CQL syntax: the expression is not finished (column 7).',
    )
  })

  it('maps a parser position to a range', () => {
    expect(offsetRange('a\n"w" union "x"', 2, 4)).toEqual([6, 11])
  })
})
