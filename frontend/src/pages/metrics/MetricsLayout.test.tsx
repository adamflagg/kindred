/**
 * Tests for MetricsLayout component
 * Shared layout with sticky nav that wraps metric routes
 */
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { KIT_LINK } from '../../kit/tokens'
import MetricsLayout from './MetricsLayout'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { AuthContext } from '../../contexts/AuthContext'
import { createMockAuthContext, createMockUser } from '../../test/test-helpers'
import { useMetricsSessions } from '../../hooks/useMetricsSessions'

// Mock useMetricsSessions hook
// The provider maps a stale ?session= through the lineage map (useAuth needs a provider these tests skip).
vi.mock('../../hooks/useSessionLineages', async () => {
  const { lineageMap, loadedLineages } = await import('../../test/lineageFixtures')
  // Session 2 runs in two parts this season (a split)
  const split = lineageMap([
    { year: 2026, cm_id: 1002, key: 'SUM:two', role: 'part' },
    { year: 2026, cm_id: 1003, key: 'SUM:two', role: 'part' },
  ])
  return { useSessionLineages: () => loadedLineages(split) }
})
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: vi.fn(() => ({
    data: [
      {
        cm_id: 1001,
        name: 'Session 1',
        session_type: 'main',
        start_date: '2026-06-15',
      },
      {
        cm_id: 1002,
        name: 'Session 2',
        session_type: 'main',
        start_date: '2026-07-01',
      },
      {
        cm_id: 1003,
        name: 'Session 2 South',
        session_type: 'main',
        start_date: '2026-07-08',
      },
    ],
    isLoading: false,
  })),
}))

// The empty-season gate (PR 4, board 9 A). Default: the season has rows, so pages render.
interface SeasonRowsResult {
  hasRows: boolean | undefined
  allCancelled?: boolean
  isLoading: boolean
  error?: Error | null
  refetch?: () => void
}
const mockSeasonRows = vi.fn((_year: number): SeasonRowsResult => ({
  hasRows: true,
  isLoading: false,
}))
vi.mock('../../hooks/useSeasonHasRows', () => ({
  useSeasonHasRows: (year: number) => mockSeasonRows(year),
}))
const mockFreshness = vi.fn((_year: number): { kind: string } => ({ kind: 'none' }))
vi.mock('../../hooks/useAnalyticsFreshness', () => ({
  useAnalyticsFreshness: (year: number) => mockFreshness(year),
}))
const mockPriorityDate = vi.fn((_year: number): string | undefined => undefined)
vi.mock('../../hooks/useRegistrationDates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useRegistrationDates')>()),
  usePriorityRegDate: (year: number) => mockPriorityDate(year),
}))

const mockSetCurrentYear = vi.fn()
let lastSearch = ''
function LocationProbe() {
  lastSearch = useLocation().search
  return null
}

beforeEach(() => {
  mockSeasonRows.mockReset().mockReturnValue({ hasRows: true, isLoading: false })
  mockFreshness.mockReset().mockReturnValue({ kind: 'none' })
  mockPriorityDate.mockReset().mockReturnValue(undefined)
  mockSetCurrentYear.mockReset()
})

const TestChild = ({ text }: { text: string }) => <div data-testid="child">{text}</div>

const renderWithRouter = (initialPath: string, childText = 'Child Content') => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  const mockYearContext: CurrentYearContextType = {
    currentYear: 2026,
    setCurrentYear: mockSetCurrentYear,
    availableYears: [2026, 2025, 2024],
    isTransitioning: false,
    isYearReady: true,
  }

  const user = createMockUser({ is_admin: true })
  const authCtx = createMockAuthContext({ user })

  return render(
    createElement(
      AuthContext.Provider,
      { value: authCtx },
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialPath]}>
          <LocationProbe />
          <CurrentYearContext value={mockYearContext}>
            <Routes>
              <Route path="/analytics/*" element={<MetricsLayout />}>
                <Route path="registration/*" element={<TestChild text={childText} />} />
                <Route path="retention" element={<TestChild text="Retention" />} />
                <Route path="retention/flow" element={<TestChild text="Session Flow" />} />
                <Route path="retention/bunks" element={<TestChild text="Bunk Analysis" />} />
                <Route path="trends" element={<TestChild text="Trends" />} />
                <Route path="today" element={<TestChild text="Today" />} />
              </Route>
            </Routes>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
}

describe('MetricsLayout printing (#3207 PR 10, ruling #68)', () => {
  it('keeps the tabs and filters off the paper and gives every sheet a header line', () => {
    renderWithRouter('/analytics/registration/overview')

    const chrome = screen.getByRole('link', { name: /trends/i }).closest('[data-app-chrome]')
    expect(chrome).not.toBeNull()
    const head = document.querySelector('[data-print-head]')!
    expect(head).toHaveTextContent('Analytics › Registration › Overview')
    expect(head).toHaveTextContent('Season 2026')
    expect(head).toHaveTextContent('Printed')
    expect(screen.getByTestId('child').closest('[data-app-chrome]')).toBeNull()
  })
})

describe('MetricsLayout', () => {
  it('renders primary navigation tabs', () => {
    renderWithRouter('/analytics/registration/overview')

    expect(screen.getByRole('link', { name: /registration/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /retention/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /trends/i })).toBeInTheDocument()
  })

  it('renders child content via Outlet', () => {
    renderWithRouter('/analytics/registration/overview', 'Registration Content')

    expect(screen.getByTestId('child')).toHaveTextContent('Registration Content')
  })

  it('renders sub-nav for registration routes', () => {
    renderWithRouter('/analytics/registration/overview')

    // Sub-nav items for registration (synagogue removed — data lives in geo tab)
    expect(screen.getByRole('link', { name: /overview/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /geographic/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /synagogue/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /waitlist/i })).toBeInTheDocument()
  })

  it('renders sub-nav with Overview, Session Flow, and Bunk Analysis links for retention routes', () => {
    renderWithRouter('/analytics/retention')

    // Retention sub-nav should show Overview, Session Flow, and Bunk Analysis
    expect(screen.getByRole('link', { name: /overview/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /session flow/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /bunk analysis/i })).toBeInTheDocument()
  })

  it('highlights Overview sub-nav on /analytics/retention', () => {
    renderWithRouter('/analytics/retention')

    const overviewLink = screen.getByRole('link', { name: /overview/i })
    const sessionFlowLink = screen.getByRole('link', { name: /session flow/i })

    expect(overviewLink).toHaveClass('bg-primary')
    expect(sessionFlowLink).not.toHaveClass('bg-primary')
  })

  it('highlights Session Flow sub-nav on /analytics/retention/flow', () => {
    renderWithRouter('/analytics/retention/flow')

    const overviewLink = screen.getByRole('link', { name: /overview/i })
    const sessionFlowLink = screen.getByRole('link', { name: /session flow/i })

    expect(sessionFlowLink).toHaveClass('bg-primary')
    expect(overviewLink).not.toHaveClass('bg-primary')
  })

  it('highlights Bunk Analysis sub-nav on /analytics/retention/bunks', () => {
    renderWithRouter('/analytics/retention/bunks')

    const bunkRetentionLink = screen.getByRole('link', { name: /bunk analysis/i })
    const overviewLink = screen.getByRole('link', { name: /overview/i })
    const sessionFlowLink = screen.getByRole('link', { name: /session flow/i })

    expect(bunkRetentionLink).toHaveClass('bg-primary')
    expect(overviewLink).not.toHaveClass('bg-primary')
    expect(sessionFlowLink).not.toHaveClass('bg-primary')
  })

  it('renders sub-nav for trends routes', () => {
    renderWithRouter('/analytics/trends')

    expect(screen.getByRole('link', { name: /trends/i })).toBeInTheDocument()
    // Trends now has its own sub-nav with Overview
    expect(screen.getByRole('link', { name: /overview/i })).toBeInTheDocument()
  })

  it('titles Analytics › Today "Today", with no sub-nav (#3207 PR 8)', () => {
    renderWithRouter('/analytics/today')
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Overview' })).toBeNull()
  })

  it('renders page header with title for registration', () => {
    renderWithRouter('/analytics/registration/overview')

    expect(screen.getByRole('heading', { name: 'Registration' })).toBeInTheDocument()
  })

  it('renders page header with title for retention', () => {
    renderWithRouter('/analytics/retention')

    expect(screen.getByRole('heading', { name: 'Retention' })).toBeInTheDocument()
  })

  describe('scope line (PR 4, pick 1A: replaces the subtitle)', () => {
    const line = () => screen.getByTestId('metrics-scope-line')

    it('says what Registration Overview counts, under the current filter', () => {
      renderWithRouter('/analytics/registration/overview')
      expect(line()).toHaveTextContent(
        '2026 · At Camp — Quests and Teens not counted · counted in campers · Summer only: Family Camp, B*Mitzvah and winter programs are only on Forecast'
      )
      expect(screen.queryByText(/analyze registration data/i)).not.toBeInTheDocument()
    })

    it('follows the session filter', () => {
      renderWithRouter('/analytics/registration/overview?view=all')
      expect(line()).toHaveTextContent(/^2026 · All Summer · counted in campers · Summer only/)
    })

    it('reads last season into this one on Retention', () => {
      renderWithRouter('/analytics/retention')
      expect(line()).toHaveTextContent(
        /^2025 → 2026 · At Camp — follows 2025's At Camp campers · any summer program in 2026 counts as returning/
      )
      expect(screen.queryByText(/prior year.*current year.*returning/i)).not.toBeInTheDocument()
    })

    it('says the filter does not apply on Bunk Analysis', () => {
      renderWithRouter('/analytics/retention/bunks')
      expect(line()).toHaveTextContent(
        /^2025 → 2026 · every 2025 cabin — the session filter doesn't apply here/
      )
    })

    it.each([
      '/analytics/today',
      '/analytics/registration/overview',
      '/analytics/registration/geo',
      '/analytics/registration/waitlist',
      '/analytics/registration/cancellations',
      '/analytics/trends/velocity',
      '/analytics/registration/day1',
      '/analytics/registration/forecast',
      '/analytics/trends/cancellations',
      '/analytics/trends',
    ])('names every part %s counts when one part of a split is picked', (path) => {
      renderWithRouter(`${path}?session=1003`)
      expect(line()).toHaveTextContent(
        /^(\d{4}(–| → ))?2026 · Session 2 and Session 2 South — other sessions not counted/
      )
    })

    it('names every part Retention follows when one part of a split is picked', () => {
      renderWithRouter('/analytics/retention?session=1003')
      expect(line()).toHaveTextContent(
        /^2025 → 2026 · Session 2 and Session 2 South — follows 2025's Session 2 and Session 2 South campers/
      )
    })

    it('names the picked session alone where a page counts it alone, or it has no parts', () => {
      const { unmount } = renderWithRouter('/analytics/registration/availability?session=1003')
      expect(line()).toHaveTextContent(/^2026 · Session 2 South — other sessions not counted/)
      unmount()
      renderWithRouter('/analytics/today?session=1001')
      expect(line()).toHaveTextContent(/^2026 · Session 1 — other sessions not counted/)
    })

    it('stays on an empty season', () => {
      mockSeasonRows.mockReturnValue({ hasRows: false, isLoading: false })
      renderWithRouter('/analytics/registration/overview')
      expect(line()).toHaveTextContent(/^2026 · At Camp/)
    })
  })

  it('renders sticky nav container', () => {
    renderWithRouter('/analytics/registration/overview')

    // The nav container should have sticky positioning class
    const stickyContainer = document.querySelector('.sticky')
    expect(stickyContainer).toBeInTheDocument()
  })

  it('highlights correct primary tab based on route', () => {
    renderWithRouter('/analytics/retention')

    const retentionLink = screen.getByRole('link', { name: /^retention$/i })
    const registrationLink = screen.getByRole('link', {
      name: /registration/i,
    })

    expect(retentionLink).toHaveClass('bg-primary')
    expect(registrationLink).not.toHaveClass('bg-primary')
  })

  describe('MetricsSessionProvider integration', () => {
    it('renders session selector via MetricsSessionProvider', () => {
      renderWithRouter('/analytics/registration/overview')

      // The session selector should be rendered (via MetricsTypeTabs)
      expect(screen.getByText('At Camp')).toBeInTheDocument()
    })

    it('session selector is present on all metric tabs', () => {
      // Test that it's present on registration
      renderWithRouter('/analytics/registration/overview')
      expect(screen.getByText('At Camp')).toBeInTheDocument()
    })
  })

  describe('empty season (PR 4, board 9 A)', () => {
    it('asks about the viewed season', () => {
      renderWithRouter('/analytics/registration/overview')
      expect(mockSeasonRows).toHaveBeenCalledWith(2026)
    })

    it('replaces every page body with the empty state, keeping header, tabs, sub-nav and picker', () => {
      mockSeasonRows.mockReturnValue({ hasRows: false, isLoading: false })
      renderWithRouter('/analytics/registration/overview', 'Registration Content')
      expect(screen.queryByTestId('child')).not.toBeInTheDocument()
      expect(screen.getByText(/No enrollments yet for 2026/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'view 2025' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Registration' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /geographic/i })).toBeInTheDocument()
      expect(screen.getByText('At Camp')).toBeInTheDocument()
    })

    it('says so when camp cancelled the whole season', () => {
      mockSeasonRows.mockReturnValue({ hasRows: false, allCancelled: true, isLoading: false })
      renderWithRouter('/analytics/registration/overview', 'Registration Content')
      expect(screen.getByText(/All of 2026’s sessions were cancelled/)).toBeInTheDocument()
    })

    it('does the same on Retention and Trends pages', () => {
      mockSeasonRows.mockReturnValue({ hasRows: false, isLoading: false })
      renderWithRouter('/analytics/retention/bunks')
      expect(screen.queryByTestId('child')).not.toBeInTheDocument()
      expect(screen.getByText(/No enrollments yet for 2026/)).toBeInTheDocument()
    })

    // ub:PR#3219:0 (owner, 2026-10-25): the check fails closed. On an error it shows an error, never a
    // normal-looking page (or the empty state), and "Try again" re-asks.
    it('shows an error, not the page or the empty state, when the count fails', () => {
      const refetch = vi.fn()
      mockSeasonRows.mockReturnValue({
        hasRows: undefined,
        isLoading: false,
        error: new Error('boom'),
        refetch,
      })
      renderWithRouter('/analytics/registration/overview')
      expect(screen.queryByTestId('child')).not.toBeInTheDocument()
      expect(screen.queryByText(/No enrollments yet/)).not.toBeInTheDocument()
      expect(screen.queryByTestId('season-rows-loading')).not.toBeInTheDocument()
      expect(screen.getByText(/Failed to load .*boom/)).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Registration' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(refetch).toHaveBeenCalled()
    })

    it('keeps the page when only a later recount of the season fails', () => {
      mockSeasonRows.mockReturnValue({
        hasRows: true,
        isLoading: false,
        error: new Error('boom'),
        refetch: vi.fn(),
      })
      renderWithRouter('/analytics/registration/overview')
      expect(screen.getByTestId('child')).toBeInTheDocument()
      expect(screen.queryByText(/Failed to load/)).not.toBeInTheDocument()
    })

    it('shows no page and no empty state while the count loads, so no zeros flash', () => {
      mockSeasonRows.mockReturnValue({ hasRows: undefined, isLoading: true })
      renderWithRouter('/analytics/registration/overview')
      expect(screen.queryByTestId('child')).not.toBeInTheDocument()
      expect(screen.queryByText(/No enrollments yet/)).not.toBeInTheDocument()
      expect(screen.getByTestId('season-rows-loading')).toBeInTheDocument()
    })

    it('says the season has not synced when its enrollment sync never ran', () => {
      mockSeasonRows.mockReturnValue({ hasRows: false, isLoading: false })
      mockFreshness.mockReturnValue({ kind: 'never' })
      renderWithRouter('/analytics/registration/overview')
      expect(screen.getByText(/2026 hasn.t synced from CampMinder yet/)).toBeInTheDocument()
    })

    it('names the configured priority date', () => {
      mockSeasonRows.mockReturnValue({ hasRows: false, isLoading: false })
      mockPriorityDate.mockReturnValue('2099-11-11')
      renderWithRouter('/analytics/registration/overview')
      expect(mockPriorityDate).toHaveBeenCalledWith(2026)
      expect(screen.getByText(/Priority registration opens .*Nov 11\./)).toBeInTheDocument()
    })

    it('does not ask for the priority date while the season has rows', () => {
      renderWithRouter('/analytics/registration/overview')
      expect(mockPriorityDate).not.toHaveBeenCalledWith(2026)
    })

    it('"view 2025" sets ?year=2025, keeps the other params, and never saves the season', () => {
      mockSeasonRows.mockReturnValue({ hasRows: false, isLoading: false })
      renderWithRouter('/analytics/registration/overview?session=1001&view=quests')
      fireEvent.click(screen.getByRole('button', { name: 'view 2025' }))
      const s = new URLSearchParams(lastSearch)
      expect(s.get('year')).toBe('2025')
      expect(s.get('session')).toBe('1001')
      expect(s.get('view')).toBe('quests')
      expect(mockSetCurrentYear).not.toHaveBeenCalled()
    })
  })
})

describe('MetricsLayout — a saved link to a length this season did not run as a camp session', () => {
  // A teen program runs 24 days; camp runs 3 weeks. Teen programs are not in a length, so 4 Week+ is no program.
  const lengthSessions = [
    {
      cm_id: 1,
      name: 'Session 1',
      session_type: 'main',
      start_date: '2026-06-15',
      end_date: '2026-07-05',
    },
    {
      cm_id: 2,
      name: 'Teen program',
      session_type: 'tli',
      start_date: '2026-07-11',
      end_date: '2026-08-03',
    },
  ]
  beforeEach(() => {
    vi.mocked(useMetricsSessions).mockReturnValue({
      data: lengthSessions,
      isLoading: false,
    } as unknown as ReturnType<typeof useMetricsSessions>)
  })

  it.each(['overview', 'geo', 'waitlist', 'availability', 'cancellations'])(
    'Registration %s says there is no such program and draws no page',
    (page) => {
      renderWithRouter(`/analytics/registration/${page}?duration=4-week%2B`)
      expect(screen.queryByTestId('child')).not.toBeInTheDocument()
      const line = screen.getByText(/No camp session of 4\+ weeks in 2026\./)
      expect(line.parentElement).toHaveTextContent('Teen programs are under Teens.')
    }
  )

  it('sets the sentence at the size of the link in it', () => {
    renderWithRouter('/analytics/registration/overview?duration=4-week%2B')
    const line = screen.getByText(/Teen programs are under/)
    const size = KIT_LINK.split(' ').find((c) => /^text-\[\d/.test(c)) ?? 'no size'
    expect(line).toHaveClass(size)
    expect(screen.getByRole('link', { name: 'Teens' })).toHaveClass(size)
  })

  it('links Teens to the same page, season and compare year, as teens with no length', () => {
    renderWithRouter(
      '/analytics/registration/overview?duration=4-week%2B&year=2026&compare=2025&view=all'
    )
    const link = screen.getByRole('link', { name: 'Teens' })
    const url = new URL(link.getAttribute('href') ?? '', 'http://x')
    expect(url.pathname).toBe('/analytics/registration/overview')
    expect(url.searchParams.get('view')).toBe('teens')
    expect(url.searchParams.has('duration')).toBe(false)
    expect(url.searchParams.get('year')).toBe('2026')
    expect(url.searchParams.get('compare')).toBe('2025')
  })

  it('keeps the plain no program where nothing of the length ran, teens included', () => {
    renderWithRouter('/analytics/registration/overview?duration=2.5-week')
    expect(screen.getByText('No 2.5-week program in 2026')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Teens' })).not.toBeInTheDocument()
  })

  it('does not count a teen program CampMinder no longer returns', () => {
    vi.mocked(useMetricsSessions).mockReturnValue({
      data: [lengthSessions[0], { ...lengthSessions[1], retired_at: '2026-11-03 00:00:00.000Z' }],
      isLoading: false,
    } as unknown as ReturnType<typeof useMetricsSessions>)
    renderWithRouter('/analytics/registration/overview?duration=4-week%2B')
    expect(screen.getByText('No 4-week+ program in 2026')).toBeInTheDocument()
  })

  it('draws the page for a length camp does run, and with no length picked', () => {
    renderWithRouter('/analytics/registration/overview?duration=3-week')
    expect(screen.getByTestId('child')).toBeInTheDocument()
    cleanup()
    renderWithRouter('/analytics/registration/overview?view=teens')
    expect(screen.getByTestId('child')).toBeInTheDocument()
  })

  it.each(['velocity', 'cancellations'])(
    'Trends > %s says it too: its cards read this season',
    (tab) => {
      renderWithRouter(`/analytics/trends/${tab}?duration=2.5-week`)
      expect(screen.getByText('No 2.5-week program in 2026')).toBeInTheDocument()
    }
  )

  it('never reads a sessions list that did not load as no program', () => {
    vi.mocked(useMetricsSessions).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useMetricsSessions>)
    renderWithRouter('/analytics/registration/overview?duration=3-week')
    expect(screen.getByTestId('child')).toBeInTheDocument()
  })

  it('leaves Today, which says so itself, and the multi-season pages alone', () => {
    renderWithRouter('/analytics/today?duration=4-week%2B')
    expect(screen.getByTestId('child')).toBeInTheDocument()
    cleanup()
    renderWithRouter('/analytics/trends?duration=4-week%2B')
    expect(screen.getByTestId('child')).toBeInTheDocument()
  })
})
