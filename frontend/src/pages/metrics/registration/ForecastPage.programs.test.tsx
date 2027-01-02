/**
 * Forecast's Weekend and Bay Area sections (kindred#3696, owner's mock of 2026-12-22): below the summer tables, never in
 * a summer number, with an "All programs" row after them. Both of the mock's states: goals entered, and none yet.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiForecastPrograms, ApiProgramForecast } from '../../../types/api-types'
import type { ForecastResponse, SessionForecast } from '../../../types/forecast'
import { sectionTotals } from '../../../test/forecastTotals'
import { pickWeek } from '../../../test/forecastWeekMenu'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const mockFetch = vi.fn()

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2027, availableYears: [2025, 2026, 2027] }),
}))
const mockUseMetricsSession = vi.fn()
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockUseMetricsSession(),
}))
vi.mock('../../../lib/pocketbase', () => ({ pb: { authStore: { token: 'test-token' } } }))
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))
const weekOptions = {
  data: [
    { week_number: 7, day_offset: 45, label: 'Week 7', is_today: false },
    { week_number: 8, day_offset: 52, label: 'Week 8 (Today)', is_today: true },
  ],
}
vi.mock('../../../hooks/useWeekOptions', () => ({ useWeekOptions: () => weekOptions }))
const downloads = vi.hoisted(() => ({ csv: vi.fn() }))
vi.mock('../../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../../utils/csvExport')>()),
  downloadCsv: downloads.csv,
}))

const { default: ForecastPage } = await import('./ForecastPage')

// ---------- summer ----------

const summerRow = (over: Partial<SessionForecast>): SessionForecast => ({
  session_cm_id: 1001,
  session_name: 'Session 2',
  session_type: 'main',
  participant_goal: 200,
  goal_enrolled: null,
  price: 5000,
  enrolled: 150,
  waitlisted: 4,
  pct_of_goal: 75,
  prior_year_count: 140,
  two_year_prior_count: 130,
  participants_vs_budget: -50,
  participants_vs_prior_year: 10,
  budget_revenue: 1000000,
  actual_revenue: 750000,
  revenue_delta: -250000,
  revenue_pct: 75,
  enrolled_boys: 70,
  enrolled_girls: 80,
  ...over,
})
const SUMMER_ROWS = [
  summerRow({}),
  summerRow({ session_cm_id: 1009, session_name: 'Pine and Creek Quest', session_type: 'quest' }),
]
const SUMMER: ForecastResponse = {
  year: 2027,
  sessions: SUMMER_ROWS,
  grand_total: summerRow({
    session_cm_id: 0,
    session_name: 'Grand Total',
    session_type: 'total',
    participant_goal: 400,
    enrolled: 300,
  }),
  week_number: null,
  day_offset: null,
  prior_basis: 'same_point',
  section_totals: sectionTotals(SUMMER_ROWS),
}

// ---------- the programs ----------

const program = (over: Partial<ApiProgramForecast>): ApiProgramForecast => ({
  name: 'Family Camp 1: Memorial Day Weekend',
  program_type: 'family',
  session_cm_ids: [3001],
  enrolled: 100,
  children: 45,
  adults: 55,
  infants: 4,
  families_without_adults: 0,
  enrolled_boys: null,
  enrolled_girls: null,
  waitlisted: 7,
  participant_goal: 90,
  pct_of_goal: 111.1,
  participants_vs_budget: 10,
  own_calendar: false,
  prior_year_count: 70,
  participants_vs_prior_year: 30,
  prior_as_of_date: '2025-12-22',
  prior_names: ['Family Camp 1: Memorial Day Weekend'],
  two_year_prior_count: 60,
  price: 700,
  budget_revenue: 63000,
  actual_revenue: 68500,
  revenue_delta: 5500,
  revenue_pct: 108.7,
  ...over,
})
const plain = { children: null, adults: null, infants: null, families_without_adults: null }
const WOMENS = program({
  ...plain,
  name: "Women's Weekend",
  program_type: 'adult',
  session_cm_ids: [3010],
  enrolled: 20,
  waitlisted: 0,
  participant_goal: 50,
  pct_of_goal: 40,
  participants_vs_budget: -30,
  own_calendar: true,
  opened_on: '2026-12-01',
  prior_opened_on: '2025-11-10',
  prior_year_count: 32,
  participants_vs_prior_year: -12,
  prior_names: ["Women's Weekend"],
  two_year_prior_count: 44,
  budget_revenue: 37500,
  actual_revenue: 15000,
  revenue_delta: -22500,
  revenue_pct: 40,
})
const YEAR_ONE = program({
  ...plain,
  name: "Camp's B*Mitzvah Program Year 1 - East Bay",
  program_type: 'bmitzvah',
  session_cm_ids: [3020],
  enrolled: 4,
  enrolled_boys: 3,
  enrolled_girls: 1,
  waitlisted: 0,
  participant_goal: 16,
  pct_of_goal: 25,
  participants_vs_budget: -12,
  prior_year_count: 9,
  participants_vs_prior_year: -5,
  prior_names: ["Camp's B*Mitzvah Program Year 1 - East Bay"],
  two_year_prior_count: 7,
  budget_revenue: 48000,
  actual_revenue: 12000,
  revenue_delta: -36000,
  revenue_pct: 25,
})
const HEBREW = program({
  ...plain,
  name: 'Hebrew',
  program_type: 'hebrew',
  session_cm_ids: [3030, 3031],
  enrolled: 5,
  enrolled_boys: 2,
  enrolled_girls: 3,
  waitlisted: 0,
  participant_goal: 20,
  pct_of_goal: 25,
  participants_vs_budget: -15,
  prior_year_count: 8,
  participants_vs_prior_year: -3,
  prior_names: ['Hebrew 1 - Wednesdays at 4pm', 'Hebrew 2 - Wednesdays at 4pm'],
  two_year_prior_count: 12,
  budget_revenue: null,
  actual_revenue: null,
  revenue_delta: null,
  revenue_pct: null,
})
const total = (over: Partial<ApiProgramForecast>) =>
  program({ ...plain, program_type: 'total', prior_names: null, prior_as_of_date: null, ...over })

const PROGRAMS: ApiForecastPrograms = {
  year: 2027,
  weekend: {
    rows: [program({}), WOMENS],
    not_offered: {
      prior_year_count: 26,
      prior_parts: [
        { name: 'Family Camp 7: Autumn Weekend', program_type: 'family', prior: 14 },
        { name: "Men's Weekend (3 nights)", program_type: 'adult', prior: 12 },
      ],
      two_year_prior_count: 31,
      two_year_parts: [{ name: 'Quiet Weekend', program_type: 'adult', prior: 31 }],
    },
    total: total({
      name: 'Weekend Programs',
      enrolled: 120,
      infants: 4,
      goal_enrolled: 120,
      participant_goal: 140,
      prior_year_count: 128,
      participants_vs_prior_year: -8,
      two_year_prior_count: 135,
    }),
  },
  bay_area: {
    rows: [YEAR_ONE, HEBREW],
    not_offered: null,
    total: total({
      name: 'Bay Area Programs',
      enrolled: 9,
      goal_enrolled: 9,
      participant_goal: 36,
      prior_year_count: 17,
      participants_vs_prior_year: -8,
      two_year_prior_count: 19,
    }),
  },
  all_programs: total({
    name: 'All programs',
    enrolled: 429,
    waitlisted: 11,
    goal_enrolled: 429,
    participant_goal: 576,
    pct_of_goal: 74.5,
    participants_vs_budget: -147,
    prior_year_count: 425,
    participants_vs_prior_year: 4,
    two_year_prior_count: 414,
  }),
}
const NO_GOAL = {
  participant_goal: null,
  goal_enrolled: null,
  pct_of_goal: null,
  participants_vs_budget: null,
  budget_revenue: null,
  revenue_delta: null,
  revenue_pct: null,
}
const noGoals = (section: ApiForecastPrograms['weekend']) => ({
  ...section,
  rows: section.rows.map((r) => ({ ...r, ...NO_GOAL })),
  total: { ...section.total, ...NO_GOAL },
})
const PROGRAMS_NO_GOALS: ApiForecastPrograms = {
  ...PROGRAMS,
  weekend: noGoals(PROGRAMS.weekend),
  bay_area: noGoals(PROGRAMS.bay_area),
  all_programs: { ...PROGRAMS.all_programs, ...NO_GOAL },
}
/** `PROGRAMS` with one weekend row changed. */
const withWeekend = (
  rows: ApiProgramForecast[],
  over: Partial<ApiForecastPrograms['weekend']> = {}
) => ({
  ...PROGRAMS,
  weekend: { ...PROGRAMS.weekend, rows, ...over },
})

// ---------- the page ----------

const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const asked: string[] = []
function serve(programs: ApiForecastPrograms | 'fails' | 'never', summer = SUMMER) {
  mockFetch.mockImplementation(async (url: string) => {
    asked.push(url)
    if (!url.startsWith('/api/metrics/forecast/programs')) return answer(summer)
    if (programs === 'never') return new Promise(() => {})
    return programs === 'fails'
      ? { ok: false, status: 500, json: async () => ({ detail: 'the programs broke' }) }
      : answer(programs)
  })
}
const ALL_SUMMER = {
  selectedSessionCmId: null,
  pickedSessions: null,
  selectedSession: undefined,
  selectedTeenType: null,
  selectedDuration: null,
  sessions: [],
  viewMode: 'all',
  sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
}
function show(picks: Record<string, unknown> = {}) {
  mockUseMetricsSession.mockReturnValue({ ...ALL_SUMMER, ...picks })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ForecastPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}
const table = async (first: string) => (await screen.findByText(first)).closest('table')!
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((c) => c.textContent)
const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!
const notes = (section: 'weekend' | 'bay_area') =>
  screen.getByTestId(`forecast-${section}-notes`).textContent

beforeEach(() => {
  vi.clearAllMocks()
  asked.length = 0
  serve(PROGRAMS)
})

describe('the two sections', () => {
  it("has the mock's columns, Infants in place of B / G on the weekends", async () => {
    show()
    const heads = (t: HTMLElement) =>
      within(t)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    const rest = ['WL', '% Goal', 'vs Budget', 'Prior Yr', 'vs same point', '2yr Prior']
    const money = ['Budget Rev', 'Actual Rev', 'Delta $', 'Rev%']
    expect(heads(await table('Family Camp 1'))).toEqual([
      ...['Program', 'Goal', 'Enrolled', 'Infants'],
      ...rest,
      ...money,
    ])
    expect(heads(await table('Hebrew'))).toEqual([
      ...['Program', 'Goal', 'Enrolled', 'B / G'],
      ...rest,
      ...money,
    ])
  })

  it("shows a Family Camp's people, theme and infants, and a program with none a dash", async () => {
    show()
    expect(cells(await rowOf('Family Camp 1'))).toEqual([
      'Family Camp 1Memorial Day Weekend · 45 children, 55 adults',
      ...['90', '100', '4', '7', '111.1%', '+10', '70', '+30', '60'],
      ...['$63,000', '$68,500', '+$5,500', '108.7%'],
    ])
    expect(cells(await rowOf("Women's Weekend")).slice(0, 5)).toEqual([
      "Women's Weekend",
      '50',
      '20',
      '--',
      '0',
    ])
  })

  it('names a Bay Area program short, with boys and girls', async () => {
    show()
    expect(cells(await rowOf('B*Mitzvah Y1 East Bay')).slice(0, 5)).toEqual([
      'B*Mitzvah Y1 East Bay',
      '16',
      '4',
      '3 / 1',
      '0',
    ])
  })

  // #2790: two of a season that would print the same print in full, on the row, in the notes and in the file
  const THREE = program({
    ...WOMENS,
    name: "Women's Weekend (4 nights)",
    prior_names: ["Women's Weekend (4 nights)"],
  })
  const TWO = program({
    ...WOMENS,
    name: "Women's Weekend (2 nights)",
    prior_names: ["Women's Weekend (2 nights)"],
    session_cm_ids: [3011],
  })

  it('gives two programs nobody named their full names', async () => {
    serve(
      withWeekend([program({}), THREE, TWO], {
        not_offered: {
          prior_year_count: 9,
          prior_parts: [
            { name: 'Quiet Weekend ($50 fee)', program_type: 'adult', prior: 4 },
            { name: 'Quiet Weekend ($90 fee)', program_type: 'adult', prior: 5 },
          ],
          two_year_prior_count: 3,
          two_year_parts: [{ name: 'Quiet Weekend ($50 fee)', program_type: 'adult', prior: 3 }],
        },
      })
    )
    show()
    expect(await screen.findByText("Women's Weekend (4 nights)")).toBeInTheDocument()
    expect(screen.getByText("Women's Weekend (2 nights)")).toBeInTheDocument()
    expect(screen.getByText('Family Camp 1')).toBeInTheDocument()
    const said = notes('weekend')
    expect(said).toContain("Own opening day: Women's Weekend (4 nights) Dec 1, 2026")
    expect(said).toContain(
      '2026: Quiet Weekend ($50 fee) (4), Quiet Weekend ($90 fee) (5). 2025: Quiet Weekend ($50 fee) (3).'
    )
    // The same program under the same name is no other name for it
    expect(said).not.toContain('is beside')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Download CSV' }))
    const file = String(downloads.csv.mock.calls[0]?.[0])
    expect(file).toContain("Weekend Programs,Women's Weekend (4 nights),")
    expect(file).toContain("Weekend Programs,Women's Weekend (2 nights),")
  })

  it('does not say a theme twice beside a full name', async () => {
    const other = { name: 'Family Camp 1: Winter Weekend', session_cm_ids: [3009] }
    serve(withWeekend([program({}), program(other)]))
    show()
    expect(cells(await rowOf('Family Camp 1: Winter Weekend'))[0]).toBe(
      'Family Camp 1: Winter Weekend45 children, 55 adults'
    )
  })

  it('keeps every row as wide as its headings, so a prior figure sits under its own', async () => {
    show()
    const rows = within(await table('Family Camp 1')).getAllByRole('row')
    const width = (r: HTMLElement) =>
      [...r.querySelectorAll<HTMLTableCellElement>('th, td')].reduce((n, c) => n + c.colSpan, 0)
    expect(rows.map(width)).toEqual(rows.map(() => width(rows[0]!)))
  })

  it("adds up last year's programs no row continues, then the total", async () => {
    show()
    expect(cells(await rowOf('Not offered in 2027'))).toEqual([
      'Not offered in 2027',
      '',
      '26',
      '−26',
      '31',
      '',
    ])
    const rows = within(await table('Family Camp 1')).getAllByRole('row')
    expect(rows.map((r) => r.querySelector('td')?.textContent).slice(-2)).toEqual([
      'Not offered in 2027',
      'Weekend Programs',
    ])
    expect(cells(rows.at(-1)!).slice(0, 5)).toEqual(['Weekend Programs', '140', '120', '4', '7'])
  })

  it('keeps the summer total apart, renamed, and adds every program in a row of its own', async () => {
    show()
    await screen.findByText('All programs')
    expect(screen.queryByText('Grand Total')).not.toBeInTheDocument()
    expect(cells(await rowOf('Summer total')).slice(0, 4)).toEqual([
      'Summer total',
      '400',
      'Max not set',
      '300',
    ])
    expect(cells(await rowOf('All programs')).slice(0, 7)).toEqual([
      'All programssummer, weekends and Bay Area',
      ...['576', '429', '--', '11', '74.5%', '−147'],
    ])
    const order = ['Summer total', 'Family Camp 1', 'Hebrew', 'All programs'].map((t) =>
      screen.getByText(t)
    )
    for (const [i, el] of order.slice(1).entries())
      expect(order[i]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('the notes', () => {
  it('says what a weekend counts and what last year means', async () => {
    show()
    await screen.findByText('Family Camp 1')
    const said = notes('weekend')
    expect(said).toContain(
      'Family Camp: people: children enrolled, the adults each family says are coming, and adults who signed up on their own.'
    )
    expect(said).not.toContain('only their children count')
    expect(said).toContain("Infants: children under 2 on the weekend's first day.")
    expect(said).toContain(
      'Prior Yr: the same program, as many days after its own sign-ups opened. Family Camps match by number, whatever their theme.'
    )
    expect(said).toContain(
      "Own opening day: Women's Weekend Dec 1, 2026 (last year Nov 10, 2025). Every other program counts from summer's opening."
    )
    expect(said).toContain(
      "Not offered in 2027: 2026: Family Camp 7 (14), Men's Weekend (12). 2025: Quiet Weekend (31)."
    )
    expect(said).not.toContain('Goals:')
    expect(notes('bay_area')).toContain('Hebrew: every class of the season, a child once in each.')
  })

  it("names the weekends where a family's adults are not known yet", async () => {
    serve(
      withWeekend([
        program({ families_without_adults: 1 }),
        program({
          name: 'Family Camp 2',
          prior_names: ['Family Camp 2'],
          session_cm_ids: [3002],
          families_without_adults: 2,
        }),
      ])
    )
    show()
    await screen.findByText('Family Camp 2')
    expect(notes('weekend')).toContain(
      'No number of adults is on file yet for 1 family on Family Camp 1 and 2 families on Family Camp 2, so only their children count.'
    )
  })

  it('names a program that ran under another name last year, and one already under way', async () => {
    serve(
      withWeekend([
        program({ name: 'Prospective Families Weekend', prior_names: ['Try Camp Weekend'] }),
        program({
          ...WOMENS,
          name: 'Teen Winter Retreat',
          prior_names: ['Teen Winter Retreat'],
          program_type: 'teen',
          prior_as_of_date: null,
        }),
      ])
    )
    show()
    await screen.findByText('Teen Winter Retreat')
    expect(notes('weekend')).toContain(
      "Prospective Families Weekend is beside Try Camp Weekend. Teen Winter Retreat has started, so it is beside last year's final."
    )
  })

  it('says vs final once every program has started', async () => {
    serve(withWeekend([program({ prior_as_of_date: null })]))
    show()
    const head = within(await table('Family Camp 1'))
    expect(head.getByRole('columnheader', { name: 'vs final' })).toBeInTheDocument()
    expect(notes('weekend')).toContain("Prior Yr: last year's final. Family Camps match by number")
  })

  it('says what Prior Yr is again under a table that compares with another day', async () => {
    const over = { prior_as_of_date: null }
    serve({
      ...PROGRAMS,
      bay_area: {
        ...PROGRAMS.bay_area,
        rows: [
          { ...YEAR_ONE, ...over },
          { ...HEBREW, ...over },
        ],
      },
    })
    show()
    const bayArea = within(await table('Hebrew'))
    expect(bayArea.getByRole('columnheader', { name: 'vs final' })).toBeInTheDocument()
    expect(notes('weekend')).toContain('as many days after its own sign-ups opened')
    expect(notes('bay_area')).toContain("Prior Yr: last year's final.")
  })

  it('says what Prior Yr is once when both tables compare with the same day', async () => {
    show()
    await screen.findByText('Family Camp 1')
    expect(notes('bay_area')).not.toContain('Prior Yr:')
  })

  it("does not say a program beside last year's final counts from summer's opening", async () => {
    serve(withWeekend([program({ prior_as_of_date: null }), WOMENS]))
    show()
    await screen.findByText('Family Camp 1')
    const said = notes('weekend')
    expect(said).toContain("Family Camp 1 has started, so it is beside last year's final.")
    expect(said).toContain("Own opening day: Women's Weekend")
    expect(said).not.toContain("counts from summer's opening")
  })

  it("says which programs a total's goal leaves out, and which have no fee", async () => {
    serve(
      withWeekend([program({}), { ...WOMENS, ...NO_GOAL, actual_revenue: null }], {
        total: { ...PROGRAMS.weekend.total, participant_goal: 90, goal_enrolled: 100 },
      })
    )
    show()
    await screen.findByText('Family Camp 1')
    const said = notes('weekend')
    expect(said).toContain(
      "Goals: the total's Goal, % Goal, vs Budget, Delta $ and Rev% count only programs whose goal is set: 100 of 120 people. Left out: Women's Weekend 20."
    )
    expect(said).toContain("No fee yet: Women's Weekend, so Actual Rev leaves it out.")
  })
})

describe('with no goals entered yet', () => {
  it('leaves every goal figure blank, All programs too, and still shows the revenue', async () => {
    serve(PROGRAMS_NO_GOALS)
    show()
    const blank = '---'
    const row = cells(await rowOf('Family Camp 1'))
    expect([row[1], row[5], row[6], row[10], row[12], row[13]]).toEqual(Array(6).fill(blank))
    expect([row[2], row[11]]).toEqual(['100', '$68,500'])
    const all = cells(await rowOf('All programs'))
    expect([all[1], all[5], all[6], all[10], all[12], all[13]]).toEqual(Array(6).fill(blank))
    expect(notes('weekend')).toContain(
      "Goals: none are set for these programs yet. Actual Rev is each program's fee × enrolled, with infants at their own price."
    )
    // Said once, under the first section
    expect(notes('bay_area')).not.toContain('Goals:')
  })
})

describe('when they show', () => {
  it.each([
    ['another view', { viewMode: 'sessions' }],
    ['a session picked', { selectedSessionCmId: 1001, pickedSessions: 1001 }],
    ['a teen program picked', { selectedTeenType: 'scit' }],
    ['a length picked', { selectedDuration: '2-week', durationParam: '2-week' }],
  ])('only with all of summer: not with %s', async (_words, picks) => {
    show(picks)
    await screen.findByText('Enrollment Forecast')
    await waitFor(() => expect(asked.some((url) => url.includes('/forecast?'))).toBe(true))
    expect(asked.some((url) => url.includes('/forecast/programs'))).toBe(false)
    expect(screen.queryByText('Weekend Programs')).not.toBeInTheDocument()
  })

  it('reads them at the week picked, like summer', async () => {
    show()
    await screen.findByText('Family Camp 1')
    await pickWeek('Week 7')
    await waitFor(() =>
      expect(asked).toContain('/api/metrics/forecast/programs?year=2027&day_offset=45')
    )
  })

  it("leaves out the last-year columns when the season's dates can't be used", async () => {
    serve(
      { ...PROGRAMS, prior_unavailable_reason: 'no_registration_anchor' },
      { ...SUMMER, prior_basis: 'unavailable' }
    )
    show()
    const t = await table('Family Camp 1')
    expect(within(t).queryByRole('columnheader', { name: 'Prior Yr' })).not.toBeInTheDocument()
    expect(within(t).queryByText('Not offered in 2027')).not.toBeInTheDocument()
    expect(notes('weekend')).not.toContain('Prior Yr')
  })

  it('leaves out a section with no program this year or before', async () => {
    serve({ ...PROGRAMS, bay_area: { rows: [], not_offered: null, total: total({}) } })
    show()
    await screen.findByText('All programs')
    expect(screen.queryByTestId('forecast-bay_area')).not.toBeInTheDocument()
  })

  it('shows them in a season with no summer sessions yet', async () => {
    serve(PROGRAMS, { ...SUMMER, sessions: [], section_totals: sectionTotals([]) })
    show()
    expect(await screen.findByText('Family Camp 1')).toBeInTheDocument()
    expect(screen.getByText('All programs')).toBeInTheDocument()
    expect(
      screen.getByText('No forecast data available for the selected filters')
    ).toBeInTheDocument()
  })

  it('keeps summer on screen when they fail, with a way to try again', async () => {
    const user = userEvent.setup()
    serve('fails')
    show()
    expect(await screen.findByText(/the programs broke/)).toBeInTheDocument()
    expect(screen.getByText('Summer total')).toBeInTheDocument()
    serve(PROGRAMS)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Family Camp 1')).toBeInTheDocument()
  })
})

describe('the file', () => {
  const csv = async () => {
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Download CSV' }))
    return String(downloads.csv.mock.calls[0]?.[0]).split(/\r?\n/)
  }

  it('carries both sections, their totals and All programs after the summer total', async () => {
    show()
    await screen.findByText('All programs')
    const lines = await csv()
    expect(lines[0]).toBe(
      'Section,Session,Goal,Max,Enrolled,Boys,Girls,Infants,Waitlisted,% Goal,vs Budget,Prior Yr,vs same point,2yr Prior,Budget Rev,Actual Rev,Delta $,Rev %'
    )
    const at = lines.findIndex((l) => l.startsWith(',Summer total,'))
    expect(at).toBeGreaterThan(0)
    expect(lines.slice(at + 1).filter(Boolean)).toEqual([
      'Weekend Programs,Family Camp 1,90,,100,,,4,7,111.1,10,70,30,60,63000,68500,5500,108.7',
      "Weekend Programs,Women's Weekend,50,,20,,,,0,40,-30,32,-12,44,37500,15000,-22500,40",
      'Weekend Programs,Not offered in 2027,,,,,,,,,,26,-26,31,,,,',
      'Weekend Programs,Total,140,,120,,,4,7,111.1,10,128,-8,135,63000,68500,5500,108.7',
      'Bay Area Programs,B*Mitzvah Y1 East Bay,16,,4,3,1,,0,25,-12,9,-5,7,48000,12000,-36000,25',
      'Bay Area Programs,Hebrew,20,,5,2,3,,0,25,-15,8,-3,12,,,,',
      'Bay Area Programs,Total,36,,9,,,,7,111.1,10,17,-8,19,63000,68500,5500,108.7',
      ',All programs,576,,429,,,,11,74.5,-147,425,4,414,63000,68500,5500,108.7',
    ])
  })

  it("names no one day over the change once a section compares with last year's final and another does not", async () => {
    serve(withWeekend([program({ prior_as_of_date: null })]))
    show()
    await screen.findByText('All programs')
    expect((await csv())[0]).toContain(',Prior Yr,vs Prior Yr,2yr Prior,')
  })

  it('waits for them, so no file is missing them', async () => {
    serve('never')
    show()
    await screen.findByText('Summer total')
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled()
  })

  it('stays shut when they fail, until they load', async () => {
    const user = userEvent.setup()
    serve('fails')
    show()
    await screen.findByText(/the programs broke/)
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled()
    serve(PROGRAMS)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Family Camp 1')
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled()
  })

  it('is the same file as before without them', async () => {
    show({ viewMode: 'sessions' })
    await screen.findByText('Summer total')
    expect((await csv())[0]).not.toContain('Infants')
  })
})

describe('a part that could not be read', () => {
  const words = '2026 could not be loaded, so nothing is compared with it.'

  it('is said over these sections, and asked for again', async () => {
    serve({ ...PROGRAMS, not_loaded: ['prior'] })
    show()
    const line = await screen.findByText(new RegExp(words))
    expect(await table('Family Camp 1')).toBeInTheDocument()

    serve(PROGRAMS)
    fireEvent.click(within(line).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(new RegExp(words))).toBeNull())
  })

  it('comes back with summer when Try again above asks for both', async () => {
    serve({ ...PROGRAMS, not_loaded: ['prior'] }, { ...SUMMER, not_loaded: ['prior'] })
    show()
    await table('Family Camp 1')

    serve(PROGRAMS)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(new RegExp(words))).toBeNull())
  })

  it('is said once when summer above says the same and more', async () => {
    serve({ ...PROGRAMS, not_loaded: ['prior'] }, { ...SUMMER, not_loaded: ['maxes', 'prior'] })
    show()
    await table('Family Camp 1')
    expect(screen.getAllByText(new RegExp(words))).toHaveLength(1)
  })

  it('is said once when summer above says the same', async () => {
    serve({ ...PROGRAMS, not_loaded: ['prior'] }, { ...SUMMER, not_loaded: ['prior'] })
    show()
    await table('Family Camp 1')
    expect(screen.getAllByText(new RegExp(words))).toHaveLength(1)
  })
})

describe('beside a season that cancelled a program (owner, Jan 1, 2027)', () => {
  const sweet = (campers: number, name = "Women's Weekend", cm_id = 3010) => ({
    cm_id,
    name,
    session_type: 'adult',
    campers,
  })
  const withTold = (not_compared: NonNullable<ApiForecastPrograms['weekend']['not_compared']>) => ({
    ...PROGRAMS,
    weekend: {
      ...PROGRAMS.weekend,
      rows: [
        program({}),
        { ...WOMENS, prior_year_count: null, participants_vs_prior_year: null, prior_names: null },
      ],
      not_compared,
    },
  })

  it('says it under its table, and that the row of every program leaves it out too', async () => {
    serve(withTold({ this_year: [sweet(20)], prior: [], two_year: [] }))
    show()
    await table('Family Camp 1')
    expect(notes('weekend')).toContain(
      "Not compared: Women's Weekend was cancelled in 2026, so its 20 count in Enrolled but not in the change."
    )
    expect(screen.getByTestId('forecast-all-notes')).toHaveTextContent(
      'Not compared: what a season cancelled, named above, is not in this change either.'
    )
  })

  it('says what last year leaves out', async () => {
    serve(withTold({ this_year: [], prior: [sweet(14, 'Quiet Weekend', 3011)], two_year: [] }))
    show()
    await table('Family Camp 1')
    expect(notes('weekend')).toContain(
      'Not compared: Quiet Weekend was cancelled in 2027, so 2026 (14) leaves it out too.'
    )
  })

  it('says it under the last row, and in the file, when this season cancelled every weekend', async () => {
    serve({
      ...PROGRAMS,
      weekend: {
        ...PROGRAMS.weekend,
        rows: [],
        not_offered: null,
        not_compared: { this_year: [], prior: [sweet(14, 'Quiet Weekend', 3011)], two_year: [] },
      },
    })
    show()
    const line =
      'Not compared: Quiet Weekend was cancelled in 2027, so 2026 (14) leaves it out too.'
    expect(await screen.findByTestId('forecast-all-notes')).toHaveTextContent(line)
    expect(screen.queryByTestId('forecast-weekend')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    expect(downloads.csv.mock.calls.at(-1)![0]).toContain(line)
  })

  it('shows no loss where last year cancelled every weekend of this year', async () => {
    serve({
      ...PROGRAMS,
      weekend: {
        ...PROGRAMS.weekend,
        rows: [{ ...WOMENS, prior_year_count: null, participants_vs_prior_year: null }],
        not_compared: { this_year: [sweet(20)], prior: [], two_year: [] },
        total: {
          ...PROGRAMS.weekend.total,
          prior_year_count: 26,
          participants_vs_prior_year: null,
        },
      },
    })
    show()
    const weekend = await table("Women's Weekend")
    const gone = within(weekend)
      .getAllByRole('row')
      .find((r) => r.textContent.startsWith('Not offered in 2027'))!
    expect(gone).toHaveTextContent('26---')
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    const file = String(downloads.csv.mock.calls.at(-1)![0])
    expect(file).toMatch(/Not offered in 2027.*,26,/)
    expect(file).not.toMatch(/,26,-26,/)
  })

  it('marks it in the file', async () => {
    serve(withTold({ this_year: [sweet(20)], prior: [], two_year: [] }))
    show()
    await table('Family Camp 1')
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    expect(downloads.csv.mock.calls.at(-1)![0]).toContain("Women's Weekend (cancelled in 2026)")
  })
})
