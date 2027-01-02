/** The Sessions page's "N review" number and Pre-Check link here with ?status=pending: the list then holds every request
 * they counted. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

const asked = vi.hoisted((): { filters: string[] } => ({ filters: [] }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter = '' }: { filter?: string } = {}) => {
        if (name === 'bunk_requests') asked.filters.push(filter)
        return Promise.resolve([])
      },
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))

import RequestReviewPanel from './RequestReviewPanel'

const KEY = 'kindred-requests-filters-1000002-2026'
const REMEMBERED = {
  requestTypes: ['not_bunk_with'],
  statuses: ['resolved'],
  searchQuery: 'voss',
}
const Search = () => <div data-testid="search">{useLocation().search}</div>
const PreCheckLink = () => {
  const navigate = useNavigate()
  return <button onClick={() => void navigate('?status=pending&year=2026')}>Open Pending</button>
}

let stored: Map<string, string>
function open(at: string) {
  const page = (sessionId: number, year: number) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <RequestReviewPanel sessionId={sessionId} year={year} />
        <Search />
        <PreCheckLink />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const client = new QueryClient()
  const { rerender } = render(page(1000002, 2026))
  /** The tab stays on the page while the season or session under it changes. */
  return (sessionId: number, year: number) => rerender(page(sessionId, year))
}

beforeEach(() => {
  asked.filters = []
  // The suite's localStorage is a stub that keeps nothing.
  stored = new Map([[KEY, JSON.stringify({ filters: REMEMBERED })]])
  vi.mocked(localStorage.getItem).mockImplementation((key) => stored.get(key) ?? null)
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value))
  return () => {
    vi.mocked(localStorage.getItem).mockReset()
    vi.mocked(localStorage.setItem).mockReset()
  }
})

it('opens on Pending alone, whatever the session was last filtered to, and keeps it for next time', async () => {
  open('/summer/session/2/requests?status=pending&year=2026')
  await waitFor(() => expect(asked.filters).not.toEqual([]))
  expect(asked.filters.every((f) => f.endsWith("&& (status = 'pending')"))).toBe(true)
  expect(screen.getByPlaceholderText(/search/i)).toHaveValue('')
  expect(JSON.parse(stored.get(KEY)!)).toEqual({
    filters: { requestTypes: [], statuses: ['pending'], searchQuery: '' },
  })
  // Gone from the address, so a reload keeps the filters picked since; the season stays.
  await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/^\?year=2026$/))
})

it('opens on Pending from Pre-Check too, when the tab was open before with other filters', async () => {
  open('/summer/session/2/requests?year=2026')
  await waitFor(() => expect(screen.getByPlaceholderText(/search/i)).toHaveValue('voss'))
  asked.filters = []

  fireEvent.click(screen.getByRole('button', { name: 'Open Pending' }))
  await waitFor(() => expect(asked.filters.at(-1)).toMatch(/&& \(status = 'pending'\)$/))
  expect(screen.getByPlaceholderText(/search/i)).toHaveValue('')
  await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/^\?year=2026$/))
})

it('opens on the filters last used when it is reached any other way', async () => {
  open('/summer/session/2/requests?year=2026')
  await waitFor(() => expect(asked.filters).not.toEqual([]))
  expect(asked.filters[0]).toContain("(status = 'resolved') && (request_type = 'not_bunk_with')")
  expect(screen.getByPlaceholderText(/search/i)).toHaveValue('voss')
})

// CampMinder uses a session's number again every season.
it.each([
  ['season', 1000002, 2027],
  ['session', 1000003, 2026],
])('keeps the filters and the search with their %s', async (_what, sessionId, year) => {
  const goTo = open('/summer/session/2/requests?year=2026')
  await waitFor(() => expect(asked.filters).not.toEqual([]))
  asked.filters = []

  goTo(sessionId, year)
  await waitFor(() => expect(asked.filters).not.toEqual([]))
  expect(asked.filters.at(-1)).toContain(`year = ${year}`)
  expect(asked.filters.at(-1)).toMatch(/&& \(status = 'pending'\)$/)
  expect(screen.getByPlaceholderText(/search/i)).toHaveValue('')

  goTo(1000002, 2026)
  await waitFor(() => expect(screen.getByPlaceholderText(/search/i)).toHaveValue('voss'))
  expect(JSON.parse(stored.get(KEY)!)).toEqual({ filters: REMEMBERED })
})
