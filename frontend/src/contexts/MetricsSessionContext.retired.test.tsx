/**
 * PERSON-RETIRE (owner ruling OD-08 = a, "the mix"): Analytics' session picker hides a session CampMinder no longer
 * returns. The context's lists keep it: Staff Analysis and Bunk Retention date their columns from `campSessions`,
 * a ?session= link still names it, and compare-year mapping still finds it. Only the picker filters (scan on #3431).
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { MetricsSessionProvider } from './MetricsSessionContext'
import { MetricsSessionSelector } from '../components/metrics/MetricsSessionSelector'
import { useMetricsSession } from '../hooks/useMetricsSession'
import { CurrentYearContext, type CurrentYearContextType } from '../hooks/useCurrentYear'

// The provider maps a stale ?session= through the lineage map (useAuth needs a provider these tests skip).
vi.mock('../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
vi.mock('../hooks/useMetricsSessions', () => ({
  useMetricsSessions: vi.fn(() => ({
    data: [
      {
        cm_id: 1001,
        name: 'Session 2',
        session_type: 'main',
        start_date: '2026-06-20',
        end_date: '2026-07-10',
        retired_at: '',
      },
      {
        cm_id: 1002,
        name: 'Session 3b',
        session_type: 'embedded',
        start_date: '2026-07-12',
        end_date: '2026-07-26',
        retired_at: '2026-09-14 10:00:00.000Z',
      },
      {
        cm_id: 2001,
        name: 'Quest 1',
        session_type: 'quest',
        start_date: '2026-06-22',
        end_date: '2026-07-02',
        retired_at: '',
      },
      {
        cm_id: 2002,
        name: 'Quest 2',
        session_type: 'quest',
        start_date: '2026-07-06',
        end_date: '2026-07-16',
        retired_at: '2026-09-14 10:00:00.000Z',
      },
      {
        cm_id: 3001,
        name: 'SCIT',
        session_type: 'scit',
        start_date: '2026-06-20',
        end_date: '2026-07-20',
        retired_at: '2026-09-14 10:00:00.000Z',
      },
    ],
    isLoading: false,
  })),
}))

function Probe() {
  const { sessions, campSessions, questSessions, teenSessions, durationGroups, selectedSession } =
    useMetricsSession()
  const durationIds = [...durationGroups.values()].flat().map((s) => s.cm_id)
  return (
    <div>
      <span data-testid="all">{sessions.map((s) => s.cm_id).join(',')}</span>
      <span data-testid="camp">{campSessions.map((s) => s.cm_id).join(',')}</span>
      <span data-testid="quest">{questSessions.map((s) => s.cm_id).join(',')}</span>
      <span data-testid="teen">{teenSessions.map((s) => s.cm_id).join(',')}</span>
      <span data-testid="duration">{durationIds.join(',')}</span>
      <span data-testid="selected">{selectedSession?.name ?? 'none'}</span>
    </div>
  )
}

function renderAt(path: string) {
  const year: CurrentYearContextType = {
    currentYear: 2026,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025],
    isTransitioning: false,
    isYearReady: true,
  }
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <CurrentYearContext value={year}>
          <MetricsSessionProvider>
            <Probe />
            <MetricsSessionSelector comparesWith={2025} />
          </MetricsSessionProvider>
        </CurrentYearContext>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('MetricsSessionContext retired sessions (OD-08)', () => {
  it('keeps a retired session in the shared lists, which also date and order report columns', () => {
    renderAt('/analytics/registration')
    expect(screen.getByTestId('all')).toHaveTextContent('1001,1002,2001,2002,3001')
    expect(screen.getByTestId('camp')).toHaveTextContent(/^1001,1002$/)
    expect(screen.getByTestId('quest')).toHaveTextContent(/^2001,2002$/)
    expect(screen.getByTestId('teen')).toHaveTextContent(/^3001$/)
  })

  it('offers no retired session in the picker', async () => {
    renderAt('/analytics/registration')
    await userEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options.some((o) => o.includes('Session 2'))).toBe(true)
    expect(options.some((o) => o.includes('Quest 1'))).toBe(true)
    expect(options.some((o) => o.includes('Session 3b'))).toBe(false)
    expect(options.some((o) => o.includes('Quest 2'))).toBe(false)
    expect(options.some((o) => o.includes('SCIT'))).toBe(false)
  })

  it('still names a retired session reached by a ?session= link', () => {
    renderAt('/analytics/registration?session=1002')
    expect(screen.getByTestId('selected')).toHaveTextContent('Session 3b')
  })
})
