/**
 * Tests for Day1Page.
 *
 * Day 1 is a registration metrics page and must honor the shared session
 * picker like its siblings: the picker's session_types flow into the Day 1
 * query, and teen (SCIT/TLI) counts surface as their own breakdown.
 *
 * TDD: Tests written BEFORE implementation.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Day1Page from './Day1Page'
import type { Day1Response } from '../../../types/day1'

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
  CurrentYearContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
}))

const mockUseMetricsSession = vi.fn()
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockUseMetricsSession(),
}))

const mockUseDay1 = vi.fn()
vi.mock('../../../hooks/useDay1', () => ({
  useDay1: (...args: unknown[]) => mockUseDay1(...args),
}))

type Category = Day1Response['tiers'][number]['categories'][number]

/**
 * A past-dated priority tier so the hero card renders its breakdown (not "Upcoming").
 * The server lists only the programs in the picked scope; `inScope` says which.
 */
function makeData(
  teenCount: number,
  inScope: ReadonlyArray<Category['category']> = ['at_camp', 'quest', 'teen']
): Day1Response {
  const all: Category[] = [
    { category: 'at_camp', label: 'At Camp', count: 10 },
    { category: 'quest', label: 'Quest', count: 3 },
    { category: 'teen', label: 'Teens', count: teenCount },
  ]
  const categories = all.filter((c) => inScope.includes(c.category))
  return {
    year: 2026,
    tiers: [
      {
        tier: 'priority',
        tier_label: 'Priority Registration',
        date: '2025-11-12',
        window_start: '2025-11-12T00:00:00-08:00',
        window_end: '2025-11-13T00:00:00-08:00',
        categories,
        total: { count: categories.reduce((sum, c) => sum + c.count, 0) },
        approximate: false,
        opening_day: false,
      },
    ],
    prior_years: [],
  }
}

function setSession(
  sessionTypesParam: string,
  pick: { sessionCmId?: number; duration?: string } = {}
) {
  mockUseMetricsSession.mockReturnValue({
    selectedSessionCmId: pick.sessionCmId ?? null,
    durationParam: pick.duration,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    viewMode: 'sessions',
    activeSessionTypes: sessionTypesParam.split(','),
    sessionTypesParam,
    campSessions: [],
    questSessions: [],
  })
}

const renderPage = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <Day1Page />
    </QueryClientProvider>
  )
}

describe('Day1Page', () => {
  beforeEach(() => {
    mockUseMetricsSession.mockReset()
    mockUseDay1.mockReset()
  })

  it('forwards the picker session_types into the Day 1 query', () => {
    setSession('main,embedded,ag,quest,scit,tli')
    mockUseDay1.mockReturnValue({ data: makeData(4), isLoading: false, error: null })

    renderPage()

    expect(mockUseDay1).toHaveBeenCalledWith(2026, 'main,embedded,ag,quest,scit,tli', {
      sessionCmId: undefined,
      duration: undefined,
    })
  })

  it('offers Copy and Download CSV on the comparison matrix, and no sort (a grid in a fixed order)', () => {
    setSession('main,embedded,ag,quest,scit,tli')
    mockUseDay1.mockReturnValue({ data: makeData(4), isLoading: false, error: null })

    renderPage()

    expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^copy/i })).toBeInTheDocument()
  })

  it('renders a Teens breakdown when teen counts are present', () => {
    setSession('main,embedded,ag,quest,scit,tli')
    mockUseDay1.mockReturnValue({ data: makeData(4), isLoading: false, error: null })

    renderPage()

    expect(screen.getAllByText('Teens').length).toBeGreaterThan(0)
    // Teen count surfaces in both the hero chip and the comparison-table row.
    expect(screen.getAllByText('4').length).toBeGreaterThan(0)
  })

  describe('lists only the programs in the picked scope', () => {
    const LABEL = { at_camp: 'At Camp', quest: 'Quest', teen: 'Teens' } as const

    /** The card's breakdown and the table's row heads, in order. */
    function drawn() {
      const card = screen.getByText('First 2 days').closest('div.rounded-xl') as HTMLElement
      const rows = within(screen.getByRole('table')).getAllByRole('row').slice(2)
      return {
        card: Object.values(LABEL).filter((label) => within(card).queryByText(label)),
        table: rows.map((row) => within(row).getAllByRole('cell')[0]?.textContent),
      }
    }

    it.each([
      ['At Camp', ['at_camp']],
      ['Quests', ['quest']],
      ['Teens', ['teen']],
      ['a length with camp and teen sessions', ['at_camp', 'teen']],
    ] as const)('%s', (_scope, inScope) => {
      setSession('main,embedded,ag,quest,scit,tli')
      mockUseDay1.mockReturnValue({ data: makeData(4, inScope), isLoading: false, error: null })

      renderPage()

      const labels = inScope.map((c) => LABEL[c])
      expect(drawn()).toEqual({ card: labels, table: [...labels, 'Total'] })
    })

    it('still shows 0 for a program in scope with no sign-ups', () => {
      setSession('main,embedded,ag,quest,scit,tli')
      mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

      renderPage()

      const teens = within(screen.getByRole('table')).getByRole('row', { name: /^Teens/ })
      expect(within(teens).getAllByRole('cell')[1]).toHaveTextContent(/^0$/)
      const card = screen.getByText('First 2 days').closest('div.rounded-xl') as HTMLElement
      expect(within(card).getByText('Teens').parentElement).toHaveTextContent('Teens 0')
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('copies only those columns', async () => {
      const writeText = vi.fn((_text: string) => Promise.resolve())
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
      setSession('main,embedded,ag')
      mockUseDay1.mockReturnValue({ data: makeData(0, ['at_camp']), isLoading: false, error: null })

      renderPage()
      fireEvent.click(screen.getByRole('button', { name: /^copy/i }))

      await waitFor(() => expect(writeText).toHaveBeenCalled())
      const [head, first] = (writeText.mock.calls[0]?.[0] ?? '').split('\n')
      expect(head?.split('\t')).toEqual(['Tier', 'Year', 'At Camp', 'Total'])
      expect(first?.split('\t')).toEqual(['Priority', '2026', '10', '10'])
    })
  })

  it('sends a single-session pick into the Day 1 query', () => {
    setSession('main,embedded,ag,quest', { sessionCmId: 1000802 })
    mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

    renderPage()

    expect(mockUseDay1).toHaveBeenCalledWith(2026, 'main,embedded,ag,quest', {
      sessionCmId: 1000802,
      duration: undefined,
    })
  })

  it('sends a duration pick into the Day 1 query', () => {
    setSession('main,embedded,ag,quest', { duration: '1-week' })
    mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

    renderPage()

    expect(mockUseDay1).toHaveBeenCalledWith(2026, 'main,embedded,ag,quest', {
      sessionCmId: undefined,
      duration: '1-week',
    })
  })

  describe('first two days (decision 45)', () => {
    it('labels each hero card "First 2 days"', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

      renderPage()

      expect(screen.getByText('First 2 days')).toBeInTheDocument()
      expect(screen.queryByText('First 24h')).not.toBeInTheDocument()
    })

    it('subtitles the page with the two-day window and a note mark', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

      renderPage()

      const subtitle = screen.getByText(
        /First two days of enrollment at each registration phase opening/
      )
      expect(subtitle.querySelector('sup')).toHaveTextContent('1')
    })

    it('explains the next day in a numbered note', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

      renderPage()

      const note = screen.getByText(
        'Counts the opening day and the next day: in 2023 and 2025 CampMinder dated most opening-day sign-ups the following day.'
      )
      expect(note.closest('li')).toHaveTextContent(/^1\./)
    })
  })
  describe('on a phase opening day the compare reads "updates tomorrow" (ruling 4)', () => {
    /** This year's priority tier (12 so far) against last year's full first two days (40). */
    function openingDayData(openingDay: boolean): Day1Response {
      const tier = (count: number, flag: boolean) => ({
        tier: 'priority' as const,
        tier_label: 'Priority Registration',
        date: '2025-11-12',
        window_start: '2025-11-12T09:00:00-08:00',
        window_end: '2025-11-14T09:00:00-08:00',
        categories: [
          { category: 'at_camp' as const, label: 'At Camp', count },
          { category: 'quest' as const, label: 'Quest', count: 0 },
          { category: 'teen' as const, label: 'Teens', count: 0 },
        ],
        total: { count },
        approximate: false,
        opening_day: flag,
      })
      return {
        year: 2026,
        tiers: [tier(12, openingDay)],
        prior_years: [{ year: 2025, tiers: [tier(40, false)] }],
      }
    }

    it('replaces the hero delta and keeps the count so far', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: openingDayData(true), isLoading: false, error: null })

      renderPage()

      const card = screen.getByText('First 2 days').closest('div.rounded-xl') as HTMLElement
      expect(within(card).getByText('updates tomorrow')).toBeInTheDocument()
      expect(within(card).queryByText(/vs 2025/)).not.toBeInTheDocument()
      expect(within(card).getAllByText('12').length).toBeGreaterThan(0)
    })

    it("marks this year's column for that phase in the comparison table", () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: openingDayData(true), isLoading: false, error: null })

      renderPage()

      // Year sub-headers run Priority, Early, Open; only Priority opens today.
      const [priority2026, early2026, open2026] = screen.getAllByRole('columnheader', {
        name: /^2026/,
      })
      expect(within(priority2026!).getByText('updates tomorrow')).toBeInTheDocument()
      expect(within(early2026!).queryByText('updates tomorrow')).not.toBeInTheDocument()
      expect(within(open2026!).queryByText('updates tomorrow')).not.toBeInTheDocument()
      for (const prior of screen.getAllByRole('columnheader', { name: /^2025/ })) {
        expect(within(prior).queryByText('updates tomorrow')).not.toBeInTheDocument()
      }
    })

    it('keeps the numbered note', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: openingDayData(true), isLoading: false, error: null })

      renderPage()

      expect(
        screen.getByText(
          'Counts the opening day and the next day: in 2023 and 2025 CampMinder dated most opening-day sign-ups the following day.'
        )
      ).toBeInTheDocument()
    })

    it('shows the delta on any other day', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: openingDayData(false), isLoading: false, error: null })

      renderPage()

      expect(screen.getByText(/vs 2025/)).toHaveTextContent('\u221228 vs 2025')
      expect(screen.queryByText('updates tomorrow')).not.toBeInTheDocument()
    })
  })
})
