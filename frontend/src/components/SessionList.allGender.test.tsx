import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'

const session = (id: string, cm_id: number, name: string, over: object = {}) => ({
  id,
  cm_id,
  name,
  session_type: 'main',
  year: 2026,
  start_date: '2026-06-20 00:00:00.000Z',
  end_date: '2026-07-10 00:00:00.000Z',
  retired_at: '',
  ...over,
})
const S2 = session('s2', 1000002, 'Session 2')
const S3 = session('s3', 1000003, 'Session 3')
const S4 = session('s4', 1000004, 'Session 4')
const AG2A = session('ag2a', 1000012, 'All-Gender 2 (5th & 6th)', { session_type: 'ag' })
const AG2B = session('ag2b', 1000022, 'All-Gender 2 (7th & 8th)', { session_type: 'ag' })
const AG4 = session('ag4', 1000014, 'All-Gender 4', { session_type: 'ag' })
const GROUPS: Record<number, unknown[]> = { [S2.cm_id]: [AG2A, AG2B], [S4.cm_id]: [AG4] }

const enrolled = (person: string, inSession: string, gender: string) => ({
  id: `${person}-${inSession}`,
  person,
  session: inSession,
  expand: { person: { gender, age: 10, years_at_camp: 1 } },
})
const ATTENDEES = [
  enrolled('p1', 's2', 'M'),
  enrolled('p2', 's2', 'F'),
  enrolled('p3', 's2', 'F'),
  enrolled('p4', 'ag2a', 'F'),
  enrolled('p5', 'ag2b', 'M'),
  // One camper with a row in the all-gender group and, read after it, one in the session.
  enrolled('p6', 'ag2b', 'F'),
  enrolled('p6', 's2', 'F'),
  enrolled('p7', 's3', 'M'),
  enrolled('p8', 's3', 'F'),
  enrolled('p9', 's4', 'M'),
]

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter = '' }: { filter?: string } = {}) => {
        if (name === 'camp_sessions') {
          const parent = /parent_id = (\d+)/.exec(filter)?.[1]
          return Promise.resolve(parent ? (GROUPS[Number(parent)] ?? []) : [S2, S3, S4])
        }
        return Promise.resolve(
          name === 'attendees' ? ATTENDEES.filter((a) => filter.includes(`"${a.session}"`)) : []
        )
      },
      getList: () => Promise.resolve({ totalItems: 0, items: [] }),
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import SessionList from './SessionList'

async function show() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <SessionList />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await screen.findAllByText('placed')
}

const figures = (name: string) => {
  const row = within(screen.getByRole('link', { name: new RegExp(name) }))
  return ['boys', 'girls', 'all-gender'].map(
    (area) => row.queryByTestId(`session-${area}`)?.textContent
  )
}

// Owner, 2026-12-27 (question 238, "icon"): the numbers of the session's board.
it('counts campers in the all-gender groups apart, not as boys or girls, each camper once', async () => {
  await show()
  expect(figures('Session 2')).toEqual(['1', '2', '3'])
})

it('has no third figure where the session has no all-gender group', async () => {
  await show()
  expect(figures('Session 3')).toEqual(['1', '1', undefined])
})

it('says 0 for an all-gender group nobody is in yet, as the board does', async () => {
  await show()
  expect(figures('Session 4')).toEqual(['1', '0', '0'])
})

it('explains the purple figure in the key', async () => {
  await show()
  const key = screen.getByText('Embedded').closest('.inline-flex')
  expect(key?.textContent).toBe('Full SessionEmbeddedAll-gender')
})

it('leaves the total number of campers as it is', async () => {
  await show()
  expect(screen.getByText(/^campers$/, { exact: false }).parentElement?.textContent).toBe(
    '9total campers'
  )
})
