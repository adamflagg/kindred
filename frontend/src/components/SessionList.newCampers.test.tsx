/** "N new / N ret" on the Sessions list: new = only the first year at camp, as Analytics counts it. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'

import SessionList from './SessionList'

vi.mock('../lib/pocketbase', () => {
  const session = {
    id: 's2',
    cm_id: 1000002,
    name: 'Session 2',
    session_type: 'main',
    year: 2026,
    start_date: '2026-06-20 00:00:00.000Z',
    end_date: '2026-07-10 00:00:00.000Z',
    retired_at: '',
  }
  // One first-year camper, one in the third year, and two with no years recorded (0 and none).
  const attendees = [1, 3, 0, undefined].map((years_at_camp, i) => ({
    id: `a${String(i)}`,
    person: `p${String(i)}`,
    session: 's2',
    expand: { person: { gender: 'F', age: 10, years_at_camp } },
  }))
  const rows = (name: string, filter: string) => {
    if (name === 'camp_sessions') return filter.includes('parent_id') ? [] : [session]
    return name === 'attendees' ? attendees : []
  }
  return {
    pb: {
      collection: (name: string) => ({
        getFullList: ({ filter = '' }: { filter?: string } = {}) =>
          Promise.resolve(rows(name, filter)),
        getList: () => Promise.resolve({ totalItems: 0, items: [] }),
      }),
    },
  }
})
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

it('counts a camper with no years recorded as returning', async () => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <SessionList />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const figure = (await screen.findAllByText('ret'))[0]!.parentElement
  expect(figure).toHaveTextContent('1new/3ret')
})
