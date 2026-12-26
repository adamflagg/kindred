/**
 * The Sessions page's "N review" number: the pending requests that session's Requests tab lists, and the way in.
 * PocketBase is a small fake that answers from rows, so the numbers come from the reads the page really makes.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CHIP_SHAPES } from '../kit/chipLooks'
import { invalidateBunkingQueries } from '../utils/queryInvalidation'
import { invalidateRequestQueries } from '../utils/queryKeys'

const session = (id: string, cm_id: number, name: string, session_type: string, parent_id = 0) => ({
  id,
  cm_id,
  name,
  session_type,
  parent_id,
  year: 2026,
  start_date: '2026-07-12 00:00:00.000Z',
  end_date: '2026-08-01 00:00:00.000Z',
  retired_at: '',
})
const running = {
  ...session('s1', 1000001, 'Session 1', 'main'),
  start_date: '2026-06-20 00:00:00.000Z',
  end_date: '2026-07-10 00:00:00.000Z',
}
const s2 = session('s2', 1000002, 'Session 2', 'main')
const s2a = session('s2a', 1000003, 'Session 2a', 'embedded', 1000002)
const ag = session('ag', 1000004, 'All-Gender 2', 'ag', 1000002)
const cancelledAg = session('ag0', 1000005, 'All-Gender 2 (9th)', 'ag', 1000002)

interface Request {
  session_id: number
  status: string
  merged_into: string
}
const pending = (session_id: number): Request => ({
  session_id,
  status: 'pending',
  merged_into: '',
})

const state = vi.hoisted(() => ({
  requests: [] as unknown[],
  attendees: [] as unknown[],
  user: {} as Record<string, unknown>,
  countReads: 0,
}))

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter = '' }: { filter?: string } = {}) => {
        if (name === 'camp_sessions') {
          const types = [...filter.matchAll(/session_type = "(\w+)"/g)].map((m) => m[1])
          return Promise.resolve(
            [running, s2, s2a, ag, cancelledAg].filter(
              (s) =>
                (types.length === 0 || types.includes(s.session_type)) &&
                (!filter.includes('parent_id') || filter.includes(`parent_id = ${s.parent_id} `))
            )
          )
        }
        // The cancelled all-gender session has no cabins planned, so the Requests tab leaves it out.
        if (name === 'bunk_plans') {
          return Promise.resolve(
            ['s2', 's2a', 'ag']
              .filter((id) => filter.includes(`"${id}"`))
              .map((id) => ({ id: `bp-${id}`, session: id, expand: { bunk: { gender: 'F' } } }))
          )
        }
        if (name === 'attendees') {
          return Promise.resolve(
            (state.attendees as Array<{ session: string }>).filter((a) =>
              filter.includes(`"${a.session}"`)
            )
          )
        }
        return Promise.resolve([])
      },
      getList: (_page: number, _size: number, { filter }: { filter: string }) => {
        state.countReads += 1
        const ids = [...filter.matchAll(/session_id = (\d+)/g)].map((m) => Number(m[1]))
        const status = /status = ["'](\w+)["']/.exec(filter)?.[1]
        const rows = (state.requests as Request[]).filter(
          (r) =>
            ids.includes(r.session_id) &&
            (status === undefined || r.status === status) &&
            (r.merged_into === '' || !filter.includes('merged_into = ""'))
        )
        return Promise.resolve({ items: [], totalItems: rows.length })
      },
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: state.user, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import SessionList from './SessionList'

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{`${pathname}${search}`}</div>
}

let client: QueryClient
function renderList(at = '/summer/sessions') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/summer/sessions" element={<SessionList />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}
const row = async (name: string) =>
  (await screen.findByRole('heading', { name, level: 3 })).closest('a')!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-01T12:00:00Z') })
  state.user = { id: 'u1', cached_permissions: ['bunking.manage'] }
  state.countReads = 0
  state.attendees = []
  state.requests = [
    pending(1000001),
    pending(1000002),
    pending(1000002),
    { session_id: 1000002, status: 'resolved', merged_into: '' },
    { session_id: 1000002, status: 'declined', merged_into: '' },
    { session_id: 1000002, status: 'pending', merged_into: 'kept' },
    pending(1000003),
    pending(1000004),
    pending(1000005),
  ]
  return () => vi.useRealTimers()
})

describe("SessionList's pills at the end of a row", () => {
  it('draws the review number and the campers without a cabin at the roomier row size', async () => {
    state.attendees = [
      { id: 'a1', session: 's2', person: 'p1', expand: { person: { gender: 'F' } } },
    ]
    renderList()
    const session = within(await row('Session 2'))
    const review = await session.findByText('3 review')
    expect(review).toHaveClass(...CHIP_SHAPES.row.split(' '))
    expect(review.previousElementSibling).toHaveTextContent(/^1$/)
    expect(review.previousElementSibling).toHaveClass(...CHIP_SHAPES.row.split(' '))
  })
})

describe("SessionList's review number", () => {
  it("counts the session's pending requests: all-gender ones in, merged ones and other sessions' out", async () => {
    renderList()
    expect(await within(await row('Session 2')).findByText('3 review')).toBeInTheDocument()
    expect(await within(await row('Session 2a')).findByText('1 review')).toBeInTheDocument()
  })

  it('shows only on sessions that have not started', async () => {
    renderList()
    await screen.findByText('3 review')
    expect(within(await row('Session 1')).queryByText(/review/)).not.toBeInTheDocument()
  })

  it("opens that session's Requests tab on Pending, in the season on screen", async () => {
    renderList('/summer/sessions?year=2026')
    fireEvent.click(await screen.findByText('3 review'))
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/summer/session/2/requests?status=pending&year=2026'
    )
  })

  it('leaves the rest of the row opening the board', async () => {
    renderList()
    await screen.findByText('3 review')
    fireEvent.click(await row('Session 2'))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/summer\/session\/2$/)
  })

  it('counts again when a request changes', async () => {
    renderList()
    await screen.findByText('3 review')
    state.requests = (state.requests as Request[]).filter((r) => r.session_id !== 1000004)
    act(() => invalidateRequestQueries(client))
    await waitFor(() => expect(screen.getByText('2 review')).toBeInTheDocument())
  })

  // The Requests tab is hidden from them, so there is nothing to open.
  it('is not shown, or read, for people who cannot manage bunking', async () => {
    state.user = { id: 'u2', cached_permissions: [] }
    renderList()
    await within(await row('Session 2')).findByText('ret')
    expect(screen.queryByText(/review/)).not.toBeInTheDocument()
    expect(state.countReads).toBe(0)
  })
})

describe("SessionList's camper counts", () => {
  const camper = (n: number) => ({ id: `a${n}`, session: 's2', person: `p${n}`, expand: {} })

  it('are read again when Refresh Bunking finishes with the page open', async () => {
    state.attendees = [camper(1), camper(2)]
    renderList()
    const card = await row('Session 2')
    expect((await within(card).findAllByText('/2')).length).toBeGreaterThan(0)

    state.attendees = [camper(1), camper(2), camper(3)]
    act(() => invalidateBunkingQueries(client))
    await waitFor(() => expect(within(card).getAllByText('/3').length).toBeGreaterThan(0))
  })
})
