/**
 * Registration › Cancellations: its "cancelled" and its swaps are labelled with numbered notes
 * (decisions 11 and 46, #3207), never hover text, and its numbers read with separators.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, it, expect, vi } from 'vitest'
import CancellationAnalysis from './CancellationAnalysis'
import { useComparisonCancellationData } from '../../../hooks/useComparisonCancellationData'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import type { CancellationSessionBreakdown } from '../../../types/metrics'
import { lineageMap, loadedLineages, type LineageSpec } from '../../../test/lineageFixtures'

const mockData = {
  year: 2026,
  total_cancelled: 1160,
  was_enrolled: 1120,
  was_waitlisted: 40,
  was_applied: 0,
  other_prior_status: 0,
  has_other_sessions: 85,
  no_other_sessions: 1075,
  total_re_enrolled: 7,
  session_swap_count: 85,
  true_departure_count: 1075,
  avg_days_to_cancellation: 97.5,
  median_days_to_cancellation: 102,
  time_to_cancellation_buckets: [],
  by_registration_month: [],
  by_session: [],
  by_grade: [],
  by_gender: [],
}

vi.mock('../../../hooks/useComparisonCancellationData', () => ({
  useComparisonCancellationData: vi.fn(() => ({
    primary: { data: mockData, isLoading: false, error: null },
    comparison: null,
  })),
}))

vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})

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

function noteMark(label: string): string | null | undefined {
  const titles = screen.getAllByText(label, { exact: false, selector: 'p, span' })
  return titles.map((el) => el.querySelector('sup')?.textContent).find(Boolean)
}

describe('CancellationAnalysis — numbered notes (decisions 11, 46)', () => {
  it('marks Total Cancelled with note 1 and the swap and departure cards with note 2', () => {
    render(<CancellationAnalysis />)
    expect(noteMark('Total Cancelled')).toBe('1')
    expect(noteMark('Session Swaps')).toBe('2')
    expect(noteMark('True Departures')).toBe('2')
  })

  it('lists both notes at the foot with the cancelled and swap definitions', () => {
    render(<CancellationAnalysis />)
    expect(screen.getByText(/Cancelled, Withdrawn or Dismissed now/)).toHaveTextContent(
      'A camper who only moved inside a session'
    )
    expect(screen.getByText(/however long after cancelling they enrolled/)).toBeInTheDocument()
  })

  it('uses no hover text for the definitions', () => {
    const { container } = render(<CancellationAnalysis />)
    expect(container.querySelector('sup[title]')).toBeNull()
  })

  it('reads counts with thousands separators', () => {
    render(<CancellationAnalysis />)
    expect(screen.getByText('1,160')).toBeInTheDocument()
    expect(screen.getAllByText('1,075').length).toBeGreaterThan(0)
  })
})

describe('CancellationAnalysis: every card opens its list', () => {
  afterEach(() => {
    vi.mocked(useComparisonCancellationData).mockReset()
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: { data: mockData, isLoading: false, error: null },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
  })

  it.each([
    ['Was Applied', 'cancellation_was_applied'],
    ['Other Prior', 'cancellation_other_prior'],
  ])('%s opens %s', (title, type) => {
    const setFilter = vi.fn()
    vi.mocked(useDrilldown).mockReturnValue({
      setFilter,
      drilldownModal: null,
    } as unknown as ReturnType<typeof useDrilldown>)
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: {
        data: { ...mockData, was_applied: 4, other_prior_status: 2 },
        isLoading: false,
        error: null,
      },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonCancellationData>)

    render(<CancellationAnalysis />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(title) }))

    expect(setFilter).toHaveBeenCalledWith({
      type,
      value: 'true',
      label: title,
      titleFormat: 'adjective',
    })
  })
})

function sessionRow(
  overrides: Partial<CancellationSessionBreakdown>
): CancellationSessionBreakdown {
  return {
    session_cm_id: 9100001,
    session_name: 'Session 1',
    session_type: 'main',
    total_cancelled: 1500,
    was_enrolled: 1000,
    was_waitlisted: 400,
    was_applied: 50,
    other_prior_status: 25,
    has_other_sessions: 1234,
    no_other_sessions: 266,
    ...overrides,
  }
}

describe('CancellationAnalysis session table number format', () => {
  it('separates every count and writes a fall against the compare year with a true minus', () => {
    const withSessions = { ...mockData, by_session: [sessionRow({})] }
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: { data: withSessions, isLoading: false, error: null },
      comparison: {
        data: { ...mockData, by_session: [sessionRow({ total_cancelled: 2750 })] },
      },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    // The session kept its id: the id lineage pairs it with last year's.
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages(
        lineageMap([
          { year: 2026, cm_id: 9100001 },
          { year: 2025, cm_id: 9100001 },
        ])
      ) as unknown as ReturnType<typeof useSessionLineages>
    )

    render(<CancellationAnalysis />)
    const table = screen.getByText('Session Details').closest('.card-lodge') as HTMLElement
    const row = within(table)
      .getByText('Session 1', { selector: 'td' })
      .closest('tr') as HTMLElement
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual([
      'Session 1',
      '1,000',
      '400',
      '50',
      '25',
      '25',
      '1,234',
      '266',
      '1,500',
      '2,750',
      '\u22121,250',
    ])
  })
})

// Session lineages PR3: a session pairs with last year's through the lineage map, never by name.
describe('CancellationAnalysis — sessions paired through the lineage map', () => {
  afterEach(() => {
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages() as unknown as ReturnType<typeof useSessionLineages>
    )
  })
  const comparingWith = (
    current: CancellationSessionBreakdown[],
    prior: CancellationSessionBreakdown[],
    specs: LineageSpec[]
  ) => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: { data: { ...mockData, by_session: current }, isLoading: false, error: null },
      comparison: { data: { ...mockData, by_session: prior } },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages(lineageMap(specs)) as unknown as ReturnType<typeof useSessionLineages>
    )
  }
  const detailRow = (name: string) => {
    const table = screen.getByText('Session Details').closest('.card-lodge') as HTMLElement
    // This season's rows come first; a session it does not offer follows them, and can share the name
    const [cell] = within(table).getAllByText(name, { exact: false, selector: 'td' })
    return within(cell?.closest('tr') as HTMLElement)
      .getAllByRole('cell')
      .map((c) => c.textContent)
  }
  const summaryRows = () => {
    const table = screen
      .getByText('Cancellations by Session Comparison')
      .closest('.card-lodge') as HTMLElement
    return within(table)
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell')[0]?.textContent)
  }

  it('pairs a renamed session through its lineage and says what it was called', () => {
    comparingWith(
      [
        sessionRow({
          session_cm_id: 9100001,
          session_name: 'Session A',
          session_type: 'main',
          total_cancelled: 10,
        }),
      ],
      [
        sessionRow({
          session_cm_id: 9100002,
          session_name: 'Session B',
          session_type: 'main',
          total_cancelled: 4,
        }),
      ],
      [
        { year: 2026, cm_id: 9100001, key: 'SUM:A' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A' },
      ]
    )
    render(<CancellationAnalysis />)
    const cells = detailRow('Session A')
    expect(cells[0]).toBe('Session A(was: Session B)')
    expect(cells.slice(-2)).toEqual(['4', '+6'])
    expect(summaryRows()).toEqual(['Session A(was: Session B)'])
  })

  it('does not pair a new id with last year by name', () => {
    comparingWith(
      [
        sessionRow({
          session_cm_id: 9100001,
          session_name: 'Session A',
          session_type: 'main',
          total_cancelled: 10,
        }),
      ],
      [
        sessionRow({
          session_cm_id: 9100002,
          session_name: 'Session A',
          session_type: 'main',
          total_cancelled: 4,
        }),
      ],
      [
        { year: 2026, cm_id: 9100001 },
        { year: 2025, cm_id: 9100002 },
      ]
    )
    render(<CancellationAnalysis />)
    expect(detailRow('Session A').slice(-2)).toEqual(['\u2014', '\u2014'])
    expect(summaryRows()).toEqual(['Session A', 'Session A'])
  })

  it("compares with one row of last year's program and never adds a second part", () => {
    comparingWith(
      [
        sessionRow({
          session_cm_id: 9100001,
          session_name: 'Session A',
          session_type: 'main',
          total_cancelled: 10,
        }),
      ],
      [
        sessionRow({
          session_cm_id: 9100002,
          session_name: 'Session A1',
          session_type: 'main',
          total_cancelled: 3,
        }),
        sessionRow({
          session_cm_id: 9100003,
          session_name: 'Session A2',
          session_type: 'main',
          total_cancelled: 4,
        }),
      ],
      [
        { year: 2026, cm_id: 9100001, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100003, key: 'SUM:A', role: 'part' },
      ]
    )
    render(<CancellationAnalysis />)
    const cells = detailRow('Session A')
    expect(cells[0]).toBe('Session A(was: Session A1)')
    expect(cells.slice(-2)).toEqual(['3', '+7'])
    expect([...summaryRows()].sort()).toEqual(['Session A(was: Session A1)', 'Session A2'])
  })

  it('shows the loading state while the lineage map loads for a comparison', () => {
    comparingWith([sessionRow({})], [sessionRow({})], [])
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<CancellationAnalysis />)
    expect(screen.getByText('Loading cancellations data...')).toBeInTheDocument()
    expect(screen.queryByText('Session Details')).not.toBeInTheDocument()
  })

  it('offers Try again when the lineage map fails, which refetches it', () => {
    comparingWith([sessionRow({})], [sessionRow({})], [])
    const refetch = vi.fn()
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('timeout'),
      refetch,
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<CancellationAnalysis />)
    expect(screen.getByText(/Failed to load session pairing data/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the comparison under one line when only a later refresh of the lineage map fails', () => {
    comparingWith([sessionRow({})], [sessionRow({})], [])
    const refetch = vi.fn()
    vi.mocked(useSessionLineages).mockReturnValue({
      ...loadedLineages(lineageMap([])),
      error: new Error('timeout'),
      refetch,
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<CancellationAnalysis />)
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(screen.getByText('Session Details')).toBeInTheDocument()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it("says so when only the compare year's own later refresh fails", () => {
    comparingWith([sessionRow({})], [sessionRow({})], [])
    const refetch = vi.fn()
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: {
        data: { ...mockData, by_session: [sessionRow({})] },
        isLoading: false,
        error: null,
      },
      comparison: {
        data: { ...mockData, by_session: [sessionRow({})] },
        error: new Error('timeout'),
        refetch,
      },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    render(<CancellationAnalysis />)
    expect(screen.getByText('Session Details')).toBeInTheDocument()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'keeps this season as one season when the compare year was never read (pairing failed too: %s)',
    (pairingFailed) => {
      comparingWith([sessionRow({})], [sessionRow({})], [])
      const [refetch, primaryRefetch] = [vi.fn(), vi.fn()]
      vi.mocked(useComparisonCancellationData).mockReturnValue({
        primary: {
          data: { ...mockData, by_session: [sessionRow({})] },
          isLoading: false,
          error: null,
          refetch: primaryRefetch,
        },
        comparison: { data: undefined, isLoading: false, error: new Error('down'), refetch },
      } as unknown as ReturnType<typeof useComparisonCancellationData>)
      const mapRefetch = vi.fn()
      if (pairingFailed) {
        vi.mocked(useSessionLineages).mockReturnValue({
          data: undefined,
          isLoading: false,
          error: new Error('down'),
          refetch: mapRefetch,
        } as unknown as ReturnType<typeof useSessionLineages>)
      }
      render(<CancellationAnalysis />)
      expect(screen.queryByText(/Failed to load/)).toBeNull()
      expect(screen.getAllByText("Couldn't load 2025, so nothing is compared.")).toHaveLength(1)
      expect(screen.getByText('Cancellations by Session')).toBeInTheDocument()
      expect(screen.getByText('Session Details')).toBeInTheDocument()
      screen.getByRole('button', { name: 'Try again' }).click()
      expect(refetch).toHaveBeenCalledTimes(1)
      expect(primaryRefetch).not.toHaveBeenCalled()
      expect(mapRefetch).toHaveBeenCalledTimes(pairingFailed ? 1 : 0)
    }
  )

  it('keeps this season, waiting, while Try again asks for the compare year and the lineage map', () => {
    comparingWith([sessionRow({})], [sessionRow({})], [])
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: {
        data: { ...mockData, by_session: [sessionRow({})] },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      },
      comparison: {
        data: undefined,
        isLoading: true,
        isFetched: true,
        error: null,
        refetch: vi.fn(),
      },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<CancellationAnalysis />)
    expect(screen.getByText('Cancellations by Session')).toBeInTheDocument()
    expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
  })

  it('asks for the session lists that failed, not only for a lineage map that is already here', () => {
    comparingWith([sessionRow({})], [sessionRow({})], [])
    const retrySessionsRun = vi.fn()
    const session = vi.mocked(useMetricsSession).getMockImplementation()?.()
    vi.mocked(useMetricsSession).mockReturnValue({
      ...session,
      sessionsRunError: new Error('timeout'),
      retrySessionsRun,
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useSessionLineages).mockReturnValue({
      ...loadedLineages(lineageMap([])),
      error: new Error('timeout'),
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<CancellationAnalysis />)
    expect(screen.getByText(/Failed to load session pairing data/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(retrySessionsRun).toHaveBeenCalledTimes(1)
  })

  it('does not wait for the lineage map with no comparison', () => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: null,
      isComparing: false,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: {
        data: { ...mockData, by_session: [sessionRow({})] },
        isLoading: false,
        error: null,
      },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    render(<CancellationAnalysis />)
    expect(screen.getByText('Session Details')).toBeInTheDocument()
  })
})

describe('CancellationAnalysis — busy cue and Try again (D-UNCOVERED)', () => {
  it('dims the previous season under "Loading 2026…" while the next loads', () => {
    vi.mocked(useComparisonCancellationData).mockReturnValueOnce({
      primary: {
        data: mockData,
        isLoading: false,
        error: null,
        isPlaceholderData: true,
        refetch: vi.fn(),
      },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    render(<CancellationAnalysis />)
    expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
    expect(
      screen.getByText('Total Cancelled', { exact: false, selector: 'p' }).closest('[inert]')
    ).not.toBeNull()
  })

  it('offers Try again on an error, which refetches', async () => {
    const refetch = vi.fn()
    vi.mocked(useComparisonCancellationData).mockReturnValueOnce({
      primary: { data: undefined, isLoading: false, error: new Error('timeout'), refetch },
      comparison: null,
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    render(<CancellationAnalysis />)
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
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: {
        data: mockData,
        isLoading: false,
        error: null,
        isPlaceholderData: false,
        refetch: vi.fn(),
      },
      // The compare query keeps 2025's result on screen while 2024 loads
      comparison: { data: { ...mockData, year: 2025 }, isPlaceholderData: true },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    render(<CancellationAnalysis />)
    expect(screen.getByText('Loading 2024…')).toBeInTheDocument()
    expect(
      screen.getAllByText('Total Cancelled', { exact: false, selector: 'p' })[0]?.closest('[inert]')
    ).not.toBeNull()
  })
})

describe('CancellationAnalysis — same point last year (PM-8 A)', () => {
  const comparing = (over: object = {}) =>
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
      ...over,
    } as unknown as ReturnType<typeof useMetricsSession>)
  const withComparison = (comp: Record<string, unknown>) =>
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: { data: mockData, isLoading: false, error: null },
      comparison: { data: { ...mockData, year: 2025, ...comp } },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
  const samePoint = {
    prior_basis: 'same_point',
    day_offset: 110,
    as_of_date: '2025-03-02',
    total_cancelled: 1000,
    has_other_sessions: 70,
  }
  const card = (title: string) =>
    screen.getByText(title, { exact: false, selector: 'p' }).closest('.card-lodge') as HTMLElement

  it('says it compares with the same registration day, in one line', () => {
    comparing()
    withComparison({ ...samePoint, was_enrolled: 50 })
    render(<CancellationAnalysis />)
    expect(screen.getByText('vs same point')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Compared with 2025 as it stood on Mar 2, 2025, the same registration day as today.'
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/cancellations dated by Mar 2, 2025/)).toBeInTheDocument()
  })

  it('names what was added in to a picked session', () => {
    comparing({
      selectedSessionCmId: 1000002,
      sessions: [{ cm_id: 1000002, name: 'Session 2' }],
      filterOptions: { sessionCmId: 1000002 },
    })
    withComparison({ ...samePoint, added_in: [{ name: 'Session 2a', prior: 4, folded: true }] })
    render(<CancellationAnalysis />)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (4), which ran during the same dates and isn’t offered in 2026.'
    )
  })

  it('compares the figures rebuilt for the day', () => {
    comparing()
    withComparison({ ...samePoint, was_enrolled: null })
    render(<CancellationAnalysis />)
    expect(within(card('Total Cancelled')).getByText(/vs 2025/)).toBeInTheDocument()
    expect(within(card('Has Other Sessions')).getByText(/vs 2025/)).toBeInTheDocument()
  })

  it('compares on an opening day too, with nothing to wait for', () => {
    comparing()
    withComparison({ ...samePoint, day_offset: 0, as_of_date: '2024-11-12', was_enrolled: 50 })
    render(<CancellationAnalysis />)
    expect(within(card('Total Cancelled')).getByText(/vs 2025/)).toBeInTheDocument()
    expect(screen.queryByText('updates tomorrow')).toBeNull()
    expect(screen.queryByText(/opening day and the next day/)).toBeNull()
  })

  it('shows no comparison on the status figures the history cannot rebuild, and says why', () => {
    comparing()
    withComparison({
      ...samePoint,
      was_enrolled: null,
      was_waitlisted: null,
      was_applied: null,
      other_prior_status: null,
      total_re_enrolled: null,
    })
    render(<CancellationAnalysis />)
    for (const title of ['Was Enrolled', 'Was Waitlisted', 'Re-enrolled']) {
      expect(within(card(title)).queryByText(/vs 2025/)).toBeNull()
    }
    expect(screen.getByText(/Re-enrolled have no comparison/)).toBeInTheDocument()
  })

  it("shows no comparison, and says why, when the season's dates could not be read (MG-8)", () => {
    comparing()
    withComparison({
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'season_dates_unreadable',
      total_cancelled: 1000,
      has_other_sessions: 70,
      was_enrolled: 50,
    })
    render(<CancellationAnalysis />)
    expect(
      screen.getByText("No comparison: 2026's registration dates couldn't be read.")
    ).toBeInTheDocument()
    expect(screen.queryByText('vs final')).toBeNull()
    expect(within(card('Total Cancelled')).queryByText(/vs 2025/)).toBeNull()
    expect(within(card('Has Other Sessions')).queryByText(/vs 2025/)).toBeNull()
  })

  it('draws one full-width session chart, not half of a pair, when there is no comparison (MG-8)', () => {
    comparing()
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: {
        data: { ...mockData, by_session: [sessionRow({})] },
        isLoading: false,
        error: null,
      },
      comparison: {
        data: {
          ...mockData,
          year: 2025,
          by_session: [sessionRow({ total_cancelled: 2750 })],
          prior_basis: 'unavailable',
          prior_unavailable_reason: 'season_dates_unreadable',
        },
      },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
    render(<CancellationAnalysis />)
    expect(screen.getByText('Cancellations by Session')).toBeInTheDocument()
    expect(screen.queryByText('2026 Cancellations by Session')).toBeNull()
    expect(screen.queryByText('2025 Cancellations by Session')).toBeNull()
  })

  it('says when the season has no registration dates set (MG-8)', () => {
    comparing()
    withComparison({
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'no_registration_anchor',
    })
    render(<CancellationAnalysis />)
    expect(
      screen.getByText('No comparison: 2026 has no registration dates set.')
    ).toBeInTheDocument()
  })

  it('reads "vs final" once the season is over', () => {
    comparing()
    withComparison({ prior_basis: 'final', was_enrolled: 50 })
    render(<CancellationAnalysis />)
    expect(screen.getByText('vs final')).toBeInTheDocument()
    expect(within(card('Was Enrolled')).getByText(/vs 2025/)).toBeInTheDocument()
  })
})

describe("CancellationAnalysis — a length one season did not run (Today's words)", () => {
  const askFor = (primary: object, compare: object) => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: '2.5-week',
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonCancellationData).mockReturnValue({
      primary: { data: { ...mockData, ...primary }, isLoading: false, error: null },
      comparison: {
        data: { ...mockData, year: 2025, prior_basis: 'same_point', ...compare },
      },
    } as unknown as ReturnType<typeof useComparisonCancellationData>)
  }

  it('says last year ran none, and compares nothing', () => {
    askFor({}, { length_not_run: true, total_cancelled: 0 })
    render(<CancellationAnalysis />)
    expect(screen.getByText(/No 2\.5-week program in 2025/)).toBeInTheDocument()
    expect(screen.queryByText('vs same point')).toBeNull()
  })

  it('says this season ran none, the other way round', () => {
    askFor({ length_not_run: true, total_cancelled: 0 }, {})
    render(<CancellationAnalysis />)
    expect(screen.getByText(/No 2\.5-week program in 2026/)).toBeInTheDocument()
  })
})
