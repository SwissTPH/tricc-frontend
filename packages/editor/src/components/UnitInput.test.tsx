import { beforeEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UnitInput } from './UnitInput.js'

/** Concept, question and column units in UCUM (decision-table-quantities). */

function Field({ initial, check = true }: { initial: string; check?: boolean }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <UnitInput testId="u" value={value} check={check} onChange={setValue} />
      <output data-testid="saved">{value}</output>
    </>
  )
}

beforeEach(cleanup)

describe('UnitInput', () => {
  it('warns on a unit that is not UCUM and applies a suggestion', async () => {
    const user = userEvent.setup()
    render(<Field initial="Kg" />)
    expect(screen.getByTestId('u-warning')).toHaveTextContent('not a UCUM unit')
    await user.click(screen.getByTestId('u-suggestion-kg'))
    expect(screen.getByTestId('u')).toHaveValue('kilogram')
    expect(screen.getByTestId('u-code')).toHaveTextContent('kg')
    expect(screen.queryByTestId('u-warning')).toBeNull()
  })

  it('searches units by name and fills in the code picked', async () => {
    const user = userEvent.setup()
    render(<Field initial="" />)
    await user.type(screen.getByTestId('u'), 'months')
    expect(screen.getByTestId('u-list').firstElementChild).toHaveTextContent('month')
    expect(screen.getByTestId('saved')).toHaveTextContent('')
    await user.click(screen.getByTestId('u-option-mo'))
    // The field shows the name picked, with its code beside it; the code is saved.
    expect(screen.getByTestId('u')).toHaveValue('month')
    expect(screen.getByTestId('u')).toHaveAttribute('data-value', 'mo')
    expect(screen.getByTestId('u-code')).toHaveTextContent('mo')
    expect(screen.getByTestId('saved')).toHaveTextContent('mo')
    expect(screen.queryByTestId('u-list')).toBeNull()
  })

  it('on Enter, picks the best unit for a word and keeps a valid code typed in full', async () => {
    const user = userEvent.setup()
    render(<Field initial="" />)
    const field = screen.getByTestId('u')
    await user.type(field, 'millilitre{Enter}')
    expect(screen.getByTestId('saved')).toHaveTextContent('mL')
    await user.clear(field)
    await user.type(field, 'mg/kg/d{Enter}')
    expect(screen.getByTestId('saved')).toHaveTextContent('mg/kg/d')
    await user.clear(field)
    await user.type(field, 'celsius{Enter}')
    expect(screen.getByTestId('saved')).toHaveTextContent('Cel')
  })

  it('keeps what was typed on leaving the field, and does not check when told not to', async () => {
    const user = userEvent.setup()
    render(<Field initial="" check={false} />)
    await user.type(screen.getByTestId('u'), 'month')
    await user.tab()
    expect(screen.getByTestId('saved')).toHaveTextContent('month')
    // Not a UCUM code: shown as typed, with no code beside it.
    expect(screen.getByTestId('u')).toHaveValue('month')
    expect(screen.queryByTestId('u-code')).toBeNull()
    expect(screen.queryByTestId('u-warning')).toBeNull()
  })
})
