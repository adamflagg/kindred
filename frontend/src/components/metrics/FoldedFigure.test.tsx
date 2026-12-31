import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'

import { setSessionNames } from '../../utils/sessionNameBook'
import { FoldedFigure } from './FoldedFigure'

afterEach(() => setSessionNames([]))

it('names the sessions a figure counts as staff did in their own season', async () => {
  const given = (year: number, short_name: string) => ({
    year,
    cm_id: 22,
    name: 'Session 2a',
    session_type: 'embedded',
    parent_id: 0,
    short_name,
    tiny_name: '',
  })
  setSessionNames([given(2027, 'Mini Two'), given(2028, 'Not this one')])
  const parts = [
    { name: '3 matched sessions', prior: 40, folded: false },
    { name: 'Session 2a', prior: 14, folded: true },
  ]
  render(
    <FoldedFigure parts={parts} year={2028} priorYear={2027}>
      54
    </FoldedFigure>
  )
  await userEvent.hover(screen.getByText('54'))
  expect(await screen.findByText(/^2027:/)).toBeInTheDocument()
  expect(document.body.textContent).toContain('3 matched sessions 40 \u00b7 Mini Two 14')
})
