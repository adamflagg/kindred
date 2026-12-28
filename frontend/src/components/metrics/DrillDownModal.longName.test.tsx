/** A long name is cut before the R of a returning camper, never the R (release check, 2026-12-23). */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'

import { KIT_CUT } from '../../kit/tokens'
import { DrillDownModal } from './DrillDownModal'

vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({
    data: [
      {
        person_id: 1,
        first_name: 'Christopher',
        last_name: 'Winterbourne-Ravenscroft',
        grade: 6,
        session_name: 'Session 2',
        session_type: 'main',
        session_cm_id: 1001,
        status: 'enrolled',
        is_returning: true,
      },
    ],
    isLoading: false,
    error: null,
  }),
}))

it('cuts the name alone, with the R beside it and the whole name in the title', () => {
  render(
    <DrillDownModal
      year={2027}
      filter={{ type: 'status', value: 'enrolled', label: 'Returning' }}
      onClose={vi.fn()}
    />,
    { wrapper: MemoryRouter }
  )
  const name = screen.getByText('Christopher Winterbourne-Ravenscroft')
  expect(name).toHaveClass(...KIT_CUT.split(' '))
  const mark = screen.getByText('R')
  expect(name).not.toContainElement(mark)
  // Nothing around the R may cut it: the row of name and mark is a flex line whose name gives way.
  expect(mark.parentElement).toHaveClass('flex')
  expect(name.closest('a')).toHaveClass('min-w-0')
  expect(name.closest('td')).toHaveAttribute('title', 'Christopher Winterbourne-Ravenscroft')
})
