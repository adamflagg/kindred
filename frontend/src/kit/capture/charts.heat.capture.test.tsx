// Kit capture 11 (charts, legends): the retention heat key and its cell tones (SessionBunkHeatmap and the
// staff cabin table), plus the hover cards built on them. Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { BunkCellTooltip } from '../../components/metrics/BunkStaffTooltip'
import { SessionBunkHeatmap } from '../../components/metrics/SessionBunkHeatmap'
import { SliceTooltip } from '../../components/metrics/SliceTooltip'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import type { StaffRetentionRow } from '../../hooks/useStaffRetentionData'
import StaffCabinAnalysisPage from '../../pages/metrics/retention/StaffCabinAnalysisPage'
import { normalisedHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

const staff = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock('../../hooks/useStaffRetentionData', () => ({
  useStaffRetentionData: () => ({
    staffRows: staff.rows,
    sessions: ['Session 1', 'Session 2'],
    bunkStaff: new Map(),
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))

const cell = (
  bunkName: string,
  baseCount: number,
  returnedCount: number,
  retentionRate: number
) => ({
  bunkName,
  baseCount,
  returnedCount,
  retentionRate,
})

const row = (
  personId: string,
  name: string,
  overall: number,
  sessionData: Map<string, Array<ReturnType<typeof cell>>>
) =>
  ({
    personId,
    name,
    sessionData,
    overallRetention: overall,
    totalBaseCount: 20,
    totalReturnedCount: Math.round(20 * overall),
  }) satisfies StaffRetentionRow

describe('legend capture: retention heat key', () => {
  it('session-bunk-heatmap', () => {
    const { container } = render(
      <SessionBunkHeatmap
        data={[
          {
            session: 'Session 1',
            bunk: 'B-1',
            base_count: 10,
            returned_count: 8,
            retention_rate: 0.8,
          },
          {
            session: 'Session 1',
            bunk: 'B-2',
            base_count: 12,
            returned_count: 3,
            retention_rate: 0.25,
          },
          {
            session: 'Session 1',
            bunk: 'G-1',
            base_count: 10,
            returned_count: 5,
            retention_rate: 0.5,
          },
          {
            session: 'Session 2',
            bunk: 'B-1',
            base_count: 8,
            returned_count: 6,
            retention_rate: 0.75,
          },
          {
            session: 'Session 2',
            bunk: 'G-2',
            base_count: 9,
            returned_count: 1,
            retention_rate: 0.111,
          },
        ]}
      />
    )
    expectFixture('legend', 'session-bunk-heatmap', normalisedHtml(container))
  })

  it('staff-cabin-analysis', () => {
    staff.rows = [
      row(
        '101',
        'Emma Johnson',
        0.7,
        new Map([
          ['Session 1', [cell('B-3', 10, 8, 0.8)]],
          ['Session 2', [cell('B-5', 10, 6, 0.5)]],
        ])
      ),
      row('102', 'Liam Garcia', 0.3, new Map([['Session 1', [cell('G-1', 10, 3, 0.3)]]])),
    ]
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/analytics/retention/staff']}>
          <CurrentYearContext
            value={{
              currentYear: 2026,
              setCurrentYear: vi.fn(),
              availableYears: [2026, 2025],
              isTransitioning: false,
              isYearReady: true,
            }}
          >
            <Routes>
              <Route path="/analytics/retention/staff" element={<StaffCabinAnalysisPage />} />
            </Routes>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture('legend', 'staff-cabin-analysis', normalisedHtml(container))
  })
})

describe('chart capture: hover cards', () => {
  it('slice-tooltip', () => {
    const { container } = render(
      <div>
        <SliceTooltip
          active
          payload={[{ payload: { name: 'Girls', value: 60, percentage: 60 } }]}
        />
        <SliceTooltip active payload={[{ payload: { name: 'Boys', value: 40 } }]} total={100} />
      </div>
    )
    expectFixture('chart', 'slice-tooltip', normalisedHtml(container))
  })

  it('bunk-cell-tooltip', () => {
    render(
      <BunkCellTooltip
        bunkName="B-1"
        retention={{ returnedCount: 8, baseCount: 10, rate: 0.8 }}
        staff={[
          { name: 'Emma Johnson', personId: '1' },
          { name: 'Liam Garcia', personId: '2', status: 'inactive' },
        ]}
        isVisible
        position={{ x: 100, y: 100 }}
      />
    )
    expectFixture('chart', 'bunk-cell-tooltip', normalisedHtml(document.body))
  })
})
