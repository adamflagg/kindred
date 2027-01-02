/**
 * Retention compares with the same point last year (#3207 PR 11; decision 7, rulings #84–#88, #91).
 * While registration is live every figure reads against last year as it stood on the same
 * registration day; after it, final against final. Good / Low retires in both states.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RetentionOverview from './RetentionOverview'
import type { RetentionMetrics, RetentionRateBarItem } from '../../../types/metrics'
import { describeRowChange, type RetentionCompareView } from '../../../utils/retentionCompare'
import { lineageMap, loadedLineages } from '../../../test/lineageFixtures'

const empty = {
  by_gender: [],
  by_grade: [],
  by_session: [],
  by_years_at_camp: [],
  by_summer_years: [],
  by_first_summer_year: [],
  by_prior_session: [],
  by_city: [],
  by_school: [],
  by_synagogue: [],
  session_flow: [],
  aged_out_count: 0,
}

const current: RetentionMetrics = {
  ...empty,
  base_year: 2025,
  compare_year: 2026,
  base_year_total: 2400,
  returned_count: 1308,
  overall_retention_rate: 0.545,
  by_gender: [
    { gender: 'Girl/woman', base_count: 900, returned_count: 600, retention_rate: 0.6667 },
    { gender: 'Non-binary', base_count: 16, returned_count: 9, retention_rate: 0.5625 },
  ],
  by_grade: [
    { grade: 5, base_count: 250, returned_count: 155, retention_rate: 0.62 },
    { grade: 2, base_count: 16, returned_count: 9, retention_rate: 0.563 },
  ],
  by_session: [
    {
      session_cm_id: 9100012,
      session_name: 'Session B',
      session_type: 'main',
      base_count: 100,
      returned_count: 70,
      retention_rate: 0.7,
    },
  ],
  by_prior_session: [
    {
      prior_session: 'Session B',
      session_type: 'main',
      session_cm_id: 9100022,
      base_count: 80,
      returned_count: 60,
      retention_rate: 0.75,
    },
  ],
  by_summer_years: [
    { summer_years: 1, base_count: 40, returned_count: 20, retention_rate: 0.5 },
    { summer_years: 2, base_count: 60, returned_count: 45, retention_rate: 0.75 },
  ],
  by_first_summer_year: [
    { first_summer_year: 2025, base_count: 300, returned_count: 150, retention_rate: 0.5 },
  ],
  by_city: [{ city: 'Springfield', base_count: 50, returned_count: 30, retention_rate: 0.6 }],
}

const priorLive: RetentionMetrics = {
  ...empty,
  base_year: 2024,
  compare_year: 2025,
  base_year_total: 2250,
  returned_count: 1179,
  overall_retention_rate: 0.524,
  prior_basis: 'same_point',
  as_of_date: '2025-10-16',
  day_offset: -27,
  by_gender: [
    { gender: 'Girl/woman', base_count: 880, returned_count: 560, retention_rate: 0.6364 },
    { gender: 'Non-binary', base_count: 15, returned_count: 7, retention_rate: 0.4667 },
  ],
  by_grade: [
    { grade: 5, base_count: 240, returned_count: 144, retention_rate: 0.6 },
    { grade: 2, base_count: 20, returned_count: 10, retention_rate: 0.5 },
  ],
  by_session: [
    {
      session_cm_id: 9100022,
      session_name: 'Session A',
      session_type: 'main',
      base_count: 90,
      returned_count: 45,
      retention_rate: 0.5,
    },
  ],
  by_prior_session: [
    {
      prior_session: 'Session A',
      session_type: 'main',
      session_cm_id: 9100031,
      base_count: 70,
      returned_count: 42,
      retention_rate: 0.6,
    },
  ],
  by_first_summer_year: [
    { first_summer_year: 2024, base_count: 280, returned_count: 126, retention_rate: 0.45 },
  ],
  by_city: [{ city: 'Springfield', base_count: 45, returned_count: 25, retention_rate: 0.5556 }],
}

const priorFinal: RetentionMetrics = { ...priorLive, prior_basis: 'final' }
delete priorFinal.as_of_date

let prior: RetentionMetrics | undefined = priorLive
/** What this season's own read says differently, for one test. */
let thisYear: Partial<RetentionMetrics> = {}
let priorPlaceholder = false
const useRetentionMetricsMock = vi.fn()
const refresh = { error: null as Error | null, refetch: vi.fn() }
const priorRefresh = { error: null as Error | null, refetch: vi.fn(), isFetched: true }
vi.mock('../../../hooks/useNotCompared', async () => {
  const { nothingCancelled } = await import('../../../test/nothingCancelled')
  return { useNotCompared: () => nothingCancelled }
})
vi.mock('../../../hooks/useMetrics', () => ({
  useRetentionMetrics: (...args: unknown[]) => {
    useRetentionMetricsMock(...args)
    const samePoint = args[4] as { samePointOf?: number } | undefined
    if (samePoint?.samePointOf)
      return {
        data: prior,
        isLoading: prior === undefined,
        error: priorRefresh.error,
        refetch: priorRefresh.refetch,
        isFetched: priorRefresh.isFetched,
        isPlaceholderData: priorPlaceholder,
      }
    return {
      data: { ...current, ...thisYear },
      isLoading: false,
      error: refresh.error,
      refetch: refresh.refetch,
    }
  },
}))
// 2024's 9100031 was renamed into 2025's 9100022, renamed again into 2026's 9100012 (one lineage).
const LINEAGES = lineageMap([
  { year: 2024, cm_id: 9100031, key: 'L:b' },
  { year: 2025, cm_id: 9100022, key: 'L:b' },
  { year: 2026, cm_id: 9100012, key: 'L:b' },
])
const lineagesState = vi.hoisted((): { value: unknown } => ({ value: null }))
vi.mock('../../../hooks/useSessionLineages', () => ({
  useSessionLineages: () => lineagesState.value,
}))
/** The sessions each season ran, by year: none known unless a test says so. */
const ran = vi.hoisted((): { value: Record<number, Array<{ cm_id: number }>> } => ({ value: {} }))
vi.mock('../../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: (year: number) => ({ data: ran.value[year], isPlaceholderData: false }),
}))
const picked = vi.hoisted((): { value: object } => ({ value: {} }))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    durationParam: undefined,
    filterOptions: { sessionTypes: 'main,embedded,ag' },
    ...picked.value,
    includeTeenPipeline: false,
    scopeHasTeens: false,
  }),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
const setFilterMock = vi.fn()
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: () => ({ setFilter: setFilterMock, drilldownModal: null }),
}))
vi.mock('../../../components/metrics/BreakdownChart', () => ({ BreakdownChart: () => null }))

interface ChartProps {
  title: string
  data: RetentionRateBarItem[]
  onDotClick?: (item: RetentionRateBarItem) => void
  compare?: RetentionCompareView | undefined
}
const charts = new Map<string, ChartProps>()
vi.mock('../../../components/metrics/CssVerticalRetentionBarChart', () => ({
  CssVerticalRetentionBarChart: (props: ChartProps) => {
    charts.set(props.title, props)
    return null
  },
}))
vi.mock('../../../components/metrics/RetentionRateLineChart', () => ({
  RetentionRateLineChart: (props: ChartProps) => {
    charts.set(props.title, props)
    return null
  },
}))
vi.mock('../../../components/metrics/RetentionNotableOutliers', () => ({
  OutlierSection: () => null,
}))

function card(title: RegExp): HTMLElement {
  return screen.getByText(title).closest('.card-lodge') as HTMLElement
}

beforeEach(() => {
  vi.clearAllMocks()
  charts.clear()
  prior = priorLive
  thisYear = {}
  priorPlaceholder = false
  lineagesState.value = loadedLineages(LINEAGES)
  picked.value = {}
  ran.value = {}
})

describe('with one session picked (owner, 2026-12-26: the same sessions as every other page)', () => {
  const pick = () => {
    picked.value = {
      selectedSessionCmId: 9100012,
      sessions: [{ cm_id: 9100012, name: 'Session 2', start_date: '2026-06-21' }],
      filterOptions: { sessionTypes: 'main,embedded,ag', sessionCmId: 9100012 },
    }
  }
  const added = (count: number) => [{ name: 'Session 2a', prior: count, folded: true }]
  afterEach(() => {
    delete current.added_in
  })

  it("asks for last year's own retention with the season the session was picked in", () => {
    pick()
    render(<RetentionOverview />)
    expect(useRetentionMetricsMock).toHaveBeenCalledWith(
      2024,
      2025,
      expect.objectContaining({ sessionCmId: 9100012 }),
      false,
      { samePointOf: 2026, pickedIn: 2026 }
    )
  })

  it('names what was added in to both groups of campers', () => {
    pick()
    current.added_in = added(14)
    prior = { ...priorLive, added_in: added(5) }
    render(<RetentionOverview />)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, earlier seasons of Session 2 also count sessions that ran during the same dates and aren’t offered in 2026: Session 2a (14) in 2025, and Session 2a (5) in 2024.'
    )
  })

  it('leaves out the season before when the page has no comparison', () => {
    pick()
    current.added_in = added(14)
    prior = { ...priorLive, prior_basis: 'unavailable', added_in: added(5) }
    render(<RetentionOverview />)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14), which ran during the same dates and isn’t offered in 2026.'
    )
  })

  it('shows no change for a session last year did not run, whatever the year before did', () => {
    // A quest that runs every other summer: nobody to follow into this year, so no rate to compare
    pick()
    const { base_year_total, returned_count, overall_retention_rate } = current
    Object.assign(current, { base_year_total: 0, returned_count: 0, overall_retention_rate: 0 })
    prior = { ...priorFinal, base_year_total: 12, returned_count: 8, overall_retention_rate: 0.67 }
    try {
      render(<RetentionOverview />)
      expect(within(card(/^Overall Retention Rate$/)).queryByText(/pts/)).not.toBeInTheDocument()
    } finally {
      Object.assign(current, { base_year_total, returned_count, overall_retention_rate })
    }
  })

  // A session that first ran last year: nobody the year before to follow, so its whole rate is not a gain
  describe('when the year before had nobody', () => {
    const nobody = { base_year_total: 0, returned_count: 0, overall_retention_rate: 0 }
    const none = { ...nobody, by_gender: [], by_grade: [], by_prior_session: [], by_city: [] }

    it.each([
      ['live', priorLive],
      ['final', priorFinal],
    ])('shows no change on the cards or in the All row (%s)', (_when, basis) => {
      pick()
      prior = { ...basis, ...none }
      render(<RetentionOverview />)
      expect(screen.queryByText(/pts/)).not.toBeInTheDocument()
      expect(screen.queryByText(/by this day of/)).not.toBeInTheDocument()
      const all = screen.getByRole('cell', { name: 'All' }).closest('tr') as HTMLElement
      expect(within(all).getAllByRole('cell').at(-1)).toHaveTextContent(/^—$/)
      // The figures of its own stay
      expect(card(/^Overall Retention Rate$/)).toHaveTextContent('54.5%')
    })

    it('still shows the change when it had campers and none returned', () => {
      pick()
      prior = { ...priorLive, returned_count: 0, overall_retention_rate: 0 }
      render(<RetentionOverview />)
      expect(within(card(/^Overall Retention Rate$/)).getByText('▲ +54.5 pts')).toBeInTheDocument()
      expect(screen.getByText('2025 had 0 by this day of 2025 (+1,308)')).toBeInTheDocument()
    })
  })

  it("says nothing about last year's returners when last year had nobody to follow", () => {
    pick()
    prior = priorLive
    thisYear = { base_year_total: 0, returned_count: 0, overall_retention_rate: 0 }
    render(<RetentionOverview />)
    expect(card(/^Returned to 2026$/)).toHaveTextContent('0.0% retention so far')
    expect(screen.queryByText(/by this day of/)).not.toBeInTheDocument()
  })

  it('says nothing when nothing was added', () => {
    pick()
    render(<RetentionOverview />)
    expect(screen.queryByText(/^To compare fairly,/)).not.toBeInTheDocument()
  })
})

describe('while registration is live (#84, #86, #87, #88)', () => {
  it("asks for last year's retention at this season's registration day", () => {
    render(<RetentionOverview />)
    expect(useRetentionMetricsMock).toHaveBeenCalledWith(2024, 2025, expect.anything(), false, {
      samePointOf: 2026,
    })
  })

  it('says the basis under the title, with the computed date', () => {
    render(<RetentionOverview />)
    expect(screen.getByText('vs same point last year.')).toBeInTheDocument()
    expect(screen.getByText(/Compared with 2025 as it stood on Oct 16, 2025/)).toBeInTheDocument()
  })

  it('replaces Good / Low with the change in points and its note mark', () => {
    render(<RetentionOverview />)
    const rate = card(/^Overall Retention Rate$/)
    expect(within(rate).getByText('▲ +2.1 pts')).toBeInTheDocument()
    expect(rate).toHaveTextContent('▲ +2.1 pts1')
    expect(screen.queryByText('Good')).not.toBeInTheDocument()
    expect(screen.queryByText('Low')).not.toBeInTheDocument()
  })

  it('reads the Returned card so far, against last year by this day', () => {
    render(<RetentionOverview />)
    expect(screen.getByText('54.5% retention so far')).toBeInTheDocument()
    expect(screen.getByText('2025 had 1,179 by this day of 2025 (+129)')).toBeInTheDocument()
  })

  it('renames Did Not Return while campers still can (#88)', () => {
    render(<RetentionOverview />)
    expect(screen.getByText('Not yet returned')).toBeInTheDocument()
    expect(screen.getByText('Still can; registration is open')).toBeInTheDocument()
    expect(screen.queryByText('Did Not Return')).not.toBeInTheDocument()
    expect(screen.queryByText(/attrition/)).not.toBeInTheDocument()
  })

  it('opens the Not yet returned card as a list with the same name (A-20)', () => {
    render(<RetentionOverview />)
    fireEvent.click(card(/^Not yet returned$/))
    expect(setFilterMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'retention_not_returned', label: 'Not yet returned to 2026' })
    )
  })

  // The list reads "60 campers in 2 summers": a bare "2" or "2025" says nothing
  it.each([
    ['Retention by Grade', 0, { type: 'grade', value: '5', label: 'Grade 5' }],
    ['Retention by Summers at Camp', 0, { type: 'summer_years', value: '1', label: '1 summer' }],
    ['Retention by Summers at Camp', 1, { type: 'summer_years', value: '2', label: '2 summers' }],
    [
      'Retention by First Summer Year',
      0,
      { type: 'first_summer_year', value: '2025', label: 'First Summer 2025' },
    ],
  ])('%s, point %i, opens a list named as Registration names it', (title, i, filter) => {
    render(<RetentionOverview />)
    const chart = charts.get(title)
    chart?.onDotClick?.(chart.data[i]!)
    expect(setFilterMock).toHaveBeenCalledExactlyOnceWith({
      ...filter,
      retentionContext: { baseYear: 2025, compareYear: 2026 },
    })
  })

  it('names the list of campers with no grade "Unknown", as Registration does', () => {
    render(<RetentionOverview />)
    charts.get('Retention by Grade')?.onDotClick?.({
      name: 'Unknown',
      retentionRate: 0.5,
      baseCount: 4,
      returnedCount: 2,
      id: 'null',
    })
    expect(setFilterMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'grade', value: 'null', label: 'Unknown' })
    )
  })

  it('lists the basis note first and the gender note after it', () => {
    render(<RetentionOverview />)
    expect(
      screen.getByText(/of the 2,400 campers enrolled in 2025, 1,308 are already enrolled for 2026/)
    ).toBeInTheDocument()
  })

  it('pairs every breakdown with last year (#87)', () => {
    render(<RetentionOverview />)
    const grade = charts.get('Retention by Grade')!
    expect(grade.compare?.live).toBe(true)
    expect(grade.data.find((b) => b.name === '5')?.priorRate).toBe(0.6)
    // a renamed session pairs through its lineage, in both session charts
    expect(charts.get('Retention by 2026 Session')!.data[0]!.priorRate).toBe(0.5)
    expect(charts.get('Retention by 2025 Session')!.data[0]!.priorRate).toBe(0.6)
    // First Summer Year pairs by summers in
    expect(charts.get('Retention by First Summer Year')!.data[0]!.priorRate).toBe(0.45)
    expect(charts.get('Retention by City (Top 15)')!.data[0]!.priorRate).toBe(0.5556)
    expect(charts.get('Retention by Region')!.data[0]!.priorRate).toBeCloseTo(25 / 45, 5)
    for (const title of [
      'Retention by 2025 Session',
      'Retention by Summers at Camp',
      'Retention by School (Top 15)',
      'Retention by Synagogue (Top 15)',
    ]) {
      // only charts with rows render; any that do carry the compare
      const chart = charts.get(title)
      if (chart) expect(chart.compare).toBeDefined()
    }
  })

  describe('a session that ran in parts in every season', () => {
    const ids = [9100061, 9100062] as const
    const runs = (...list: number[]) => list.map((cm_id) => ({ cm_id, session_type: 'main' }))
    const part = (cm_id: number, base: number, returned: number) => ({
      session_cm_id: cm_id,
      session_type: 'main',
      base_count: base,
      returned_count: returned,
      retention_rate: returned / base,
    })
    const now = (...rows: Array<ReturnType<typeof part>>) =>
      rows.map((r) => ({ ...r, session_name: `Session 4 (${String(r.session_cm_id)})` }))
    const before = (...rows: Array<ReturnType<typeof part>>) =>
      rows.map((r) => ({ ...r, prior_session: `Session 4 (${String(r.session_cm_id)})` }))
    const rates = (title: string) => charts.get(title)!.data.map((b) => b.priorRate)
    beforeEach(() => {
      lineagesState.value = loadedLineages(
        lineageMap(
          [2024, 2025, 2026].flatMap((year) =>
            ids.map((cm_id) => ({ year, cm_id, key: 'L:4', role: 'part' as const }))
          )
        )
      )
    })

    it('compares the part somebody is in with its own while the other runs with nobody in it', () => {
      picked.value = { sessions: runs(...ids) }
      thisYear = { by_session: now(part(ids[0], 20, 12)) }
      prior = { ...priorLive, by_session: now(part(ids[0], 40, 20), part(ids[1], 40, 30)) }
      render(<RetentionOverview />)
      expect(rates('Retention by 2026 Session')).toEqual([0.5])
    })

    it('compares the parts together when one was cancelled the season before', () => {
      picked.value = { sessions: runs(...ids) }
      ran.value = { 2025: runs(ids[0]), 2024: runs(ids[1]) }
      thisYear = {
        by_session: now(part(ids[0], 20, 12), part(ids[1], 20, 12)),
        by_prior_session: before(part(ids[0], 20, 12), part(ids[1], 20, 12)),
      }
      prior = {
        ...priorLive,
        by_session: now(part(ids[0], 40, 20)),
        by_prior_session: before(part(ids[1], 40, 30)),
      }
      render(<RetentionOverview />)
      expect(rates('Retention by 2026 Session')).toEqual([0.5, 0.5])
      expect(rates('Retention by 2025 Session')).toEqual([0.75, 0.75])
    })
  })

  it('puts the gender change in the Retention by Gender table, muted on a small row', () => {
    render(<RetentionOverview />)
    const table = screen
      .getByRole('heading', { name: 'Retention by Gender' })
      .closest('.card-lodge') as HTMLElement
    expect(within(table).getByText(/Change/)).toBeInTheDocument()
    expect(within(table).getByText('▲ +3.0 pts')).toBeInTheDocument()
    // the table shows the base, so the count is not restated (#91)
    const small = within(table).getByText('+9.6 pts')
    expect(small.className).toMatch(/text-muted-foreground/)
    // the All row carries the headline change
    expect(within(table).getByText('▲ +2.1 pts')).toBeInTheDocument()
  })

  it('compares on the priority date as on any other day', () => {
    prior = { ...priorLive, day_offset: 0, as_of_date: '2024-11-12' }
    render(<RetentionOverview />)
    expect(card(/^Overall Retention Rate$/)).toHaveTextContent('+2.1 pts')
    expect(document.body).not.toHaveTextContent(/updates tomorrow|next day/)
  })
})

describe('after registration (#85)', () => {
  beforeEach(() => {
    prior = priorFinal
  })

  it("says vs last year's final and reads final against final", () => {
    render(<RetentionOverview />)
    expect(screen.getByText("vs last year's final.")).toBeInTheDocument()
    expect(screen.getByText("Compared with 2025's final numbers.")).toBeInTheDocument()
    expect(
      within(card(/^Overall Retention Rate$/)).getByText('▲ +2.1 pts vs final')
    ).toBeInTheDocument()
    expect(screen.queryByText('Good')).not.toBeInTheDocument()
  })

  it('opens Did Not Return as a list with the same name', () => {
    render(<RetentionOverview />)
    fireEvent.click(card(/^Did Not Return$/))
    expect(setFilterMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'retention_not_returned', label: 'Did Not Return to 2026' })
    )
  })

  it('goes back to Did Not Return with its attrition', () => {
    render(<RetentionOverview />)
    expect(screen.getByText('Did Not Return')).toBeInTheDocument()
    expect(screen.getByText('45.5% attrition')).toBeInTheDocument()
    expect(screen.getByText('54.5% retention rate')).toBeInTheDocument()
    expect(screen.queryByText(/by this day/)).not.toBeInTheDocument()
  })
})

describe("when last year's registration dates cannot be read", () => {
  beforeEach(() => {
    prior = {
      ...priorFinal,
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'registration_dates_unreadable',
    }
  })

  it('shows no comparison figures and says why, once', () => {
    render(<RetentionOverview />)
    expect(
      screen.getAllByText("No comparison: 2025's registration dates couldn't be read.")
    ).toHaveLength(1)
    expect(screen.queryByText(/pts/)).not.toBeInTheDocument()
    expect(screen.queryByText(/vs last year's final/)).not.toBeInTheDocument()
    expect(screen.queryByText(/by this day/)).not.toBeInTheDocument()
    expect(charts.get('Retention by Grade')!.compare).toBeUndefined()
  })

  // Owner call 2026-10-26 (item 2): 'unavailable' is only sent while the season is open,
  // so this year's own cards still read live.
  it('still shows this year on its own, in the live wording', () => {
    render(<RetentionOverview />)
    expect(screen.getByText('54.5% retention so far')).toBeInTheDocument()
    expect(screen.getByText('Not yet returned')).toBeInTheDocument()
    expect(screen.getByText('Still can; registration is open')).toBeInTheDocument()
    expect(screen.queryByText('Did Not Return')).not.toBeInTheDocument()
    expect(screen.queryByText(/by this day/)).not.toBeInTheDocument()
  })
})

describe("when this season's registration dates cannot be used (MG-8)", () => {
  it.each([
    ['season_dates_unreadable', "No comparison: 2026's registration dates couldn't be read."],
    ['no_registration_anchor', 'No comparison: 2026 has no registration dates set.'],
  ] as const)('says so once for %s, with no comparison figures', (reason, line) => {
    prior = { ...priorFinal, prior_basis: 'unavailable', prior_unavailable_reason: reason }
    render(<RetentionOverview />)
    expect(screen.getAllByText(line)).toHaveLength(1)
    expect(screen.queryByText(/pts/)).not.toBeInTheDocument()
    expect(screen.queryByText(/vs last year's final/)).not.toBeInTheDocument()
    expect(charts.get('Retention by Grade')!.compare).toBeUndefined()
  })

  // The season may be over: with no dates there is no way to say it is still open
  it("does not claim registration is open, which this season's dates alone could say", () => {
    prior = {
      ...priorFinal,
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'season_dates_unreadable',
    }
    render(<RetentionOverview />)
    expect(screen.queryByText('Still can; registration is open')).not.toBeInTheDocument()
    expect(screen.queryByText('Not yet returned')).not.toBeInTheDocument()
  })
})

describe('when the season before last had no campers at all (no camp that summer)', () => {
  it("shows no change on this year's sessions, and says why, never a gain from nothing", () => {
    // That year's sessions ran, and nobody in them could have returned: 0% there is no measurement
    prior = {
      ...priorFinal,
      base_year_total: 0,
      base_season_total: 0,
      returned_count: 0,
      overall_retention_rate: 0,
      by_session: priorFinal.by_session.map((s) => ({
        ...s,
        returned_count: 0,
        retention_rate: 0,
      })),
    }
    render(<RetentionOverview />)
    const chart = charts.get('Retention by 2026 Session')!
    expect(chart.data[0]!.priorRate).toBeNull()
    expect(describeRowChange(0.7, null, chart.compare!)).toBe(
      'Kindred has no 2024 campers to compare with'
    )
  })

  it('still shows it when only the picked session had nobody that year', () => {
    prior = { ...priorFinal, base_year_total: 0, base_season_total: 2250 }
    render(<RetentionOverview />)
    expect(charts.get('Retention by 2026 Session')!.data[0]!.priorRate).toBe(0.5)
  })
})

describe("when last year's retention was never read", () => {
  beforeEach(() => {
    prior = undefined
    priorRefresh.error = new Error('down')
  })
  afterEach(() => {
    prior = priorLive
    priorRefresh.error = null
  })

  it('keeps "so far" while registration is open', () => {
    thisYear = { season_live: true }
    render(<RetentionOverview />)
    expect(card(/^Not yet returned$/)).toHaveTextContent('Still can; registration is open')
    expect(card(/^Returned to 2026$/)).toHaveTextContent('54.5% retention so far')
    expect(screen.queryByText('Did Not Return')).not.toBeInTheDocument()
    expect(screen.queryByText(/pts|by this day/)).not.toBeInTheDocument()
  })

  it.each([false, null])('reads as final when it is not known to be open (%s)', (season_live) => {
    thisYear = { season_live }
    render(<RetentionOverview />)
    expect(card(/^Did Not Return$/)).toHaveTextContent('45.5% attrition')
  })
})

describe('while the comparison loads', () => {
  it('shows no chip at all, and never Good / Low', () => {
    prior = undefined
    render(<RetentionOverview />)
    expect(screen.queryByText(/pts/)).not.toBeInTheDocument()
    expect(screen.queryByText('Good')).not.toBeInTheDocument()
    expect(charts.get('Retention by Grade')!.compare).toBeUndefined()
  })

  it("marks the page busy while last year's figures are still the previous selection's", () => {
    // keepPreviousData holds the old comparison under the new season's label until it loads
    priorPlaceholder = true
    render(<RetentionOverview />)
    expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
  })
})

describe('session pairing waits for the session lineage map (session lineages PR3)', () => {
  it('shows the loading state while the map loads, never a name-paired chart', () => {
    lineagesState.value = { data: undefined, isLoading: true, error: null, refetch: vi.fn() }
    render(<RetentionOverview />)
    expect(screen.getByText('Loading retention data...')).toBeInTheDocument()
    expect(charts.size).toBe(0)
  })

  it('says the pairing failed and offers Try again, which refetches the map', () => {
    const refetch = vi.fn()
    lineagesState.value = { data: undefined, isLoading: false, error: new Error('boom'), refetch }
    render(<RetentionOverview />)
    expect(charts.size).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('does not pair a session with a new id by its name', () => {
    lineagesState.value = loadedLineages(lineageMap([]))
    render(<RetentionOverview />)
    expect(charts.get('Retention by 2026 Session')!.data[0]!.priorRate).toBeNull()
  })
})

describe('a refresh that fails after the page is up', () => {
  it('keeps the charts under one line, and Try again refetches', () => {
    refresh.error = new Error('boom')
    try {
      render(<RetentionOverview />)
      expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
      expect(charts.size).toBeGreaterThan(0)
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(refresh.refetch).toHaveBeenCalledTimes(1)
    } finally {
      refresh.error = null
    }
  })

  it('keeps the charts under one line when only the lineage map failed to refresh', () => {
    const refetch = vi.fn()
    lineagesState.value = { ...loadedLineages(LINEAGES), error: new Error('boom'), refetch }
    render(<RetentionOverview />)
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(charts.size).toBeGreaterThan(0)
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it("keeps this season's retention, waiting, while Try again asks for last year's and the lineage map", () => {
    prior = undefined
    lineagesState.value = { data: undefined, isLoading: true, error: null, refetch: vi.fn() }
    try {
      render(<RetentionOverview />)
      expect(screen.queryByText('Loading retention data...')).toBeNull()
      expect(charts.size).toBeGreaterThan(0)
      expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
    } finally {
      prior = priorLive
    }
  })

  it.each([false, true])(
    "keeps this season's retention when last year's was never read (lineage map failed too: %s)",
    (mapFailed) => {
      const mapRefetch = vi.fn()
      prior = undefined
      priorRefresh.error = new Error('down')
      if (mapFailed) {
        lineagesState.value = {
          data: undefined,
          isLoading: false,
          error: new Error('down'),
          refetch: mapRefetch,
        }
      }
      try {
        render(<RetentionOverview />)
        expect(screen.queryByText(/Failed to load/)).toBeNull()
        expect(
          screen.getAllByText("Couldn't load 2025's retention, so nothing is compared.")
        ).toHaveLength(1)
        expect(charts.size).toBeGreaterThan(0)
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(priorRefresh.refetch).toHaveBeenCalledTimes(1)
        expect(refresh.refetch).not.toHaveBeenCalled()
        expect(mapRefetch).toHaveBeenCalledTimes(mapFailed ? 1 : 0)
      } finally {
        prior = priorLive
        priorRefresh.error = null
      }
    }
  )

  it("says so when only last year's figures failed to refresh", () => {
    priorRefresh.error = new Error('boom')
    try {
      render(<RetentionOverview />)
      expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(priorRefresh.refetch).toHaveBeenCalledTimes(1)
    } finally {
      priorRefresh.error = null
    }
  })
})
