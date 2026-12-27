import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'

const MAIN = {
  id: 's2',
  cm_id: 1000002,
  name: 'Session 2',
  session_type: 'main',
  year: 2026,
  start_date: '2026-06-20 00:00:00.000Z',
  end_date: '2026-07-10 00:00:00.000Z',
  retired_at: '',
}
const ALL_GENDER = { ...MAIN, id: 'ag2', cm_id: 1000012, session_type: 'ag', parent_id: 1000002 }

const enrolled = (id: string, person: string, session: string, gender: string) => ({
  id,
  person,
  session,
  expand: { person: { gender, age: 10, years_at_camp: 1 } },
})
const ROWS: Record<string, unknown[]> = {
  attendees: [
    enrolled('a1', 'p1', 's2', 'F'),
    enrolled('a2', 'p2', 's2', 'M'),
    // One camper, enrolled in the session and in its all-gender session, with a cabin in each.
    enrolled('a3', 'p3', 's2', 'F'),
    enrolled('a4', 'p3', 'ag2', 'F'),
  ],
  bunk_plans: [
    { id: 'bp1', session: 's2', bunk: 'g1', expand: { bunk: { gender: 'F' } } },
    // One all-gender cabin planned under both of the session's all-gender sessions.
    { id: 'bp2', session: 'ag2', bunk: 'ag', expand: { bunk: { gender: 'Mixed' } } },
    { id: 'bp3', session: 'ag3', bunk: 'ag', expand: { bunk: { gender: 'Mixed' } } },
  ],
  bunk_assignments: [
    { id: 'ba1', person: 'p1' },
    { id: 'ba2', person: 'p3' },
    { id: 'ba3', person: 'p3' },
  ],
}

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) =>
        Promise.resolve(
          name === 'camp_sessions'
            ? [options?.filter?.includes('parent_id') ? ALL_GENDER : MAIN]
            : (ROWS[name] ?? [])
        ),
      getList: () => Promise.resolve({ totalItems: 0, items: [] }),
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import SessionList from './SessionList'

// Owner, 2026-12-23 (#2942): a cabin plan is not a limit on a session, so a row says how many cabins there are
// and how many of the enrolled campers have one. No beds.
it('shows placed of enrolled and the number of cabins, each camper and cabin once', async () => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <SessionList />
      </MemoryRouter>
    </QueryClientProvider>
  )
  // The desktop columns and the mobile line, which CSS shows one at a time.
  const placed = await screen.findAllByText('placed')
  expect(placed.map((el) => el.parentElement?.textContent)).toEqual(['2/3placed', '2/3placed'])
  const cabins = screen.getAllByText('cabins')
  expect(cabins.map((el) => el.parentElement?.textContent)).toEqual(['2cabins', '2cabins'])
  expect(screen.queryByText('24')).not.toBeInTheDocument()
})
