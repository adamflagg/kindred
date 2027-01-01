/**
 * When the ticks of the session picker count (owner, 2027-01-01): the list closes, or nothing was clicked in the open
 * one for 3 seconds. Counted here at both ends, through the real provider, tabs and picker: what the address gets, and
 * what a page asks the server for. The same set never loads twice, and a late answer never replaces a newer pick's.
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import MetricsTypeTabs from '../components/metrics/MetricsTypeTabs'
import { useDay1 } from '../hooks/useDay1'
import { useMetricsSession } from '../hooks/useMetricsSession'
import { CurrentYearContext } from '../hooks/useCurrentYear'
import { MetricsSessionProvider } from './MetricsSessionContext'

const fetchWithAuth = vi.fn()
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthLoading: false }),
}))
vi.mock('./AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))
vi.mock('../hooks/useSeasonHasRows', () => ({
  useSeasonHasRows: () => ({ hasRows: true, isLoading: false }),
}))
vi.mock('../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
vi.mock('../hooks/useMetricsSessions', () => {
  const session = (cm_id: number, name: string, start: string, end: string, retired = '') => ({
    cm_id,
    name,
    session_type: 'main',
    start_date: start,
    end_date: end,
    retired_at: retired,
  })
  const data = [
    session(1001, 'Session 1', '2026-06-08', '2026-06-18'),
    session(1002, 'Session 2', '2026-06-20', '2026-07-10'),
    session(1003, 'Session 3', '2026-07-12', '2026-07-25'),
    session(1009, 'Session 9', '2026-07-27', '2026-08-05', '2026-09-01'),
  ]
  return { useMetricsSessions: () => ({ data, isLoading: false }) }
})

/** Every address the page had, one per change, the same one again included. */
const addresses: string[] = []
/** A page that reads the pick as the real ones do, and prints the answer it stands on. */
function Page() {
  const { filterOptions } = useMetricsSession()
  const location = useLocation()
  useEffect(() => {
    addresses.push(`${location.pathname}${location.search}`)
  }, [location])
  const { data } = useDay1(2026, filterOptions.sessionTypes, filterOptions)
  return <output>{(data as unknown as { words: string } | undefined)?.words ?? ''}</output>
}
function App() {
  const [year, setYear] = useState(2026)
  return (
    <CurrentYearContext
      value={{
        currentYear: year,
        setCurrentYear: setYear,
        availableYears: [2026, 2025],
        isTransitioning: false,
        isYearReady: true,
      }}
    >
      <button onClick={() => setYear(2025)}>last season</button>
      <MetricsSessionProvider>
        <MetricsTypeTabs />
        <Page />
      </MetricsSessionProvider>
    </CurrentYearContext>
  )
}

const DAY1 = '/analytics/registration/day1'
const OVERVIEW = '/analytics/registration'
function open(entries = [`${DAY1}?session=1001`]) {
  const router = createMemoryRouter([{ path: '*', element: <App /> }], {
    initialEntries: entries,
  })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}
/** The sessions one request named. */
const askedFor = (url: unknown) =>
  new URL(String(url), 'http://localhost').searchParams.getAll('session_cm_id').join(',')
const asked = () => fetchWithAuth.mock.calls.map(([url]) => askedFor(url))
const button = () => screen.getByRole('button', { name: /^Sessions/, hidden: true })
const row = (name: string) => screen.getByRole('option', { name: new RegExp(`^.?${name}`) })
const shown = () => screen.getByRole('status', { hidden: true }).textContent
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms))
let user = userEvent.setup()

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
  addresses.length = 0
  fetchWithAuth.mockReset()
  fetchWithAuth.mockImplementation(async (url: unknown) => ({
    ok: true,
    json: async () => ({ words: askedFor(url) }),
  }))
})
afterEach(() => {
  vi.useRealTimers()
})

async function start() {
  const router = open()
  await waitFor(() => expect(shown()).toBe('1001'))
  await user.click(button())
  return router
}
const ONE = `${DAY1}?session=1001`
const TWO = `${DAY1}?session=1001%2C1003`

describe("when the session picker's ticks count", () => {
  it('after a pause of 3 seconds: one change of the address, one request, the list still open', async () => {
    await start()
    await user.click(row('Session 3'))
    await wait(2500)
    expect(asked()).toEqual(['1001'])
    await wait(700)
    await waitFor(() => expect(shown()).toBe('1001,1003'))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    // Closed right after: nothing more, in the address or to the server
    await user.click(document.body)
    await wait(5000)
    expect(addresses).toEqual([ONE, TWO])
    expect(asked()).toEqual(['1001', '1001,1003'])
  })

  it('when the list closes inside the pause: once', async () => {
    await start()
    await user.click(row('Session 3'))
    await user.click(document.body)
    await wait(5000)
    expect(addresses).toEqual([ONE, TWO])
    expect(asked()).toEqual(['1001', '1001,1003'])
  })

  it('never for the same set: opened and closed, or ticked and unticked', async () => {
    await start()
    await user.click(document.body)
    await user.click(button())
    await user.click(row('Session 3'))
    await user.click(row('Session 3'))
    await wait(5000)
    await user.click(document.body)
    await wait(5000)
    expect(addresses).toEqual([ONE])
    expect(asked()).toEqual(['1001'])
  })

  it('a set ticked in another order is the same one', async () => {
    await start()
    await user.click(row('Session 3'))
    await wait(3200)
    await user.click(row('Session 1'))
    await user.click(row('Session 3'))
    await user.click(row('Session 3'))
    await user.click(row('Session 1'))
    await wait(3200)
    expect(addresses).toEqual([ONE, TWO])
    expect(asked()).toEqual(['1001', '1001,1003'])
  })

  it('the newer pick wins over one still loading', async () => {
    const late: Array<() => void> = []
    await start()
    fetchWithAuth.mockImplementation(
      (url: unknown) =>
        new Promise((resolve) => {
          late.push(() => resolve({ ok: true, json: async () => ({ words: askedFor(url) }) }))
        })
    )
    await user.click(row('Session 3'))
    await wait(3200)
    await user.click(row('Session 1'))
    await wait(3200)
    await waitFor(() => expect(asked()).toEqual(['1001', '1001,1003', '1003']))
    late[1]?.()
    await wait(50)
    expect(shown()).toBe('1003')
    late[0]?.()
    await wait(50)
    expect(shown()).toBe('1003')
  })

  // A season change can leave every session of a group picked one by one: the same ticks as the group, another pick
  it('a click on a heading off and on goes from all its sessions to the group, once', async () => {
    open([`${DAY1}?session=1001,1002,1003`])
    await user.click(button())
    expect(addresses).toHaveLength(1)
    await user.click(row('At Camp'))
    await user.click(row('At Camp'))
    await wait(3200)
    expect(addresses.slice(1)).toEqual([DAY1])
    await user.click(row('At Camp'))
    await user.click(row('At Camp'))
    await wait(3200)
    await user.click(document.body)
    expect(addresses.slice(1)).toEqual([DAY1])
  })

  it('keeps the row of a session CampMinder dropped after its tick is read away, to tick it again', async () => {
    const both = `${DAY1}?session=1001%2C1009`
    open([both])
    await user.click(button())
    await user.click(row('Session 9'))
    await wait(3200)
    expect(addresses).toEqual([both, ONE])
    await user.click(row('Session 9'))
    await wait(3200)
    expect(addresses).toEqual([both, ONE, both])
  })

  it('leaving the page ends the pause', async () => {
    const router = open([`${OVERVIEW}?session=1001`, `${DAY1}?session=1001`])
    await waitFor(() => expect(shown()).toBe('1001'))
    await user.click(button())
    await user.click(row('Session 3'))
    await act(async () => router.navigate(-1))
    await wait(5000)
    expect(addresses).toEqual([ONE, `${OVERVIEW}?session=1001`])
    expect(asked()).toEqual(['1001'])
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('changing the season ends the pause', async () => {
    await start()
    await user.click(row('Session 3'))
    act(() => screen.getByText('last season').click())
    await wait(5000)
    expect(addresses).toEqual([ONE])
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
