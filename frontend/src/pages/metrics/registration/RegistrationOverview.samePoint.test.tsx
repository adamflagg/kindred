/**
 * Registration › Overview compares with the same point last year while registration is live, and
 * with last year's final after (decision 7, PR 7). It says which, with numbered notes (no hover).
 */
import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import RegistrationOverview from './RegistrationOverview'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useWaitingForApproval } from '../../../hooks/useWaitingForApproval'
import type { RegistrationMetrics } from '../../../types/metrics'
import { DELTA_INK } from '../../../utils/deltaTokens'

vi.mock('../../../hooks/useWaitingForApproval', () => ({
  useWaitingForApproval: vi.fn(() => null),
}))
vi.mock('../../../hooks/useOverviewPairs', () => ({
  useOverviewPairs: () => ({ data: undefined }),
}))

function metrics(year: number, over: Partial<RegistrationMetrics> = {}): RegistrationMetrics {
  return {
    year,
    total_enrolled: 1000,
    total_waitlisted: 90,
    total_cancelled: 50,
    by_gender: [],
    by_grade: [],
    by_session: [],
    by_years_at_camp: [],
    new_vs_returning: {
      new_count: 300,
      returning_count: 700,
      new_percentage: 30,
      returning_percentage: 70,
    },
    ...over,
  }
}

vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
}))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), DrilldownModal: () => null })),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: vi.fn(() => ({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: 2025,
    isComparing: true,
    durationParam: undefined,
    filterOptions: {},
  })),
}))

function withComparison(
  comparison: RegistrationMetrics,
  primary: RegistrationMetrics = metrics(2026)
) {
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary: { data: primary, isLoading: false, error: null },
    comparison: { data: comparison },
    isComparing: true,
  } as unknown as ReturnType<typeof useComparisonRegistrationData>)
}

const SAME_POINT = {
  total_enrolled: 960,
  total_waitlisted: null,
  total_cancelled: 30,
  prior_basis: 'same_point' as const,
  day_offset: 110,
  as_of_date: '2025-03-02',
}

function card(title: string): HTMLElement {
  const label = screen.getByText(title, { selector: 'p' })
  return label.closest('.card-lodge') as HTMLElement
}

describe('RegistrationOverview — same point last year (decision 7)', () => {
  beforeEach(() => vi.mocked(useComparisonRegistrationData).mockReset())

  it('says it compares with the same point, and when that was', () => {
    withComparison(metrics(2025, SAME_POINT))
    render(<RegistrationOverview />)
    expect(screen.getByText('vs same point')).toBeInTheDocument()
    expect(
      screen.getByText(/Compared with 2025 as it stood on Mar 2, 2025, the same registration day/)
    ).toBeInTheDocument()
  })

  it('lists the note on who counts at the foot, numbered, with no hover text', () => {
    withComparison(metrics(2025, SAME_POINT))
    const { container } = render(<RegistrationOverview />)
    expect(
      screen.getByText(/2025 counts campers enrolled by Mar 2, 2025 and not cancelled by then/)
    ).toBeInTheDocument()
    expect(container.querySelector('sup[title]')).toBeNull()
  })

  it('compares the cards with the same-point numbers', () => {
    withComparison(metrics(2025, SAME_POINT))
    render(<RegistrationOverview />)
    expect(card('Total Enrolled').textContent).toMatch(/40 vs 2025/)
    expect(card('Total Cancelled').textContent).toMatch(/20 vs 2025/)
  })

  it('gives Total Waitlisted no comparison, because a past waitlist cannot be rebuilt', () => {
    withComparison(metrics(2025, SAME_POINT))
    render(<RegistrationOverview />)
    expect(card('Total Waitlisted').textContent).not.toMatch(/vs 2025/)
  })

  it('compares on the priority date as on any other day', () => {
    withComparison(metrics(2025, { ...SAME_POINT, day_offset: 0, as_of_date: '2024-11-12' }))
    render(<RegistrationOverview />)
    expect(card('Total Enrolled').textContent).toMatch(/40 vs 2025/)
    expect(document.body).not.toHaveTextContent(/updates tomorrow|next day/)
  })

  it('says "vs final" once the season is over, and keeps the waitlist compare', () => {
    withComparison(
      metrics(2025, {
        total_enrolled: 1200,
        total_waitlisted: 80,
        prior_basis: 'final',
        day_offset: null,
        as_of_date: null,
      })
    )
    render(<RegistrationOverview />)
    expect(screen.getByText('vs final')).toBeInTheDocument()
    expect(screen.getByText("Compared with 2025's final numbers.")).toBeInTheDocument()
    expect(card('Total Waitlisted').textContent).toMatch(/10 vs 2025/)
    expect(screen.queryByText(/not cancelled by then/)).toBeNull()
  })

  it("says there is no comparison, and shows none, when the season's dates could not be read (MG-8)", () => {
    withComparison(
      metrics(2025, {
        total_enrolled: 1200,
        total_cancelled: 80,
        prior_basis: 'unavailable',
        prior_unavailable_reason: 'season_dates_unreadable',
      })
    )
    render(<RegistrationOverview />)
    expect(
      screen.getByText("No comparison: 2026's registration dates couldn't be read.")
    ).toBeInTheDocument()
    expect(screen.queryByText('vs final')).toBeNull()
    expect(screen.queryByText('vs same point')).toBeNull()
    // Not a single card compares with 2025's final figures
    expect(card('Total Enrolled').textContent).not.toMatch(/vs 2025/)
    expect(card('Total Cancelled').textContent).not.toMatch(/vs 2025/)
    expect(card('Total Waitlisted').textContent).not.toMatch(/vs 2025/)
  })

  it('says when the season has no registration dates set (MG-8)', () => {
    withComparison(
      metrics(2025, {
        prior_basis: 'unavailable',
        prior_unavailable_reason: 'no_registration_anchor',
      })
    )
    render(<RegistrationOverview />)
    expect(
      screen.getByText('No comparison: 2026 has no registration dates set.')
    ).toBeInTheDocument()
  })

  it('shows no such line on a real comparison', () => {
    withComparison(metrics(2025, SAME_POINT))
    render(<RegistrationOverview />)
    expect(screen.queryByText(/No comparison/)).toBeNull()
  })

  describe('while the office catches up with an opening', () => {
    beforeEach(() => vi.mocked(useWaitingForApproval).mockReturnValue(140))
    afterEach(() => vi.mocked(useWaitingForApproval).mockReturnValue(null))

    it('says how many wait on the comparison line, and turns the enrolled changes grey', () => {
      withComparison(metrics(2025, SAME_POINT))
      render(<RegistrationOverview />)
      const line = screen.getByText('vs same point').closest('p') as HTMLElement
      expect(within(line).getByTestId('waiting-line')).toHaveTextContent(
        '140 waiting for approval, so this will rise'
      )
      const trend = (title: string) =>
        within(card(title))
          .getByText(/vs 2025/)
          .closest('[class*="text-"]') as HTMLElement
      expect(trend('Total Enrolled').className).toContain(DELTA_INK.neutral)
      expect(trend('Total Cancelled').className).toContain(DELTA_INK.bad)
    })

    it('counts the campers in the scope of Total Enrolled, only against a season still open', () => {
      withComparison(metrics(2025, SAME_POINT))
      render(<RegistrationOverview />)
      expect(useWaitingForApproval).toHaveBeenLastCalledWith(2026, {}, true)
      withComparison(metrics(2025, { prior_basis: 'final' }))
      render(<RegistrationOverview />)
      expect(useWaitingForApproval).toHaveBeenLastCalledWith(2026, {}, false)
    })
  })

  it('opts in to the same-point compare', () => {
    withComparison(metrics(2025, SAME_POINT))
    render(<RegistrationOverview />)
    expect(vi.mocked(useComparisonRegistrationData)).toHaveBeenCalledWith(
      2026,
      2025,
      expect.anything(),
      { samePoint: true }
    )
  })
})

describe("RegistrationOverview — a length one season did not run (Today's words)", () => {
  const pick = (durationParam: string | undefined) =>
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
  beforeEach(() => {
    vi.mocked(useComparisonRegistrationData).mockReset()
    pick('2.5-week')
  })
  afterEach(() => pick(undefined))

  it('says last year ran none, with no gain or loss on a card, instead of 120 against 0', () => {
    withComparison(
      metrics(2025, { ...SAME_POINT, total_enrolled: 0, total_cancelled: 0, length_not_run: true }),
      metrics(2026, { total_enrolled: 120 })
    )
    render(<RegistrationOverview />)
    expect(screen.getByText('No 2.5-week program in 2025')).toBeInTheDocument()
    expect(card('Total Enrolled').textContent).toMatch(/120/)
    expect(card('Total Enrolled').textContent).not.toMatch(/vs 2025/)
    expect(card('Total Cancelled').textContent).not.toMatch(/vs 2025/)
    expect(screen.queryByText('vs same point')).toBeNull()
  })

  it('says this season ran none, the other way round', () => {
    withComparison(
      metrics(2025, { ...SAME_POINT, total_enrolled: 120 }),
      metrics(2026, { total_enrolled: 0, length_not_run: true })
    )
    render(<RegistrationOverview />)
    expect(screen.getByText('No 2.5-week program in 2026')).toBeInTheDocument()
    expect(card('Total Enrolled').textContent).not.toMatch(/vs 2025/)
  })

  it('compares a length both seasons ran, as before', () => {
    withComparison(metrics(2025, SAME_POINT))
    render(<RegistrationOverview />)
    expect(screen.queryByText(/No 2.5-week program/)).toBeNull()
    expect(card('Total Enrolled').textContent).toMatch(/40 vs 2025/)
  })
})

describe('RegistrationOverview — one note list with the compare notes last (decisions 7, 11, 12)', () => {
  beforeEach(() => vi.mocked(useComparisonRegistrationData).mockReset())

  const footNotes = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('ol li')).map((li) => li.textContent)

  it('numbers Cancelled 1, the average 2, then the compare note 3', () => {
    withComparison(
      metrics(2025, {
        ...SAME_POINT,
        day_offset: 0,
        as_of_date: '2024-11-13',
      }),
      metrics(2026, { average_summers_at_camp: 2.6 })
    )
    const { container } = render(<RegistrationOverview />)
    expect(container.querySelectorAll('ol')).toHaveLength(1)
    const notes = footNotes(container)
    expect(notes).toHaveLength(3)
    expect(notes[0]).toMatch(/^1\..*Cancelled now/)
    expect(notes[1]).toMatch(/^2\..*Years at Camp/)
    expect(notes[2]).toMatch(/^3\..*campers enrolled by Nov 13, 2024/)
    const line = screen.getByText('vs same point').closest('p') as HTMLElement
    expect(Array.from(line.querySelectorAll('sup')).map((s) => s.textContent)).toEqual(['3'])
  })

  it('numbers the compare note 2 when there is no average', () => {
    withComparison(metrics(2025, SAME_POINT))
    const { container } = render(<RegistrationOverview />)
    const notes = footNotes(container)
    expect(notes).toHaveLength(2)
    expect(notes[1]).toMatch(/^2\..*campers enrolled by Mar 2, 2025/)
  })

  it('lists only Cancelled when Compare is off', () => {
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data: metrics(2026), isLoading: false, error: null },
      comparison: null,
      isComparing: false,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    const { container } = render(<RegistrationOverview />)
    expect(footNotes(container)).toHaveLength(1)
  })
})
