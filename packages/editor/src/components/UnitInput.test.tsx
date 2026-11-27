import { beforeEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UnitInput } from './UnitInput.js'

/** Concept and question units in UCUM (decision-table-quantities phase 3). */

function Field({ initial, check = true }: { initial: string; check?: boolean }) {
  const [value, setValue] = useState(initial)
  return <UnitInput testId="u" value={value} check={check} onChange={setValue} />
}

beforeEach(cleanup)

describe('UnitInput', () => {
  it('warns on a unit that is not UCUM and applies a suggestion', async () => {
    const user = userEvent.setup()
    render(<Field initial="Kg" />)
    expect(screen.getByTestId('u-warning')).toHaveTextContent('not a UCUM unit')
    await user.click(screen.getByTestId('u-suggestion-kg'))
    expect(screen.getByTestId('u')).toHaveValue('kg')
    expect(screen.queryByTestId('u-warning')).toBeNull()
  })

  it('offers completions, and does not check when told not to', () => {
    render(<Field initial="mill" check={false} />)
    expect(screen.queryByTestId('u-warning')).toBeNull()
    const list = document.getElementById(screen.getByTestId('u').getAttribute('list')!)
    expect(list?.querySelectorAll('option').length).toBeGreaterThan(0)
  })
})
