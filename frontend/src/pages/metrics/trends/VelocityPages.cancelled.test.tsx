/**
 * Trends > Velocity and Trends > Cancellations beside a season that cancelled a session (owner, Jan 1, 2027): this
 * season keeps everyone in its figures, and each change leaves out what the other season cancelled.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  PriorYearSessionSummary,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../../types/velocity'
import type { ApiSeasonsNotCompared } from '../../../types/api-types'
import { downloadCsv } from '../../../utils/csvExport'
import { nothingCancelled } from '../../../test/nothingCancelled'
import CancellationVelocityPage from './CancellationVelocityPage'
import VelocityPage from './VelocityPage'

const TASTE = 1001
const FIRST = 1002
const SECOND = 1003

const point = (enrolled: number, week = 1): WeeklyDataPoint => ({
  week_start: `2026-01-0${String(week)}`,
  week_end: '2026-01-11',
  week_label: `Week ${String(week)}`,
  week_number: week,
  enrolled,
  delta: enrolled,
  gross_enrolled: enrolled,
  weekly_new: enrolled,
  weekly_enrolled: enrolled,
  weekly_cancelled: 0,
  is_partial: false,
  days_in_week: 7,
})
const curve = (over: Partial<VelocityCurve>): VelocityCurve => ({
  year: 2026,
  session_cm_id: null,
  session_name: null,
  gender: null,
  daily: [],
  weekly: [],
  ...over,
})
const row = (cmId: number, name: string, enrolled: number) =>
  curve({ session_cm_id: cmId, session_name: name, weekly: [point(enrolled, 2)] })
const before = (cmId: number, name: string, enrolled: number): PriorYearSessionSummary => ({
  year: 2025,
  session_name: name,
  session_cm_id: cmId + 1000,
  current_session_cm_id: cmId,
  enrolled_at_current_week: enrolled,
  final_enrolled: enrolled,
  applications_at_current_week: enrolled,
  final_applications: enrolled,
})
const told = (over: Partial<ApiSeasonsNotCompared> = {}): ApiSeasonsNotCompared => ({
  ...nothingCancelled.data,
  ...over,
})
const taste = { cm_id: TASTE, name: 'Taste of Camp', session_type: 'main', campers: 100 }

/** Taste of Camp 100 and the rest 1,000, beside 2025's 950, which cancelled its Taste of Camp. */
function answer(over: Partial<VelocityResponse> = {}): VelocityResponse {
  const weekly = [point(700), point(1100, 2)]
  return {
    year: 2026,
    season_start: '2026-01-01',
    prior_basis: 'same_point',
    combined: curve({ weekly }),
    by_session: [
      row(TASTE, 'Taste of Camp', 100),
      row(FIRST, 'Session 2', 500),
      row(SECOND, 'Session 3', 500),
    ],
    by_gender: [],
    prior_years: [
      {
        year: 2025,
        daily: [],
        weekly: [point(600), point(950, 2)],
        at_current_point: 950,
        applications_at_current_point: 950,
        beside: { daily: [], weekly: [point(640), point(1000, 2)], by_gender: [] },
      },
    ],
    not_compared: { 2025: told({ this_year: [taste] }) },
    prior_year_by_gender: [],
    phase_markers: [],
    session_gender_breakdown: [],
    cancelled_to_date: 1100,
    prior_year_cancelled_to_date: [
      {
        year: 2025,
        cancelled_at_current_week: 950,
        cancelled_final: 950,
        has_cancellation_data: true,
        beside: 1000,
      },
    ],
    prior_year_session_summaries: [
      before(FIRST, 'Session 2', 450),
      before(SECOND, 'Session 3', 500),
    ],
    prior_year_season_starts: {},
    daily: [],
    weekly,
    warnings: [],
    ...over,
  }
}

const state = {
  data: answer(),
  priors: [2025],
  length: undefined as string | undefined,
}
vi.mock('../../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, availableYears: [2024, 2025, 2026] }),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    sessions: [],
    sessionTypesParam: 'main',
    durationParam: state.length,
  }),
}))
vi.mock('../../../hooks/useVelocityControls', () => ({
  useVelocityControls: () => ({
    splitByGender: false,
    genderBasis: 'field',
    setGenderBasis: vi.fn(),
    selectedPriorYears: state.priors,
    implicitDefaultPrior: null,
    droppedDefaultPrior: null,
    dropDefaultPrior: vi.fn(),
    priorYearOptions: [2025, 2024],
    togglePriorYear: vi.fn(),
    handleGenderToggle: vi.fn(),
  }),
}))
vi.mock('../../../hooks/useVelocity', () => ({
  useVelocity: () => ({ data: state.data, isLoading: false, error: null }),
}))
vi.mock('../../../kit/charts/SeasonCharts', () => import('../../../test/seasonChartsStub'))

const tableUnder = (heading: RegExp) =>
  within(screen.getByRole('heading', { name: heading }).closest<HTMLElement>('.card-lodge')!)
const cells = (heading: RegExp, name: string) =>
  within(tableUnder(heading).getByText(name).closest('tr')!)
    .getAllByRole('cell')
    .map((c) => c.textContent)
const seasons = () =>
  document.querySelector<HTMLElement>(
    '[data-tour="velocity-seasons"], [data-tour="cancel-velocity-seasons"]'
  )!
const lastCsv = (heading: RegExp) => {
  fireEvent.click(tableUnder(heading).getByRole('button', { name: /CSV/ }))
  return vi.mocked(downloadCsv).mock.calls.at(-1)![0].split(/\r?\n/)
}

beforeEach(() => {
  state.data = answer()
  state.priors = [2025]
  state.length = undefined
})

describe.each([
  ['Velocity', () => <VelocityPage />, /^By session/],
  ['Cancellations', () => <CancellationVelocityPage />, /^Cancellations by session/],
] as const)('%s beside a season that cancelled a session', (page, Page, bySession) => {
  it('keeps everyone in the figure, compares without it, and says so', () => {
    render(<Page />)
    expect(screen.getByText(/^1,100 .*, 50 more than 2025/)).toBeInTheDocument()
    expect(within(seasons()).getByText('+50')).toBeInTheDocument()
    expect(seasons()).toHaveTextContent(
      'Not compared: Taste of Camp was cancelled in 2025. It is in 2026’s line, but not in the change.'
    )
  })

  it('shows a dash beside it, never "new"', () => {
    render(<Page />)
    expect(cells(bySession, 'Taste of Camp').slice(2, 5)).toEqual(['—', '—', '—'])
    expect(tableUnder(bySession).queryByText('new')).toBeNull()
    expect(screen.queryByText('1 new')).toBeNull()
    expect(lastCsv(bySession)[1]).toMatch(/^Taste of Camp \(cancelled in 2025\),100,,,/)
  })

  it('compares a length as one total without it', () => {
    state.length = '1-week,3-week'
    state.data = answer({ prior_year_session_summaries: [] })
    render(<Page />)
    const total = tableUnder(bySession)
      .getByText(/^All .* sessions$/)
      .closest('tr')!
    expect(total).toHaveTextContent('1,100 vs 950 in 2025 at Wk 2 · +50')
    expect(lastCsv(bySession).at(-1)).toMatch(
      /^"Not compared: Taste of Camp was cancelled in 2025\./
    )
  })

  it('says each ticked season by itself', () => {
    state.priors = [2025, 2024]
    const data = answer()
    state.data = answer({
      prior_years: [
        ...data.prior_years,
        { year: 2024, daily: [], weekly: [point(980)], at_current_point: 980 },
      ],
      not_compared: {
        2025: told({ this_year: [taste] }),
        2024: told({ prior: [{ ...taste, cm_id: 7, name: 'River Quest', campers: 12 }] }),
      },
    })
    render(<Page />)
    expect(seasons()).toHaveTextContent(
      'Not compared: River Quest was cancelled in 2026. 2024’s line leaves it out too.'
    )
    expect(within(seasons()).getAllByText('Not compared:')).toHaveLength(2)
  })

  it('compares nothing with a season camp cancelled whole', () => {
    state.data = answer({
      prior_years: [],
      prior_year_cancelled_to_date: [],
      prior_year_session_summaries: [],
      not_compared: { 2025: told({ nothing_left: true, cancelled_seasons: [2025] }) },
    })
    render(<Page />)
    expect(seasons()).toHaveTextContent('2025 is not compared: all its sessions were cancelled.')
    expect(screen.queryByText(/more than 2025|level with 2025/)).toBeNull()
    expect(cells(bySession, 'Session 2').slice(2, 5)).toEqual(['—', '—', '—'])
    expect(page).toBeTruthy()
  })

  it('says nothing with nothing cancelled', () => {
    state.data = answer({ not_compared: { 2025: told() } })
    render(<Page />)
    expect(screen.queryByText(/Not compared|not compared/)).toBeNull()
  })
})

describe('Velocity week by week beside a season that cancelled a session', () => {
  it('compares each week without it', () => {
    render(<VelocityPage />)
    const week = (name: string) => cells(/^Week by week/, name).at(-1)
    expect([week('Week 1'), week('Week 2')]).toEqual(['▲ +40', '▲ +50'])
    const file = lastCsv(/^Week by week/)
    expect(file[1]).toMatch(/,700,600,40$/)
    expect(file.at(-1)).toMatch(/Taste of Camp was cancelled in 2025/)
  })
})
