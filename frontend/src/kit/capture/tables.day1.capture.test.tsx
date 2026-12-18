// Commit A for plan 04 (tables): the Day 1 comparison matrix.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import type { Day1Response } from '../../types/day1'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
  CurrentYearContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
}))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    durationParam: undefined,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    viewMode: 'sessions',
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
    sessionTypesParam: 'main,embedded,ag,quest',
    campSessions: [],
    questSessions: [],
  }),
}))
const mockUseDay1 = vi.fn()
vi.mock('../../hooks/useDay1', () => ({
  useDay1: (...args: unknown[]) => mockUseDay1(...args),
}))

const { default: Day1Page } = await import('../../pages/metrics/registration/Day1Page')

function tier(count: number, flag: boolean) {
  return {
    tier: 'priority' as const,
    tier_label: 'Priority Registration',
    date: '2025-11-12',
    window_start: '2025-11-12T09:00:00-08:00',
    window_end: '2025-11-14T09:00:00-08:00',
    categories: [
      { category: 'at_camp' as const, label: 'At Camp', count },
      { category: 'quest' as const, label: 'Quest', count: 3 },
      { category: 'teen' as const, label: 'Teens', count: 4 },
    ],
    total: { count: count + 7 },
    approximate: false,
    opening_day: flag,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Day1Page', () => {
  it('day1-page', () => {
    const data: Day1Response = {
      year: 2026,
      tiers: [tier(12, true)],
      prior_years: [
        { year: 2025, tiers: [tier(40, false)] },
        { year: 2024, tiers: [tier(31, false)] },
      ],
    }
    mockUseDay1.mockReturnValue({ data, isLoading: false, error: null })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <Day1Page />
      </QueryClientProvider>
    )
    expectFixture('table', 'day1-page', tablesOf(container, 'table', 1))
  })
})
