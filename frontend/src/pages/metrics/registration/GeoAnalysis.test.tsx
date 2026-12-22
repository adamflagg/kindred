/**
 * Registration › Geographic: the busy cue (D-UNCOVERED, #3207) covers the compare query too, so a
 * newly picked compare year's label never sits over the previous compare year's numbers unmarked.
 */
import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import GeoAnalysis from './GeoAnalysis'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useMetricsSession } from '../../../hooks/useMetricsSession'

const emptyGeo = { year: 2026, by_city: [], by_school: [], by_synagogue: [] }

vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(() => ({
    primary: {
      data: emptyGeo,
      isLoading: false,
      error: null,
      isPlaceholderData: false,
      refetch: vi.fn(),
    },
    // The compare query keeps 2025's result on screen while 2024 loads
    comparison: { data: { ...emptyGeo, year: 2025 }, isPlaceholderData: true },
  })),
}))

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
}))

vi.mock('../../../hooks/useGeoOverrideCoords', () => ({
  useGeoOverrideCoords: vi.fn(() => ({ data: undefined })),
}))

vi.mock('../../../hooks/useSessionLineages', async () => {
  const { lineageMap, loadedLineages } = await import('../../../test/lineageFixtures')
  const map = lineageMap([
    { year: 2026, cm_id: 1000031, key: 'SUM:three', role: 'part' },
    { year: 2026, cm_id: 1000032, key: 'SUM:three', role: 'part' },
  ])
  return { useSessionLineages: () => loadedLineages(map) }
})
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), DrilldownModal: () => null })),
}))

vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: vi.fn(() => ({
    selectedSessionCmId: null,
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: 2024,
    isComparing: true,
    durationParam: undefined,
    filterOptions: {},
  })),
}))

const comparisonListProps = vi.hoisted(() => [] as Array<{ category: string; pending?: boolean }>)

vi.mock('../../../components/metrics/geo', () => ({
  GeoMap: () => null,
  GeoSummaryCards: () => null,
  GeoDetailList: () => null,
  GeoLayerToggles: () => null,
  GeoComparisonDetailList: (props: { category: string; pending?: boolean }) => {
    comparisonListProps.push(props)
    return null
  },
}))

describe('GeoAnalysis — busy cue (D-UNCOVERED)', () => {
  it('dims the page under "Loading 2024…" while a newly picked compare year loads', () => {
    render(<GeoAnalysis />)
    expect(screen.getByText('Loading 2024…')).toBeInTheDocument()
    expect(screen.getByText('No Geographic Data').closest('[inert]')).not.toBeNull()
  })
})

describe('GeoAnalysis with a session picked', () => {
  const pick = (selectedSessionCmId: number | null) =>
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId,
      sessions: [
        { cm_id: 1000031, name: 'Session 3 North' },
        { cm_id: 1000032, name: 'Session 3 South' },
      ],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2024,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)

  it('counts every part of a split, in the figures and the lists, as Overview does', () => {
    pick(1000032)
    render(<GeoAnalysis />)
    expect(vi.mocked(useComparisonRegistrationData).mock.lastCall?.[2]).toMatchObject({
      allParts: true,
    })
    expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({
      allParts: true,
      countedTogether: 'Session 3 North and Session 3 South',
    })
  })

  it('asks for nothing new with no session picked', () => {
    pick(null)
    render(<GeoAnalysis />)
    expect(vi.mocked(useComparisonRegistrationData).mock.lastCall?.[2]).not.toHaveProperty(
      'allParts'
    )
    expect(vi.mocked(useDrilldown).mock.lastCall?.[0].allParts).toBeUndefined()
  })
})

describe('GeoAnalysis — same point last year (PM-8 A)', () => {
  it('asks for the compare year at the same point of this season', () => {
    render(<GeoAnalysis />)
    const calls = vi.mocked(useComparisonRegistrationData).mock.calls
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call[3]?.samePoint).toBe(true)
  })

  it("says which, in Overview's grammar", () => {
    const geo = { ...emptyGeo, by_city: [{ city: 'Riverside, CA', count: 12, percentage: 10 }] }
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: {
        data: geo,
        isLoading: false,
        error: null,
        isPlaceholderData: false,
        refetch: vi.fn(),
      },
      comparison: {
        data: {
          ...geo,
          year: 2024,
          prior_basis: 'same_point',
          day_offset: 110,
          prior_day_offset: 110,
          as_of_date: '2024-03-02',
        },
        isPlaceholderData: false,
      },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<GeoAnalysis />)
    expect(screen.getByText('vs same point')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Compared with 2024 as it stood on Mar 2, 2024, the same registration day as today.'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(/registered by Mar 2, 2024 and not cancelled by then/)
    ).toBeInTheDocument()
  })
})

describe('GeoAnalysis — no comparison when the season dates cannot be used (MG-8)', () => {
  it('says so in one line and shows no compare basis', () => {
    const geo = { ...emptyGeo, by_city: [{ city: 'Riverside, CA', count: 12, percentage: 10 }] }
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: {
        data: geo,
        isLoading: false,
        error: null,
        isPlaceholderData: false,
        refetch: vi.fn(),
      },
      comparison: {
        data: {
          ...geo,
          year: 2024,
          prior_basis: 'unavailable',
          prior_unavailable_reason: 'season_dates_unreadable',
        },
        isPlaceholderData: false,
      },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
    render(<GeoAnalysis />)
    expect(
      screen.getByText(/No comparison: \d{4}'s registration dates couldn't be read\./)
    ).toBeInTheDocument()
    expect(screen.queryByText('vs final')).toBeNull()
    expect(screen.queryByText('vs same point')).toBeNull()
    // With no comparison tables to show, the map stays: no "showing comparison tables below"
    expect(screen.queryByText(/Map view is available in single-year mode/)).toBeNull()
  })
})

// Owner call 2026-10-26 (item 7): on the priority date itself Geo's changes wait a day, exactly as
// Overview's and Cancellations' do (ruling 9, compareBasis.pending).
describe('GeoAnalysis — priority date (ruling 9)', () => {
  const geo = { ...emptyGeo, by_city: [{ city: 'Riverside, CA', count: 12, percentage: 10 }] }
  const withDayOffset = (dayOffset: number) =>
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: {
        data: geo,
        isLoading: false,
        error: null,
        isPlaceholderData: false,
        refetch: vi.fn(),
      },
      comparison: {
        data: {
          ...geo,
          year: 2024,
          prior_basis: 'same_point',
          day_offset: dayOffset,
          prior_day_offset: dayOffset,
          as_of_date: '2024-03-02',
        },
        isPlaceholderData: false,
      },
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)

  it('marks the comparison tables pending on the priority date', () => {
    comparisonListProps.length = 0
    withDayOffset(0)
    render(<GeoAnalysis />)
    const city = comparisonListProps.filter((p) => p.category === 'city')
    expect(city.length).toBeGreaterThan(0)
    expect(city.every((p) => p.pending === true)).toBe(true)
  })

  it('leaves them live on any other day', () => {
    comparisonListProps.length = 0
    withDayOffset(110)
    render(<GeoAnalysis />)
    const city = comparisonListProps.filter((p) => p.category === 'city')
    expect(city.length).toBeGreaterThan(0)
    expect(city.every((p) => p.pending !== true)).toBe(true)
  })
})

describe("GeoAnalysis — a length one season did not run (Today's words)", () => {
  const none = (primary: Record<string, unknown>, compare: Record<string, unknown>) => {
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: '2.5-week',
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useComparisonRegistrationData).mockReturnValue({
      primary: {
        data: { ...emptyGeo, ...primary },
        isLoading: false,
        error: null,
        isPlaceholderData: false,
        refetch: vi.fn(),
      },
      comparison: { data: { ...emptyGeo, year: 2025, prior_basis: 'same_point', ...compare } },
      isComparing: true,
    } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  }

  const city = { by_city: [{ city: 'Springfield', count: 12, percentage: 100 }] }

  it('says last year ran none and compares nothing', () => {
    none(city, { length_not_run: true })
    render(<GeoAnalysis />)
    expect(screen.getByText(/No 2\.5-week program in 2025/)).toBeInTheDocument()
    expect(screen.queryByText('vs same point')).toBeNull()
  })

  it('says camp sessions did not run where a teen program of the length did', () => {
    none(city, { length_not_run: true, length_teens_only: true })
    render(<GeoAnalysis />)
    expect(screen.getByText(/No camp session of 2\.5 weeks in 2025/)).toBeInTheDocument()
  })

  it('says this season ran none, the other way round', () => {
    none({ length_not_run: true }, {})
    render(<GeoAnalysis />)
    expect(screen.getByText(/No 2\.5-week program in 2026/)).toBeInTheDocument()
  })
})
