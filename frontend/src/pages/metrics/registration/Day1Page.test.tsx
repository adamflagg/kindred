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
import { downloadCsv } from '../../../utils/csvExport'

vi.mock('../../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))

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

vi.mock('../../../hooks/useSessionLineages', () => ({
  useSessionLineages: () => ({ data: undefined }),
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
    pickedSessions: pick.sessionCmId ?? null,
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
      const card = screen.getByText('First 24 hours').closest('div.rounded-xl') as HTMLElement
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
      const card = screen.getByText('First 24 hours').closest('div.rounded-xl') as HTMLElement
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

  describe('the first 24 hours (owner, 2026-12-22)', () => {
    it('labels each hero card "First 24 hours"', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

      renderPage()

      expect(screen.getByText('First 24 hours')).toBeInTheDocument()
    })

    it('subtitles the page with the 24-hour window and a note mark', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

      renderPage()

      const subtitle = screen.getByText(
        /Campers who applied in the first 24 hours of each registration phase/
      )
      expect(subtitle.querySelector('sup')).toHaveTextContent('1')
    })

    it('says who counts, and that nobody waits for approval, in a numbered note', () => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({ data: makeData(0), isLoading: false, error: null })

      renderPage()

      const note = screen.getByText(
        'Counts each camper who applied from the opening day until 9am the next morning, by when the family sent the application in, not when they started the form. Waitlisted and not yet approved campers are included; an unfinished registration is not. A camper in two programs counts in both rows and once in Total.'
      )
      expect(note.closest('li')).toHaveTextContent(/^1\./)
    })
  })

  describe('beside a season that cancelled a session (owner, Jan 1, 2027)', () => {
    const tier = (count: number) => ({
      tier: 'priority' as const,
      tier_label: 'Priority Registration',
      date: '2025-11-12',
      window_start: '2025-11-12T09:00:00-08:00',
      window_end: '2025-11-13T09:00:00-08:00',
      categories: [{ category: 'at_camp' as const, label: 'At Camp', count }],
      total: { count },
      approximate: false,
    })
    const taste = { cm_id: 1000401, name: 'Taste of Camp', session_type: 'embedded' }
    const show = (prior: object, older: object = {}) => {
      setSession('main,embedded,ag,quest')
      mockUseDay1.mockReturnValue({
        data: {
          year: 2026,
          tiers: [tier(1100)],
          prior_years: [
            { year: 2025, tiers: [tier(950)], ...prior },
            { year: 2024, tiers: [tier(900)], ...older },
          ],
        },
        isLoading: false,
        error: null,
      })
      return renderPage().container
    }

    it('keeps everyone in the figure, and the change compares the others', () => {
      const page = show({ this_year: [tier(1000)], not_compared: { this_year: [taste] } })
      expect(page).toHaveTextContent('+50 vs 2025')
      expect(page).toHaveTextContent('1,100')
      expect(page).toHaveTextContent(
        'Not compared: Taste of Camp was cancelled in 2025, so it is not in “vs 2025”.'
      )
      fireEvent.click(screen.getByRole('button', { name: /CSV/ }))
      expect(vi.mocked(downloadCsv).mock.lastCall![0]).toMatch(/so it is not in “vs 2025”\."$/)
    })

    it('names both earlier seasons that leave out what this one cancelled', () => {
      const page = show({ not_compared: { prior: [taste] } }, { not_compared: { prior: [taste] } })
      expect(page).toHaveTextContent(
        'Not compared: Taste of Camp was cancelled in 2026, so 2025 and 2024 leave it out too.'
      )
    })

    it('shows no change against a season camp cancelled whole', () => {
      const page = show({
        tiers: [tier(0)],
        not_compared: { cancelled_seasons: [2025], nothing_left: true },
      })
      expect(page).toHaveTextContent('2025 is not compared: all its sessions were cancelled.')
      expect(page).not.toHaveTextContent('vs 2025')
    })
  })

  // Owner, 2026-12-22: an application counts the moment it is sent in, so nothing waits for approval and
  // the compare never reads "updates tomorrow".
  it('compares with last year on every day, the opening day included', () => {
    const tier = (count: number) => ({
      tier: 'priority' as const,
      tier_label: 'Priority Registration',
      date: '2025-11-12',
      window_start: '2025-11-12T09:00:00-08:00',
      window_end: '2025-11-13T09:00:00-08:00',
      categories: [{ category: 'at_camp' as const, label: 'At Camp', count }],
      total: { count },
      approximate: false,
    })
    setSession('main,embedded,ag,quest')
    mockUseDay1.mockReturnValue({
      data: { year: 2026, tiers: [tier(12)], prior_years: [{ year: 2025, tiers: [tier(40)] }] },
      isLoading: false,
      error: null,
    })

    renderPage()

    expect(screen.getByText(/vs 2025/)).toHaveTextContent('\u221228 vs 2025')
    expect(screen.queryByText('updates tomorrow')).not.toBeInTheDocument()
  })

  describe('the sessions an earlier season adds to the picked one', () => {
    const LINE = /To compare fairly/
    type Added = NonNullable<Day1Response['prior_years'][number]['added_in']>

    function withPriors(...priors: Array<[number, Added]>) {
      setSession('main,embedded,ag', { sessionCmId: 1002 })
      mockUseMetricsSession.mockReturnValue({
        ...mockUseMetricsSession(),
        sessions: [{ cm_id: 1002, name: 'Session 2' }],
      })
      const data = makeData(0, ['at_camp'])
      data.prior_years = priors.map(([year, added_in]) => ({ year, tiers: data.tiers, added_in }))
      mockUseDay1.mockReturnValue({ data, isLoading: false, error: null })
      renderPage()
    }

    it('names each one above the cards, with its own count', () => {
      withPriors(
        [2025, [{ name: 'Session 2a', prior: 30, folded: true }]],
        [2024, [{ name: 'Session 2a', prior: 25, folded: true }]]
      )
      const line = screen.getByText(LINE)
      expect(line).toHaveTextContent(
        'To compare fairly, earlier seasons of Session 2 also count sessions that ran during the same dates and aren’t offered in 2026: Session 2a (30) in 2025, and Session 2a (25) in 2024.'
      )
      expect(
        line.compareDocumentPosition(screen.getByText('First 24 hours')) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })

    // The cards and the table show one phase at a time, so a bare total reads as part of a card's figure
    it.each([
      ['two seasons', [2025, 2024]],
      ['one season', [2025]],
    ])('says its counts are for all three phases together: %s', (_, years) => {
      withPriors(
        ...years.map((year): [number, Added] => [
          year,
          [{ name: 'Session 2a', prior: 30, folded: true }],
        ])
      )
      expect(screen.getByText(LINE).textContent).toMatch(
        / Numbers in brackets count all three phases together\.$/
      )
    })

    it('says nothing when no season added any', () => {
      withPriors([2025, []], [2024, []])
      expect(screen.queryByText(LINE)).not.toBeInTheDocument()
    })
  })
})
