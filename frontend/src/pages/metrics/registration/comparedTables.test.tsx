/**
 * Waitlist and Cancellations with Compare on (owner, 2027-01-01, 449 a and 451 a): no lines between columns but the
 * firm ones a group starts on, and black figures. Waitlist's comparison by session stands clear of the charts over it.
 */
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import WaitlistAnalysis from './WaitlistAnalysis'
import CancellationAnalysis from './CancellationAnalysis'
import { useComparisonWaitlistData } from '../../../hooks/useComparisonWaitlistData'
import { useComparisonCancellationData } from '../../../hooks/useComparisonCancellationData'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { lineageMap, loadedLineages } from '../../../test/lineageFixtures'

const by_gender = [
  { gender: 'Girl/woman', count: 6, percentage: 60, no_enrollment: 4, has_enrollment: 2 },
  { gender: 'Boy/man', count: 4, percentage: 40, no_enrollment: 4, has_enrollment: 0 },
]
const session = { session_cm_id: 9100001, session_name: 'Session 1' }

const waitlist = (year: number) => ({
  year,
  gender_fallback_count: 0,
  total_waitlisted: 10,
  waitlisted_no_enrollment: 8,
  waitlisted_has_enrollment: 2,
  total_accepted: 1,
  total_declined: 1,
  by_session: [
    {
      ...session,
      waitlisted: 10,
      no_enrollment: 8,
      has_enrollment: 2,
      accepted: 1,
      declined: 1,
      enrolled_in: [],
    },
  ],
  by_grade: [{ grade: 4, count: 10, percentage: 100, no_enrollment: 8, has_enrollment: 2 }],
  by_gender,
})

const cancellations = (year: number) => ({
  year,
  gender_fallback_count: 0,
  total_cancelled: 10,
  was_enrolled: 10,
  was_waitlisted: 0,
  was_applied: 0,
  other_prior_status: 0,
  has_other_sessions: 0,
  no_other_sessions: 10,
  total_re_enrolled: 0,
  session_swap_count: 0,
  true_departure_count: 10,
  avg_days_to_cancellation: null,
  median_days_to_cancellation: null,
  time_to_cancellation_buckets: [],
  by_registration_month: [],
  by_session: [
    {
      ...session,
      total_cancelled: 10,
      was_enrolled: 10,
      was_waitlisted: 0,
      was_applied: 0,
      other_prior_status: 0,
      has_other_sessions: 0,
      no_other_sessions: 10,
    },
  ],
  by_grade: [{ grade: 4, count: 10, percentage: 100, was_enrolled: 10, was_waitlisted: 0 }],
  by_gender,
})

vi.mock('../../../hooks/useComparisonWaitlistData', () => ({ useComparisonWaitlistData: vi.fn() }))
vi.mock('../../../hooks/useComparisonCancellationData', () => ({
  useComparisonCancellationData: vi.fn(),
}))
vi.mock('../../../hooks/useSessionLineages', () => ({ useSessionLineages: vi.fn() }))
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026 }),
}))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: () => ({ setFilter: vi.fn(), drilldownModal: null }),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: 2025,
    isComparing: true,
    durationParam: undefined,
    filterOptions: {},
  }),
}))

beforeEach(() => {
  const pair = <T,>(make: (year: number) => T) => ({
    primary: { data: make(2026), isLoading: false, error: null, refetch: vi.fn() },
    comparison: { data: make(2025), isPlaceholderData: false },
  })
  vi.mocked(useComparisonWaitlistData).mockReturnValue(
    pair(waitlist) as unknown as ReturnType<typeof useComparisonWaitlistData>
  )
  vi.mocked(useComparisonCancellationData).mockReturnValue(
    pair(cancellations) as unknown as ReturnType<typeof useComparisonCancellationData>
  )
  vi.mocked(useSessionLineages).mockReturnValue(
    loadedLineages(
      lineageMap([
        { year: 2026, cm_id: 9100001 },
        { year: 2025, cm_id: 9100001 },
      ])
    ) as unknown as ReturnType<typeof useSessionLineages>
  )
})

const ruledCells = (title: string) => {
  const card = screen.getByRole('heading', { name: title }).closest('.card-lodge')
  const cells = [...(card?.querySelectorAll('th, td') ?? [])]
  expect(cells.length).toBeGreaterThan(3)
  return cells.filter((cell) => cell.classList.contains('border-l')).length
}

describe.each([
  ['Waitlist', () => render(<WaitlistAnalysis />), 'Waitlist by Session Comparison', '8'],
  [
    'Cancellations',
    () => render(<CancellationAnalysis />),
    'Cancellations by Session Comparison',
    '10',
  ],
] as const)('%s, compared', (_page, renderPage, bySession, withoutSession) => {
  it('has no lines between the columns of any comparison', () => {
    renderPage()
    expect(ruledCells(bySession)).toBe(0)
    expect(ruledCells('Grade Distribution Comparison')).toBe(0)
    expect(ruledCells('Gender Distribution Comparison')).toBe(0)
  })

  it('Session Details: black figures, and red only for a child left without a session', () => {
    renderPage()
    const card = screen.getByRole('heading', { name: 'Session Details' }).closest('.card-lodge')!
    const cells = [...card.querySelectorAll('tbody td')]
    const coloured = cells.filter((cell) =>
      /text-(red|blue|amber|purple|emerald)-/.test(cell.outerHTML)
    )
    // owner, 2027-01-01 (451 a): a zero under Declined was red, and every column another colour
    expect(coloured.map((cell) => cell.textContent)).toEqual([withoutSession])
    // Delta keeps its own ink
    for (const cell of cells.slice(0, -1)) expect(cell).not.toHaveClass('text-muted-foreground')
    // The small icons in the header row keep theirs
    expect(card.querySelectorAll('thead svg[class*="text-"]').length).toBeGreaterThan(2)
  })
})

it("Waitlist's comparison by session stands 24px under its charts, as everywhere on the page", () => {
  const { container } = render(<WaitlistAnalysis />)
  expect(container.querySelector('[data-tour="reg-waitlist-sessions"]')).toHaveClass('space-y-6')
})
