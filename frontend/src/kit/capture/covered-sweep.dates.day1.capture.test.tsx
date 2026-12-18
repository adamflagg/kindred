// Kit capture 12c (date): Day1Page's tier date labels in two time zones (commit A). Mocks follow
// tiles.day1.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import Day1Page from '../../pages/metrics/registration/Day1Page'
import type { Day1Response, Day1TierData } from '../../types/day1'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
  CurrentYearContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
}))

const mockUseMetricsSession = vi.fn()
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockUseMetricsSession(),
}))

const mockUseDay1 = vi.fn()
vi.mock('../../hooks/useDay1', () => ({
  useDay1: (...args: unknown[]) => mockUseDay1(...args),
}))

beforeEach(() => {
  mockUseMetricsSession.mockReturnValue({
    selectedSessionCmId: null,
    durationParam: undefined,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    viewMode: 'sessions',
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
    sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
    campSessions: [],
    questSessions: [],
  })
})
afterEach(() => {
  mockUseMetricsSession.mockReset()
  mockUseDay1.mockReset()
})

function tier(
  name: Day1TierData['tier'],
  label: string,
  date: string,
  windowStart: string,
  counts: { at_camp: number; quest: number; teen: number },
  more: Partial<Day1TierData> = {}
): Day1TierData {
  return {
    tier: name,
    tier_label: label,
    date,
    window_start: windowStart,
    window_end: windowStart,
    categories: [
      { category: 'at_camp', label: 'At Camp', count: counts.at_camp },
      { category: 'quest', label: 'Quest', count: counts.quest },
      { category: 'teen', label: 'Teens', count: counts.teen },
    ],
    total: { count: counts.at_camp + counts.quest + counts.teen },
    approximate: false,
    opening_day: false,
    ...more,
  }
}

function page(data: Day1Response): Element {
  mockUseDay1.mockReturnValue({ data, isLoading: false, error: null })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <Day1Page />
    </QueryClientProvider>
  )
  const grid = container.querySelector('[data-tour="reg-day1-summary"]')
  if (!grid) throw new Error('tier grid not found')
  return grid
}

describe.each(ZONES)('day 1 dates in %s', (zone, tag) => {
  useZone(zone)

  it('tier date labels', () => {
    const t = (name: Day1TierData['tier'], label: string, date: string) =>
      tier(name, label, date, `${date}T00:00:00-08:00`, { at_camp: 1, quest: 0, teen: 0 })
    const grid = page({
      year: 2026,
      tiers: [
        t('priority', 'Priority Registration', '2026-01-05'),
        t('early', 'Early Registration', '2026-07-04'),
        t('open', 'Open Registration', '2026-12-31'),
      ],
      prior_years: [
        {
          year: 2025,
          tiers: [
            t('priority', 'Priority Registration', '2025-01-05'),
            t('open', 'Open Registration', '2025-12-31'),
          ],
        },
      ],
    })
    expectFixture('date', `day1-page-94-${tag}`, normalisedOuterHtml(grid))
  })
})
