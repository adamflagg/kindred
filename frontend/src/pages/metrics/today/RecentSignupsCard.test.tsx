/** The names on Today's Newly enrolled card. Fictional names only. */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'

import { RecentSignupsCard } from './RecentSignupsCard'

it.each([
  ['a nickname in place of the first name', 'Teddy', 'Teddy Winterbourne'],
  [
    'the last name once when it was typed into the nickname',
    'Teddy Winterbourne',
    'Teddy Winterbourne',
  ],
  [
    'the first name as it is stored when the nickname only repeats it',
    'theodore',
    'Theodore Winterbourne',
  ],
  ['a nickname that is the last name', 'Winterbourne', 'Winterbourne Winterbourne'],
  ['the first name without a nickname', null, 'Theodore Winterbourne'],
])('shows %s', (_what, preferred_name, shown) => {
  const line = {
    person_id: 1,
    first_name: 'Theodore',
    last_name: 'Winterbourne',
    preferred_name,
    day: '2026-12-01',
    sessions: ['Session 2'],
    is_new: false,
    is_second: false,
  }
  render(
    <MemoryRouter>
      <RecentSignupsCard
        note={undefined}
        data={{ lines: [line], more: 0 } as never}
        onViewAll={() => undefined}
      />
    </MemoryRouter>
  )
  expect(screen.getByRole('link', { name: shown })).toBeInTheDocument()
})
