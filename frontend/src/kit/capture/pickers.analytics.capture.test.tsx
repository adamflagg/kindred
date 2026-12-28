// Commit A for plan 05, Analytics: select and picker looks pinned on the unmigrated code. The selectors follow
// SnapshotDateSelector.test, CompareYearSelector.test and MetricsSessionSelector.test.
import { fireEvent, render as rtlRender, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { CompareYearSelector } from '../../components/metrics/CompareYearSelector'
import { MetricsSessionSelector } from '../../components/metrics/MetricsSessionSelector'
import { SnapshotDateSelector } from '../../components/metrics/SnapshotDateSelector'
import { useMetricsSession, type MetricsSessionContextType } from '../../hooks/useMetricsSession'
import { capture } from './pickerHelpers'

process.env['TZ'] = 'UTC'

vi.mock('../../hooks/useMetricsSession', () => ({ useMetricsSession: vi.fn() }))
beforeEach(() => {
  vi.mocked(useMetricsSession).mockReset()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-03-15T20:30:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('plan 05 capture: metrics selectors', () => {
  it('captures snapshot-date-selector', async () => {
    const view = rtlRender(
      <SnapshotDateSelector
        point={null}
        onPointChange={vi.fn()}
        weekOptions={[
          { week_number: 22, day_offset: 154, label: 'Week 22 (Today)', is_today: true },
          { week_number: 21, day_offset: 147, label: 'Week 21 · Mar 2', is_today: false },
          { week_number: 20, day_offset: 140, label: 'Week 20 · Feb 23', is_today: false },
        ]}
      />
    )
    await capture('snapshot-date-selector', view.container.firstElementChild)
  })

  function compare(compareYear: number | null) {
    return rtlRender(
      <CompareYearSelector
        primaryYear={2025}
        compareYear={compareYear}
        onCompareYearChange={vi.fn()}
        onClear={vi.fn()}
        availableYears={[2025, 2024, 2023, 2022]}
      />
    )
  }

  it('captures compare-year-picking', async () => {
    const view = compare(null)
    fireEvent.click(screen.getByText(/compare/i))
    await capture('compare-year-picking', view.container.firstElementChild)
  })

  it('captures compare-year-active', async () => {
    const view = compare(2024)
    await capture('compare-year-active', view.container.firstElementChild)
  })

  const context = {
    selectedSessionCmId: null,
    selectedSession: undefined,
    selectedDuration: null,
    isLoading: false,
    viewMode: 'sessions' as const,
    setViewMode: vi.fn(),
    setSelectedSessionCmId: vi.fn(),
    setSelectedDuration: vi.fn(),
    clearSession: vi.fn(),
    activeSessionTypes: ['main', 'embedded'],
    sessionTypesParam: 'main,embedded',
    sessions: [],
    campSessions: [
      {
        cm_id: 1001,
        name: 'Session 1',
        session_type: 'main' as const,
        start_date: '2026-06-15',
        end_date: '2026-06-29',
      },
    ],
    questSessions: [],
    teenSessions: [
      {
        cm_id: 2001,
        name: 'SCIT 2026',
        session_type: 'scit' as const,
        start_date: '2026-08-01',
        end_date: '2026-08-14',
      },
      {
        cm_id: 2002,
        name: 'TLI 2026',
        session_type: 'tli' as const,
        start_date: '2026-08-10',
        end_date: '2026-08-24',
      },
    ],
    hasScit: true,
    hasTli: true,
    selectedTeenType: null as 'scit' | 'tli' | null,
    setSelectedTeenType: vi.fn(),
    durationGroups: new Map([
      [
        '1-week',
        [
          {
            cm_id: 1001,
            name: 'Session 1',
            session_type: 'main',
            start_date: '2026-06-15',
            end_date: '2026-06-21',
          },
        ],
      ],
    ]) as MetricsSessionContextType['durationGroups'],
    durationParam: undefined,
    filterOptions: {} as MetricsSessionContextType['filterOptions'],
    expandedRetention: false,
    setExpandedRetention: vi.fn(),
    compareYear: null,
    setCompareYear: vi.fn(),
    isComparing: false,
    sessionsRun: undefined,
    sessionsRunLoading: false,
    sessionsRunError: null,
    retrySessionsRun: vi.fn(),
    includeTeenPipeline: false,
    setIncludeTeenPipeline: vi.fn(),
    scopeHasTeens: false,
  } satisfies MetricsSessionContextType

  it('captures metrics-session-selector', async () => {
    vi.mocked(useMetricsSession).mockReturnValue(context)
    const view = rtlRender(<MetricsSessionSelector comparesWith={2025} />)
    await capture('metrics-session-selector', view.container.firstElementChild)
  })

  it('captures metrics-session-selector-open', async () => {
    vi.mocked(useMetricsSession).mockReturnValue(context)
    vi.useRealTimers()
    const view = rtlRender(<MetricsSessionSelector comparesWith={2025} />)
    await userEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
    await capture('metrics-session-selector-open', view.container.firstElementChild)
  })
})
