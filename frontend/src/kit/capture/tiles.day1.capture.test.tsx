// Kit capture 02a (hero): Day1Page's tier hero cards, under the page test's hook mocks. Fixtures
// generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import Day1Page from '../../pages/metrics/registration/Day1Page'
import type { Day1Response, Day1TierData } from '../../types/day1'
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
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-10T12:00:00Z'))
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
  vi.useRealTimers()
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

describe('day 1 capture', () => {
  it('day1-tiers', () => {
    const grid = page({
      year: 2026,
      tiers: [
        tier(
          'priority',
          'Priority Registration',
          '2026-05-12',
          '2026-05-12T00:00:00-08:00',
          {
            at_camp: 10,
            quest: 3,
            teen: 4,
          },
          { opening_day: true }
        ),
        tier('early', 'Early Registration', '2026-12-01', '2026-12-01T00:00:00-08:00', {
          at_camp: 0,
          quest: 0,
          teen: 0,
        }),
        tier('open', 'Open Registration', '2026-06-01', '2026-06-01T00:00:00-08:00', {
          at_camp: 20,
          quest: 5,
          teen: 0,
        }),
      ],
      prior_years: [
        {
          year: 2025,
          tiers: [
            tier('priority', 'Priority Registration', '2025-05-12', '2025-05-12T00:00:00-08:00', {
              at_camp: 8,
              quest: 3,
              teen: 1,
            }),
            tier('open', 'Open Registration', '2025-06-01', '2025-06-01T00:00:00-08:00', {
              at_camp: 15,
              quest: 4,
              teen: 0,
            }),
          ],
        },
        {
          year: 2024,
          tiers: [
            tier('priority', 'Priority Registration', '2024-05-12', '2024-05-12T00:00:00-08:00', {
              at_camp: 7,
              quest: 2,
              teen: 0,
            }),
            tier('open', 'Open Registration', '2024-06-01', '2024-06-01T00:00:00-08:00', {
              at_camp: 12,
              quest: 4,
              teen: 0,
            }),
          ],
        },
      ],
    })
    expectFixture('hero', 'day1-tiers', normalisedOuterHtml(grid))
  })

  it('day1-tiers-delta', () => {
    const grid = page({
      year: 2026,
      tiers: [
        tier('priority', 'Priority Registration', '2026-05-12', '2026-05-12T00:00:00-08:00', {
          at_camp: 10,
          quest: 3,
          teen: 0,
        }),
        tier('open', 'Open Registration', '2026-06-01', '2026-06-01T00:00:00-08:00', {
          at_camp: 20,
          quest: 5,
          teen: 2,
        }),
      ],
      prior_years: [
        {
          year: 2025,
          tiers: [
            tier('priority', 'Priority Registration', '2025-05-12', '2025-05-12T00:00:00-08:00', {
              at_camp: 8,
              quest: 3,
              teen: 0,
            }),
            tier('open', 'Open Registration', '2025-06-01', '2025-06-01T00:00:00-08:00', {
              at_camp: 30,
              quest: 5,
              teen: 0,
            }),
          ],
        },
      ],
    })
    expectFixture('hero', 'day1-tiers-delta', normalisedOuterHtml(grid))
  })
})
