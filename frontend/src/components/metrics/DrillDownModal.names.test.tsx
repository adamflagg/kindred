/** How a camper list prints a name: cut before the R of a returning camper, and no nickname that repeats the first name. */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { KIT_CUT } from '../../kit/tokens'
import { DrillDownModal } from './DrillDownModal'

const state = vi.hoisted(() => ({ names: {}, csv: '' }))
vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({
    data: [
      {
        person_id: 1,
        grade: 6,
        session_name: 'Session 2',
        session_type: 'main',
        session_cm_id: 1001,
        status: 'enrolled',
        is_returning: true,
        ...state.names,
      },
    ],
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../utils/csvExport', async (original) => ({
  ...(await original<object>()),
  downloadCsv: (csv: string) => {
    state.csv = csv
  },
}))

const open = (first_name: string, last_name: string, preferred_name?: string) => {
  state.names = { first_name, last_name, ...(preferred_name && { preferred_name }) }
  render(
    <DrillDownModal
      year={2027}
      filter={{ type: 'status', value: 'enrolled', label: 'Returning' }}
      onClose={vi.fn()}
    />,
    { wrapper: MemoryRouter }
  )
}

beforeEach(() => {
  state.csv = ''
})

it('cuts the name alone, with the R beside it and the whole name in the title', () => {
  open('Maximiliana', 'Featherstonehaugh-Wickersham')
  const name = screen.getByText('Maximiliana Featherstonehaugh-Wickersham')
  expect(name).toHaveClass(...KIT_CUT.split(' '))
  const mark = screen.getByText('R')
  expect(name).not.toContainElement(mark)
  // Nothing around the R may cut it: the row of name and mark is a flex line whose name gives way.
  expect(mark.parentElement).toHaveClass('flex')
  expect(name.closest('a')).toHaveClass('min-w-0')
  expect(name.closest('td')).toHaveAttribute('title', 'Maximiliana Featherstonehaugh-Wickersham')
})

it('finds a camper by a name copied from a camper list, quotes and all', () => {
  open('Theodore', 'Winterbourne', 'Teddy')
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Theodore "Teddy" Winterbourne' },
  })
  expect(screen.getByRole('link')).toHaveTextContent('Teddy Winterbourne')
})

it.each([
  [
    'the nickname in place of the first name',
    'Theodore',
    'Winterbourne',
    'Teddy',
    'Teddy Winterbourne',
  ],
  ['a nickname that is the last name, like any other', 'Bruno', 'Rook', 'Rook', 'Rook Rook'],
  ['the first name with its own capitals', 'LeAnn', 'Rook', 'leann', 'LeAnn Rook'],
  ['no quotes round a nickname', 'Kenji', 'Ugarte', '"KJ"', 'KJ Ugarte'],
])('prints %s, in the list and in the file', (_label, first, last, preferred, shown) => {
  open(first, last, preferred)
  expect(screen.getByRole('link')).toHaveTextContent(shown)
  expect(screen.getByRole('link').closest('td')).toHaveAttribute('title', shown)
  fireEvent.click(screen.getByRole('button', { name: /csv/i }))
  expect(state.csv).toContain(`1,${shown},`)
})
