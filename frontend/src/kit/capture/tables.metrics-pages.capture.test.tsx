// Commit A for plan 04 (tables): Analytics pages driven by hooks (staff cabin heatmap, session fill).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type Mock } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import type { StaffRetentionRow } from '../../hooks/useStaffRetentionData'
import type { ApiTodaySessions } from '../../types/api-types'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

vi.mock('../../hooks/useStaffRetentionData', () => ({
  useStaffRetentionData: vi.fn(),
}))
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))

import { useStaffRetentionData } from '../../hooks/useStaffRetentionData'
import { SessionFillTable } from '../../pages/metrics/today/SessionFillCard'
import StaffCabinAnalysisPage from '../../pages/metrics/retention/StaffCabinAnalysisPage'

const yearContext: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026, 2025],
  isTransitioning: false,
  isYearReady: true,
}

function staffRow(
  overrides: Partial<StaffRetentionRow> & { personId: string; name: string }
): StaffRetentionRow {
  return {
    sessionData: new Map(),
    overallRetention: 0,
    totalBaseCount: 0,
    totalReturnedCount: 0,
    ...overrides,
  }
}

const NOTES = { same: 1, sessions: 2, fill: 3 }

function fillRow(
  id: number,
  name: string,
  type: string,
  extra: Partial<ApiTodaySessions['rows'][number]> = {}
): ApiTodaySessions['rows'][number] {
  return {
    session_cm_id: id,
    session_name: name,
    session_type: type,
    enrolled: 40,
    waitlisted: 2,
    max: 48,
    goal: 50,
    prior: 36,
    parts: [],
    ...extra,
  }
}

const FILL: ApiTodaySessions = {
  year: 2026,
  prior_year: 2025,
  limited_threshold: 95,
  prior_basis: 'same_point',
  season_has_goals: true,
  total: {
    prior: 36 + 10 + 36,
    compared_enrolled: 40 + 52 + 40,
    outside_rows: {
      camp: [
        {
          kind: 'not_offered',
          prior_year_count: 10,
          prior_parts: [{ name: 'Session 3', prior: 10, folded: false }],
        },
      ],
    },
  },
  rows: [
    fillRow(1, 'Session 1', 'main'),
    fillRow(2, 'Session 2', 'main', { enrolled: 52, max: 48, prior: null, waitlisted: 0 }),
    fillRow(3, 'Teen Quests', 'quest', { max: null, goal: null }),
  ],
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Analytics pages (hooks)', () => {
  it('staff-cabin-analysis-page', () => {
    ;(useStaffRetentionData as Mock).mockReturnValue({
      staffRows: [
        staffRow({
          personId: '101',
          name: 'Emma Johnson',
          overallRetention: 0.7,
          totalBaseCount: 20,
          totalReturnedCount: 14,
          sessionData: new Map([
            [
              'Session 1',
              [{ bunkName: 'B-3', baseCount: 10, returnedCount: 8, retentionRate: 0.8 }],
            ],
            [
              'Session 2',
              [{ bunkName: 'B-5', baseCount: 10, returnedCount: 6, retentionRate: 0.6 }],
            ],
          ]),
        }),
        staffRow({
          personId: '102',
          name: 'Liam Garcia',
          overallRetention: 0.35,
          totalBaseCount: 10,
          totalReturnedCount: 3,
          sessionData: new Map([
            [
              'Session 1',
              [{ bunkName: 'G-1', baseCount: 10, returnedCount: 3, retentionRate: 0.3 }],
            ],
          ]),
        }),
      ],
      sessions: ['Session 1', 'Session 2'],
      bunkStaff: new Map(),
      isLoading: false,
      error: null,
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/analytics/retention/staff']}>
          <CurrentYearContext value={yearContext}>
            <Routes>
              <Route path="/analytics/retention/staff" element={<StaffCabinAnalysisPage />} />
            </Routes>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture('table', 'staff-cabin-analysis-page', tablesOf(container))
  })

  it('session-fill-table', () => {
    const { container } = render(
      <MemoryRouter>
        <SessionFillTable data={FILL} oneSession={null} basis="max" notes={NOTES} />
      </MemoryRouter>
    )
    expectFixture('table', 'session-fill-table', tablesOf(container, 'table', 1))
  })

  it('session-fill-table-goal', () => {
    const { container } = render(
      <MemoryRouter>
        <SessionFillTable data={FILL} oneSession={null} basis="goal" notes={NOTES} />
      </MemoryRouter>
    )
    expectFixture('table', 'session-fill-table-goal', tablesOf(container, 'table', 1))
  })
})
