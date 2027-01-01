/** Two seasons side by side where camp cancelled a session in one of them: what the page asks, and when it compares. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComparisonCancellationData } from './useComparisonCancellationData'
import { useComparisonRegistrationData } from './useComparisonRegistrationData'
import { useComparisonWaitlistData } from './useComparisonWaitlistData'

const fetchWithAuth = vi.fn<(url: string) => Promise<unknown>>()
vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthLoading: false }),
}))

const TASTE = { cm_id: 1000401, name: 'Taste of Camp', session_type: 'embedded', campers: null }
let told: Record<string, unknown>
let gate: Promise<void>
/** What the other season answers beside its total. */
let other: Record<string, unknown>
const asked = (path: string) =>
  fetchWithAuth.mock.calls
    .map(([url]) => new URL(url, 'http://kindred.test'))
    .filter((url) => url.pathname === `/api/metrics/${path}`)
    .map((url) => Object.fromEntries(url.searchParams))

beforeEach(() => {
  told = { this_year: [], prior: [], two_year: [], cancelled_seasons: [], nothing_left: false }
  gate = Promise.resolve()
  other = {}
  fetchWithAuth.mockReset().mockImplementation(async (url) => {
    const { pathname, searchParams } = new URL(url, 'http://kindred.test')
    if (pathname === '/api/metrics/not-compared') {
      await gate
      return { ok: true, json: () => Promise.resolve(told) }
    }
    const total = searchParams.has('beside')
      ? 1000
      : searchParams.get('year') === '2025'
        ? 1100
        : 950
    const answer = searchParams.get('year') === '2025' ? { total } : { total, ...other }
    return { ok: true, json: () => Promise.resolve(answer) }
  })
})

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}
  >
    {children}
  </QueryClientProvider>
)

/** What the three hooks answer with, whichever figures they hold. */
type Page = Pick<ReturnType<typeof useComparisonRegistrationData>, 'notCompared'> & {
  primary: { data: unknown }
  comparison: { data: unknown; error: unknown; isLoading: boolean; isFetched: boolean } | null
  whole: unknown
}
const useRegistration = () =>
  useComparisonRegistrationData(2025, 2024, { sessionTypes: 'main' }, { samePoint: true })
const useWaitlist = () => useComparisonWaitlistData(2025, 2024, { sessionTypes: 'main' })
const useCancellations = () => useComparisonCancellationData(2025, 2024, { sessionTypes: 'main' })
const PAGES: Record<string, () => Page> = {
  registration: useRegistration,
  waitlist: useWaitlist,
  cancellations: useCancellations,
}
const totalOf = (read: { data?: unknown } | null) =>
  (read?.data as { total: number } | undefined)?.total

describe.each(Object.entries(PAGES))('%s with Compare on', (route, usePage) => {
  const render = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return renderHook(usePage, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
  }

  it('asks this season once while nothing was cancelled', async () => {
    const { result } = render()
    await waitFor(() => expect(totalOf(result.current.comparison)).toBe(950))
    expect(totalOf(result.current.primary)).toBe(1100)
    expect(asked('not-compared')).toEqual([
      { year: '2025', compare_year: '2024', session_types: 'main' },
    ])
    expect(asked(route)).toHaveLength(2)
  })

  it('reads this season without what the other one cancelled, and keeps its whole figure for the note', async () => {
    told['this_year'] = [TASTE]
    const { result } = render()
    await waitFor(() => expect(totalOf(result.current.comparison)).toBe(950))
    expect(totalOf(result.current.primary)).toBe(1000)
    expect(totalOf({ data: result.current.whole })).toBe(1100)
    expect(result.current.notCompared?.this_year).toEqual([TASTE])
    expect(asked(route).filter((q) => q['beside'] === '2024')).toHaveLength(1)
  })

  it('compares nothing before it knows what was cancelled', async () => {
    let open = () => {}
    gate = new Promise((resolve) => (open = resolve))
    told['this_year'] = [TASTE]
    const { result } = render()
    await waitFor(() => expect(totalOf(result.current.primary)).toBe(1100))
    await waitFor(() => expect(asked(route)).toHaveLength(2))
    expect(result.current.comparison?.data).toBeUndefined()
    expect(result.current.comparison?.isLoading).toBe(true)
    act(open)
    await waitFor(() => expect(totalOf(result.current.comparison)).toBe(950))
    expect(totalOf(result.current.primary)).toBe(1000)
  })

  it('keeps this season whole when nothing is left to compare', async () => {
    told = { ...told, this_year: [TASTE], nothing_left: true }
    other = { length_not_run: true } // a length whose one session was cancelled: not "no 1-week program"
    const { result } = render()
    await waitFor(() => expect(totalOf(result.current.comparison)).toBe(950))
    expect(totalOf(result.current.primary)).toBe(1100)
    expect(result.current.notCompared?.nothing_left).toBe(true)
  })

  it.each([{ prior_basis: 'unavailable' }, { length_not_run: true }])(
    'keeps this season whole where the page compares nothing anyway: %o',
    async (basis) => {
      other = basis
      told['this_year'] = [TASTE]
      const { result } = render()
      await waitFor(() => expect(totalOf(result.current.comparison)).toBe(950))
      expect(totalOf(result.current.primary)).toBe(1100)
      expect(result.current.notCompared).toBeNull()
    }
  )

  it('says the comparison failed when what was cancelled could not be read', async () => {
    fetchWithAuth.mockImplementation((url) =>
      Promise.resolve(
        url.includes('not-compared')
          ? { ok: false, status: 500, json: () => Promise.resolve({}) }
          : { ok: true, json: () => Promise.resolve({ total: 1 }) }
      )
    )
    const { result } = render()
    await waitFor(() => expect(result.current.comparison?.error).toBeTruthy())
    expect(result.current.comparison?.data).toBeUndefined()
    expect(result.current.comparison?.isFetched).toBe(true)
  })
})

it('asks nothing of it with Compare off, nor on Today, whose own answer says it', async () => {
  const off = renderHook(() => useComparisonRegistrationData(2025, null), { wrapper })
  await waitFor(() => expect(totalOf(off.result.current.primary)).toBe(1100))
  const today = renderHook(
    () => useComparisonRegistrationData(2025, 2024, undefined, { samePoint: 'allYear' }),
    { wrapper }
  )
  await waitFor(() => expect(totalOf(today.result.current.comparison)).toBe(950))
  expect(asked('not-compared')).toEqual([])
})
