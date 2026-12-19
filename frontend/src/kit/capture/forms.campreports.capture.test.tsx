// Kit capture 09a (checkbox): the Camperships report boxes (Statistics, Year over year, Development).
// Harness follows aid-unfold.capture.test.tsx (only `fetch` is faked); time is pinned.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import { COMMITTEE } from '../../components/camperships/reports/committeeFixtures'
import { DevelopmentReport } from '../../components/camperships/reports/DevelopmentReport'
import {
  DEVELOPMENT,
  DEVELOPMENT_LIVE,
} from '../../components/camperships/reports/developmentFixtures'
import { PROGRAMS_TWO_POOLS } from '../../components/camperships/reports/programsFixtures'
import {
  STATISTICS_ALL_TABLES,
  STATISTICS_DECIDED,
} from '../../components/camperships/reports/statisticsFixtures'
import { StatisticsTab } from '../../components/camperships/reports/StatisticsTab'
import { YearOverYear } from '../../components/camperships/reports/YearOverYear'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'
import { CAPTURE_WAIT } from './wait'

const state = vi.hoisted(() => ({ granted: [] as string[] }))

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => state.granted.includes(p) }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/camperships/useAidProgramNames', () => ({
  useAidProgramNames: () => ({ summer: 'At Camp', twr: 'Teen Programs', tbm: 'TBM' }),
  useAidProgramPool: () => (program: string) => (program === 'summer' ? 'Camp & Quest' : null),
}))

// The rebuild switch is behind a build-time constant that is off (SHOW_REBUILD_SWITCH = false), so
// its disabled box never renders. Capture it by switching the flag on for this file only.
vi.mock('../../components/camperships/reports/developmentModel', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../components/camperships/reports/developmentModel')
  >()),
  SHOW_REBUILD_SWITCH: true,
  rebuildReason: () => 'The backfill does not exist yet',
}))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let fetchSpy: MockInstance<typeof fetch> | undefined
const fetchWith = (answer: (url: string) => Response | undefined) => {
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((url) =>
      Promise.resolve(answer(String(url)) ?? json({ detail: 'not here' }, 404))
    )
}
const inRouter = (ui: ReactElement, path = '/') => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
  </QueryClientProvider>
)
const VIEW = { year: 2027, asOf: { kind: 'live' } as const }

beforeEach(() => {
  state.granted = []
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-06-03T18:00:00Z'))
})
afterEach(() => {
  fetchSpy?.mockRestore()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('checkbox capture: camperships reports', () => {
  it('YearOverYear.default', async () => {
    state.granted = ['financial_aid.view']
    fetchWith((url) =>
      url.includes('/definitions')
        ? json({ surface: 'reports-committee', notes: [] })
        : json(COMMITTEE)
    )
    const { container } = render(
      inRouter(<YearOverYear view={VIEW} />, '/aid/reports/year-over-year')
    )
    await screen.findByRole('table', { name: 'Round 1 phases, year over year' }, CAPTURE_WAIT)
    expectFixture('checkbox', 'year-over-year-default', boxSites(container))
  })

  it('StatisticsTab.default', async () => {
    state.granted = ['financial_aid.view']
    fetchWith((url) => {
      if (url.includes('/definitions')) return json({ surface: 'reports-statistics', notes: [] })
      if (url.includes('/programs')) return json(PROGRAMS_TWO_POOLS)
      return json(url.includes('decided') ? STATISTICS_DECIDED : STATISTICS_ALL_TABLES)
    })
    const { container } = render(inRouter(<StatisticsTab view={VIEW} />, '/aid/reports/statistics'))
    await screen.findByRole('table', { name: 'By tier' }, CAPTURE_WAIT)
    expectFixture('checkbox', 'statistics-tab-default', boxSites(container))
  })

  it('DevelopmentReport.default', async () => {
    state.granted = ['financial_aid.summary']
    fetchWith((url) => {
      if (url.includes('/definitions')) return json({ surface: 'reports-development', notes: [] })
      return url.includes('column=') ? json(DEVELOPMENT) : json(DEVELOPMENT_LIVE)
    })
    const { container } = render(
      inRouter(<DevelopmentReport view={VIEW} />, '/aid/reports/development')
    )
    await screen.findByRole('table', { name: 'Development report' }, CAPTURE_WAIT)
    expectFixture('checkbox', 'development-report-default', boxSites(container))
  })
})
