/**
 * Registration › Overview: Total Cancelled carries the numbered note that says what it counts
 * (decision 11, #3207), never hover text, and the cards read with separators (decision 43).
 */
import { compile } from 'tailwindcss'
import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

import { setSessionNames } from '../../../utils/sessionNameBook'
import RegistrationOverview from './RegistrationOverview'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { loadedLineages } from '../../../test/lineageFixtures'

vi.mock('../../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../../hooks/useOverviewPairs', () => ({
  useOverviewPairs: () => ({ data: undefined }),
}))

const mockData = {
  year: 2026,
  total_enrolled: 1120,
  total_waitlisted: 85,
  total_cancelled: 1160,
  by_gender: [],
  by_grade: [],
  by_session: [],
  by_years_at_camp: [],
  new_vs_returning: {
    new_count: 290,
    returning_count: 830,
    new_percentage: 25.9,
    returning_percentage: 74.1,
  },
}

vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(() => ({
    primary: { data: mockData, isLoading: false, error: null },
    comparison: null,
  })),
}))

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
}))

vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), drilldownModal: null })),
}))

vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: vi.fn(() => ({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: null,
    isComparing: false,
    durationParam: undefined,
    filterOptions: {},
  })),
}))

describe('RegistrationOverview — Total Cancelled note and formatting (decisions 11, 43)', () => {
  it('marks Total Cancelled with note 1 and lists the final-status definition at the foot', () => {
    const { container } = render(<RegistrationOverview />)
    const title = screen.getByText('Total Cancelled', { selector: 'p' })
    expect(title.querySelector('sup')?.textContent).toBe('1')
    expect(screen.getByText(/whose status in CampMinder is Cancelled now/)).toHaveTextContent(
      'A camper who only moved inside a session'
    )
    expect(container.querySelector('sup[title]')).toBeNull()
  })

  it('reads the cards with thousands separators', () => {
    render(<RegistrationOverview />)
    expect(screen.getByText('1,120')).toBeInTheDocument()
    expect(screen.getByText('1,160')).toBeInTheDocument()
  })
})

describe('RegistrationOverview — busy cue and Try again (D-UNCOVERED)', () => {
  it('dims the previous numbers under "Loading 2026…" while the next season loads', () => {
    vi.mocked(useComparisonRegistrationData).mockReturnValueOnce({
      primary: {
        data: mockData,
        isLoading: false,
        error: null,
        isPlaceholderData: true,
        refetch: vi.fn(),
      },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<RegistrationOverview />)
    expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
    expect(screen.getByText('1,120').closest('[inert]')).not.toBeNull()
  })

  it('offers Try again on an error, which refetches', () => {
    const refetch = vi.fn()
    vi.mocked(useComparisonRegistrationData).mockReturnValueOnce({
      primary: { data: undefined, isLoading: false, error: new Error('timeout'), refetch },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<RegistrationOverview />)
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })
  it('dims the page under "Loading 2024…" while a newly picked compare year loads', () => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2024,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: {
        data: mockData,
        isLoading: false,
        error: null,
        isPlaceholderData: false,
        refetch: vi.fn(),
      },
      // The compare query keeps 2025's result on screen while 2024 loads
      comparison: { data: { ...mockData, year: 2025 }, isPlaceholderData: true },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<RegistrationOverview />)
    expect(screen.getByText('Loading 2024…')).toBeInTheDocument()
    expect(screen.getAllByText('1,120')[0]?.closest('[inert]')).not.toBeNull()
  })
})

describe('RegistrationOverview — one numbered note list in page order (decisions 11, 12)', () => {
  const footNotes = (container: HTMLElement) => {
    const lists = container.querySelectorAll('ol')
    return Array.from(lists).flatMap((ol) =>
      Array.from(ol.querySelectorAll('li')).map((li) => li.textContent)
    )
  }

  it('lists Cancelled as 1, the age chart as 2 and the Summers at Camp average as 3 in one list', () => {
    const by_age = ['5-7', '8-10', '11-13', '14-16', '17+', 'none'].map((band) => ({
      band,
      count: band === '8-10' ? 1120 : 0,
      percentage: band === '8-10' ? 100 : 0,
    }))
    vi.mocked(useComparisonRegistrationData).mockReturnValueOnce({
      primary: {
        data: { ...mockData, average_summers_at_camp: 2.6, by_age },
        isLoading: false,
        error: null,
      },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    const { container } = render(<RegistrationOverview />)
    expect(container.querySelectorAll('ol')).toHaveLength(1)
    const notes = footNotes(container)
    expect(notes).toHaveLength(3)
    expect(notes[0]).toMatch(/^1\..*Cancelled now/)
    expect(notes[1]).toMatch(/^2\..*season year minus the birth year/)
    expect(notes[2]).toMatch(/^3\..*Years at Camp/)
  })

  it('leaves the average note out when there is no average', () => {
    const { container } = render(<RegistrationOverview />)
    const notes = footNotes(container)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatch(/^1\..*Cancelled now/)
  })
})

describe('RegistrationOverview — pairing waits for the session lineage map (session lineages PR3)', () => {
  const comparing = () => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data: mockData, isLoading: false, error: null, refetch: vi.fn() },
      comparison: { data: mockData, isLoading: false, error: null },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  }

  it('shows the loading state, not a name-paired comparison, while the map loads', () => {
    comparing()
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<RegistrationOverview />)
    expect(screen.getByText('Loading registration data...')).toBeInTheDocument()
    expect(screen.queryByText('Total Cancelled', { selector: 'p' })).not.toBeInTheDocument()
  })

  it('offers Try again when the map fails to load, which refetches it', () => {
    comparing()
    const refetch = vi.fn()
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('timeout'),
      refetch,
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<RegistrationOverview />)
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it.each(['the lineage map', 'the compare year'])(
    'keeps the comparison under one line when only a later refresh of %s fails',
    (read) => {
      comparing()
      const refetch = vi.fn()
      const failed = { error: new Error('timeout'), refetch }
      vi.mocked(useSessionLineages).mockReturnValue({
        ...loadedLineages(),
        ...(read === 'the lineage map' ? failed : {}),
      } as unknown as ReturnType<typeof useSessionLineages>)
      if (read === 'the compare year') {
        vi.mocked(useComparisonRegistrationData).mockReturnValue({
          primary: { data: mockData, isLoading: false, error: null, refetch: vi.fn() },
          comparison: { data: mockData, isLoading: false, ...failed },
        } as unknown as ReturnType<typeof useComparisonRegistrationData>)
      }
      render(<RegistrationOverview />)
      expect(screen.queryByText(/Failed to load/)).toBeNull()
      expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
      screen.getByRole('button', { name: 'Try again' }).click()
      expect(refetch).toHaveBeenCalledTimes(1)
    }
  )

  it.each([false, true])(
    'keeps this season when the compare year was never read (pairing failed too: %s), and asks only for what failed',
    (pairingFailed) => {
      comparing()
      const [refetch, primaryRefetch, retrySessionsRun, mapRefetch] = [
        vi.fn(),
        vi.fn(),
        vi.fn(),
        vi.fn(),
      ]
      vi.mocked(useComparisonRegistrationData).mockReturnValue({
        primary: { data: mockData, isLoading: false, error: null, refetch: primaryRefetch },
        comparison: { data: undefined, isLoading: false, error: new Error('down'), refetch },
      } as unknown as ReturnType<typeof useComparisonRegistrationData>)
      if (pairingFailed) {
        const session = vi.mocked(useMetricsSession).getMockImplementation()?.()
        vi.mocked(useMetricsSession).mockReturnValue({
          ...session,
          sessionsRunError: new Error('down'),
          retrySessionsRun,
        } as unknown as ReturnType<typeof useMetricsSession>)
        vi.mocked(useSessionLineages).mockReturnValue({
          data: undefined,
          isLoading: false,
          error: new Error('down'),
          refetch: mapRefetch,
        } as unknown as ReturnType<typeof useSessionLineages>)
      }
      render(<RegistrationOverview />)
      expect(screen.queryByText(/Failed to load/)).toBeNull()
      expect(screen.getAllByText("Couldn't load 2025, so nothing is compared.")).toHaveLength(1)
      expect(screen.getByText('1,120')).toBeInTheDocument()
      screen.getByRole('button', { name: 'Try again' }).click()
      expect(refetch).toHaveBeenCalledTimes(1)
      expect(primaryRefetch).not.toHaveBeenCalled()
      expect(retrySessionsRun).toHaveBeenCalledTimes(pairingFailed ? 1 : 0)
      expect(mapRefetch).toHaveBeenCalledTimes(pairingFailed ? 1 : 0)
    }
  )

  it('keeps this season, waiting, while Try again asks for the compare year and the lineage map', () => {
    comparing()
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data: mockData, isLoading: false, error: null, refetch: vi.fn() },
      comparison: {
        data: undefined,
        isLoading: true,
        isFetched: true,
        error: null,
        refetch: vi.fn(),
      },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<RegistrationOverview />)
    expect(screen.queryByText('Loading registration data...')).toBeNull()
    expect(screen.getByText('1,120')).toBeInTheDocument()
    expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
  })

  it('asks for the session lists that failed, not only for a map that is already here', () => {
    comparing()
    const retrySessionsRun = vi.fn()
    const session = vi.mocked(useMetricsSession).getMockImplementation()?.()
    vi.mocked(useMetricsSession).mockReturnValue({
      ...session,
      sessionsRunError: new Error('timeout'),
      retrySessionsRun,
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useSessionLineages).mockReturnValue({
      ...loadedLineages(),
      error: new Error('timeout'),
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<RegistrationOverview />)
    expect(screen.getByText(/Failed to load session pairing data/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(retrySessionsRun).toHaveBeenCalledTimes(1)
  })
})

describe('RegistrationOverview: one season draws its charts in pairs, with no gap', () => {
  const session = (cm_id: number, name: string) => ({
    session_cm_id: cm_id,
    session_name: name,
    count: 10,
    capacity: null,
    utilization: null,
  })
  const full = {
    ...mockData,
    by_grade: [{ grade: 5, count: 10, percentage: 100 }],
    by_age: [{ band: '8-10', count: 10, percentage: 100 }],
    by_session: [session(9100001, 'Session 1')],
    by_session_length_by_session: [
      { length_category: '1-week', sessions: [session(9100001, 'Session 1')] },
    ],
    by_gender_by_session_length: [
      { length_category: '1-week', by_gender: { 'Girl/woman': 10 }, total: 10 },
    ],
  }
  const show = (data: object, selectedSessionCmId: number | null) => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: null,
      isComparing: false,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data, isLoading: false, error: null },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<RegistrationOverview />)
    const grid = screen.getByText('Enrollment by Age').closest('.grid')!
    return { grid, titles: [...grid.querySelectorAll('h3')].map((h) => h.textContent) }
  }

  it('puts all six charts in one grid, Age beside Session', () => {
    expect(show(full, null).titles).toEqual([
      'New vs Returning Campers',
      'Enrollment by Grade',
      expect.stringContaining('Enrollment by Age'),
      'Enrollment by Session',
      'Enrollment by Session Length',
      'Gender by Session Length',
    ])
  })

  it('a picked session leaves three, and the last fills its row', async () => {
    const { grid, titles } = show(full, 9100001)
    expect(titles).toHaveLength(3)
    // Compiled, because Tailwind drops a class it doesn't know without a word
    const { build } = await compile('@theme { --breakpoint-lg: 64rem; } @tailwind utilities;')
    const css = build([...grid.classList].filter((c) => c.includes('col-span'))).replace(
      /\s+/g,
      ' '
    )
    expect(css).toContain(':last-child:nth-child(odd) { grid-column: span 2 / span 2;')
  })
})

describe('RegistrationOverview: a length counts At Camp sessions only', () => {
  const LINE = 'At Camp sessions only: Quests and Teens have no length here.'
  const lengths = {
    ...mockData,
    by_session_length_by_session: [
      {
        length_category: '1-week',
        total: 10,
        sessions: [
          { session_cm_id: 9100001, session_name: 'Session 1', count: 10, session_type: 'main' },
        ],
      },
    ],
    by_gender_by_session_length: [
      { length_category: '1-week', by_gender: { 'Girl/woman': 10 }, total: 10 },
    ],
  }
  const show = (types: string[], data: object, comparison: object | null = null) => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: types,
      compareYear: comparison && 2025,
      isComparing: comparison !== null,
      durationParam: undefined,
      filterOptions: {},
      viewMode: 'all',
      selectedTeenType: null,
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data, isLoading: false, error: null },
      comparison: comparison && { data: comparison },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages() as unknown as ReturnType<typeof useSessionLineages>
    )
    render(<RegistrationOverview />)
  }
  const lineUnder = (title: string) =>
    within(screen.getByText(title).closest('.card-lodge') as HTMLElement).queryByText(LINE)
  const SUMMER = ['main', 'embedded', 'ag', 'quest', 'scit', 'tli']

  it('All Summer says so under both length charts', () => {
    show(SUMMER, lengths)
    expect(lineUnder('Enrollment by Session Length')).toBeInTheDocument()
    expect(lineUnder('Gender by Session Length')).toBeInTheDocument()
  })

  it("and under each season's when comparing", () => {
    show(SUMMER, { ...lengths, year: 2026 }, { ...lengths, year: 2025 })
    expect(screen.getAllByText(LINE)).toHaveLength(4)
  })

  it('names a camp session in the length bars as staff do', () => {
    setSessionNames([
      {
        year: 2026,
        cm_id: 1,
        name: 'Session 2',
        session_type: 'main',
        parent_id: 0,
        short_name: 'Session Two',
        tiny_name: '',
      },
    ])
    show(SUMMER, {
      ...lengths,
      by_session_length_by_session: [
        {
          length_category: '3-week',
          total: 4,
          sessions: [{ session_cm_id: 1, session_name: 'Session 2', count: 4 }],
        },
      ],
    })
    const chart = screen.getByText('Enrollment by Session Length').closest('.card-lodge')
    expect(chart).toHaveTextContent('Session Two')
    expect(chart).not.toHaveTextContent('Session 2')
    setSessionNames([])
  })

  it('At Camp needs no such line', () => {
    show(['main', 'embedded', 'ag'], lengths)
    expect(screen.getByText('Enrollment by Session Length')).toBeInTheDocument()
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })

  it('Quests has no length to chart, so there are no length charts', () => {
    show(['quest'], {
      ...lengths,
      by_session_length_by_session: [],
      by_gender_by_session_length: [],
    })
    expect(screen.queryByText(/Session Length/)).not.toBeInTheDocument()
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })
})

describe('RegistrationOverview: Length Enrollment Comparison', () => {
  const len = (
    category: string,
    sessions: Array<[number, string, number] | [number, string, number, string]>
  ) => ({
    length_category: category,
    total: sessions.reduce((n, [, , c]) => n + c, 0),
    sessions: sessions.map(([session_cm_id, session_name, count, session_type]) => ({
      session_cm_id,
      session_name,
      count,
      session_type: session_type ?? 'main',
    })),
  })
  const thisYear = {
    ...mockData,
    year: 2027,
    total_enrolled: 120,
    by_session_length_by_session: [
      len('2-week', [[1, 'Session 2', 70]]),
      len('2.5-week', [[2, 'Session 5', 50]]),
    ],
  }
  const lastYear = {
    ...mockData,
    year: 2026,
    total_enrolled: 100,
    by_session_length_by_session: [len('2-week', [[11, 'Session 2', 60]])],
  }
  const show = (primary: object, comparison: object, extra: object = {}) => {
    vi.mocked(useCurrentYear).mockReturnValue({ currentYear: 2027 } as ReturnType<
      typeof useCurrentYear
    >)
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2026,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
      viewMode: 'sessions',
      selectedSession: undefined,
      selectedDuration: null,
      selectedTeenType: null,
      ...extra,
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data: primary, isLoading: false, error: null, refetch: vi.fn() },
      comparison: { data: comparison, isLoading: false, error: null },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages() as unknown as ReturnType<typeof useSessionLineages>
    )
    render(<RegistrationOverview />)
  }

  it('is the old by-length table, retitled, directly under Session Enrollment Comparison', () => {
    show(thisYear, lastYear)
    const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    const at = titles.indexOf('Length Enrollment Comparison')
    expect(at).toBeGreaterThan(-1)
    expect(titles[at - 1]).toBe('Session Enrollment Comparison')
    expect(titles).not.toContain('Gender by Session Length Comparison')
  })

  it('adds the lengths up as At Camp, says no match, and makes the sum add up', () => {
    show(thisYear, lastYear)
    const table = screen.getByText('Length Enrollment Comparison').closest('div.overflow-hidden')!
    const total = within(table as HTMLElement)
      .getByRole('cell', { name: 'At Camp' })
      .closest('tr')!
    expect(total).toHaveTextContent('120')
    expect(total).toHaveTextContent('60')
    expect(table).toHaveTextContent('no match')
    expect(table).toHaveTextContent("At Camp: +10, plus 2.5 weeks' 50 with no match, make +60.")
  })

  it('names the camper-sessions when they are not the campers Total Enrolled counts', () => {
    show({ ...thisYear, total_enrolled: 110 }, { ...lastYear, total_enrolled: 55 })
    expect(
      screen.getByText(
        'Counts camper-sessions: a camper in two sessions counts in each, so the totals run higher than Total Enrolled (110 and 55).'
      )
    ).toBeInTheDocument()
  })

  it('leaves the same room over its note as under it, on the edge of the first column (owner, 2027-01-01)', () => {
    show({ ...thisYear, total_enrolled: 110 }, { ...lastYear, total_enrolled: 55 })
    const words = screen.getByText(/^Counts camper-sessions.*\(110 and 55\)\.$/).parentElement
    expect(words).not.toHaveClass('pt-2')
    expect(words?.parentElement).toHaveClass('px-4', 'py-2.5', 'border-t')
    const card = screen.getByText('Length Enrollment Comparison').closest('.card-lodge')
    expect(card?.querySelector('tbody td')).toHaveClass('first:pl-4')
  })

  it('hides itself when one length is all there is, as it would only repeat the cards', () => {
    show(
      { ...thisYear, by_session_length_by_session: [len('2-week', [[1, 'Session 2', 70]])] },
      lastYear
    )
    expect(screen.queryByText('Length Enrollment Comparison')).not.toBeInTheDocument()
  })

  it('is left out with no compare year', () => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main'],
      compareYear: null,
      isComparing: false,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data: thisYear, isLoading: false, error: null },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<RegistrationOverview />)
    expect(screen.queryByText('Length Enrollment Comparison')).not.toBeInTheDocument()
  })

  const allSummerYear = (campCount: number) => ({
    ...thisYear,
    by_session_length_by_session: [
      len('2-week', [
        [1, 'Session 2', campCount],
        [3, 'Quest A', 30, 'quest'],
      ]),
      len('2.5-week', [[2, 'Session 5', 50]]),
      len('3-week', [[4, 'Teen Program', 25, 'tli']]),
    ],
  })

  it('counts camp sessions only in All Summer, labelled At Camp, with no Total Enrolled comparison', () => {
    show(allSummerYear(70), lastYear, { viewMode: 'all' })
    const table = screen.getByText('Length Enrollment Comparison').closest('div.overflow-hidden')!
    const total = within(table as HTMLElement)
      .getByRole('cell', { name: 'At Camp' })
      .closest('tr')!
    // 70 + 50 camp campers; the quest (30) and the teen program (25) are not counted
    expect(total).toHaveTextContent('120')
    expect(table).not.toHaveTextContent('Quest A')
    expect(table).not.toHaveTextContent('Teen Program')
    expect(table).not.toHaveTextContent('3-week')
    expect(table).not.toHaveTextContent('Total Enrolled')
    expect(screen.queryByText('All Summer')).not.toBeInTheDocument()
  })

  it.each([['quests'], ['teens']])('has no table on the %s view', (viewMode) => {
    show(thisYear, lastYear, { viewMode })
    expect(screen.queryByText('Length Enrollment Comparison')).not.toBeInTheDocument()
  })

  it('has no table for a picked teen program', () => {
    show(thisYear, lastYear, { viewMode: 'teens', selectedTeenType: 'tli' })
    expect(screen.queryByText('Length Enrollment Comparison')).not.toBeInTheDocument()
  })
})

describe('RegistrationOverview: the length bar counts a camper once per session, and says so (owner, 2026-12-23)', () => {
  const season = (year: number, totalEnrolled: number, count: number) => ({
    ...mockData,
    year,
    total_enrolled: totalEnrolled,
    by_session_length_by_session: [
      {
        length_category: '2-week',
        total: count,
        sessions: [{ session_cm_id: year, session_name: 'Session 2', count, session_type: 'main' }],
      },
    ],
    by_gender_by_session_length: [
      {
        length_category: '2-week',
        by_gender: { 'Girl/woman': totalEnrolled },
        total: totalEnrolled,
      },
    ],
  })
  const show = (primary: object, comparison: object | null = null, extra: object = {}) => {
    vi.mocked(useCurrentYear).mockReturnValue({ currentYear: 2027 } as ReturnType<
      typeof useCurrentYear
    >)
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: comparison && 2026,
      isComparing: comparison !== null,
      durationParam: undefined,
      filterOptions: {},
      viewMode: 'sessions',
      selectedTeenType: null,
      ...extra,
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: { data: primary, isLoading: false, error: null },
      comparison: comparison && { data: comparison },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages() as unknown as ReturnType<typeof useSessionLineages>
    )
    render(<RegistrationOverview />)
  }
  const chart = (title: string) => screen.getByText(title).closest('.card-lodge') as HTMLElement
  const line = (campers: number) =>
    `Counts camper-sessions: a camper in two sessions counts in each, so the totals run higher than Total Enrolled (${String(campers)}).`

  it("carries the length table's line, with the campers Total Enrolled counts", () => {
    show(season(2027, 110, 120))
    expect(within(chart('Enrollment by Session Length')).getByText(line(110))).toBeInTheDocument()
    // The gender chart beside it counts each camper once in a length, so the line is not its own
    expect(
      within(chart('Gender by Session Length')).queryByText(/camper-sessions/)
    ).not.toBeInTheDocument()
  })

  it("and under each season's bar when comparing, each with its own season's campers", () => {
    show(season(2027, 110, 120), season(2026, 55, 60))
    expect(within(chart('2027 Session Length')).getByText(line(110))).toBeInTheDocument()
    expect(within(chart('2026 Session Length')).getByText(line(55))).toBeInTheDocument()
    expect(
      within(chart('2027 Gender by Session Length')).queryByText(/camper-sessions/)
    ).not.toBeInTheDocument()
  })

  it('says nothing when no camper is in two sessions, as under the table', () => {
    show(season(2027, 120, 120))
    expect(screen.getByText('Enrollment by Session Length')).toBeInTheDocument()
    expect(screen.queryByText(/camper-sessions/)).not.toBeInTheDocument()
  })

  it('carries it for a picked length whatever view the link names, as the page counts At Camp then', () => {
    // ?view=all&duration=2-week: the session picker reads "At Camp · 2 Week" (scopeWords), so the bar does too
    show(season(2027, 110, 120), null, { viewMode: 'all', durationParam: '2-week' })
    expect(within(chart('Enrollment by Session Length')).getByText(line(110))).toBeInTheDocument()
  })

  it('says nothing in All Summer, as under the table: Total Enrolled counts Quests and Teens too', () => {
    show(season(2027, 150, 120), null, {
      viewMode: 'all',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
    })
    expect(screen.getByText('Enrollment by Session Length')).toBeInTheDocument()
    expect(screen.queryByText(/camper-sessions/)).not.toBeInTheDocument()
  })
})

describe('RegistrationOverview: a refresh that fails after the page is up', () => {
  it('keeps the numbers under one line, and Try again refetches', () => {
    const refetch = vi.fn()
    vi.mocked(useComparisonRegistrationData).mockReturnValueOnce({
      primary: { data: mockData, isLoading: false, error: new Error('timeout'), refetch },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<RegistrationOverview />)
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(screen.getByText('1,120')).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
