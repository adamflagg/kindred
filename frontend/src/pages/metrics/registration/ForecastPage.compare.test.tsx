/**
 * Forecast compares two ways (owner, 2026-12-22): by session as Today does, with the all-gender cabins inside their
 * session, and by program length below it.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ForecastLengthRow,
  ForecastResponse,
  SessionForecast,
  WeekOption,
} from '../../../types/forecast'
import { downloadCsv } from '../../../utils/csvExport'
import { setSessionNames } from '../../../utils/sessionNameBook'
import { DELTA_INK } from '../../../utils/deltaTokens'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const mockFetch = vi.fn()
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2027, availableYears: [2025, 2026, 2027] }),
}))
const mockSession = vi.fn()
vi.mock('../../../hooks/useMetricsSession', () => ({ useMetricsSession: () => mockSession() }))
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))
const mockWeeks: { data: WeekOption[] } = { data: [] }
vi.mock('../../../hooks/useWeekOptions', () => ({ useWeekOptions: () => mockWeeks }))
vi.mock('../../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))

const { default: ForecastPage } = await import('./ForecastPage')

function row(over: Partial<SessionForecast>): SessionForecast {
  return {
    session_cm_id: 1,
    session_name: 'Session 2',
    session_type: 'main',
    participant_goal: null,
    price: null,
    enrolled: 0,
    waitlisted: 0,
    pct_of_goal: null,
    prior_year_count: null,
    two_year_prior_count: null,
    participants_vs_budget: null,
    participants_vs_prior_year: null,
    budget_revenue: null,
    actual_revenue: null,
    revenue_delta: null,
    revenue_pct: null,
    enrolled_boys: 0,
    enrolled_girls: 0,
    ...over,
  }
}

const TWO = row({
  session_cm_id: 9100002,
  session_name: 'Session 2',
  enrolled: 90,
  enrolled_boys: 40,
  enrolled_girls: 50,
  prior_year_count: 130,
  participants_vs_prior_year: -40,
  two_year_prior_count: 105,
  prior_parts: [
    { name: 'Session 2', prior: 70, folded: false },
    { name: 'Session 2a', prior: 40, folded: true },
    { name: 'Starter Camp 2', prior: 20, folded: true },
  ],
  two_year_parts: [
    { name: 'Session 2', prior: 80, folded: false },
    { name: 'Session 2b', prior: 25, folded: true },
  ],
})
const CABIN = row({
  session_cm_id: 9100021,
  session_name: 'All-Gender Cabin-Session 2 (7th & 8th grades)',
  session_type: 'ag',
  parent_cm_id: 9100002,
  enrolled: 7,
  prior_year_count: 6,
  participants_vs_prior_year: 1,
})
const FOUR = row({
  session_cm_id: 9100004,
  session_name: 'Session 4',
  enrolled: 30,
  prior_year_count: 50,
  prior_cabins_not_offered: 5,
  participants_vs_prior_year: -20,
})
const TOTAL = row({
  session_cm_id: 0,
  session_name: 'Total',
  session_type: 'total',
  enrolled: 120,
  prior_year_count: 182,
  participants_vs_prior_year: -62,
  two_year_prior_count: 105,
})

function length(over: Partial<ForecastLengthRow>): ForecastLengthRow {
  return {
    length: '2-week',
    sessions: [],
    prior_sessions: [],
    two_year_sessions: [],
    enrolled: 0,
    prior_year_count: null,
    participants_vs_prior_year: null,
    two_year_prior_count: null,
    participant_goal: null,
    pct_of_goal: null,
    max: null,
    max_enrolled: null,
    prior_max: null,
    by_session: null,
    ...over,
  }
}

/** The Session column of the file the page offers, header first. */
async function csvNames() {
  fireEvent.click((await screen.findAllByRole('button', { name: /CSV/ }))[0]!)
  const csv = vi.mocked(downloadCsv).mock.calls.at(-1)![0]
  return csv.split('\n').map((l) => l.split(',')[0]!.replaceAll('"', '').trim())
}

const LENGTHS: NonNullable<ForecastResponse['lengths']> = {
  rows: [
    length({
      length: '2-week',
      sessions: [{ name: 'Session 2', count: 90 }],
      prior_sessions: [
        { name: 'Session 4', count: 50 },
        { name: 'Session 2a', count: 40 },
      ],
      two_year_sessions: [{ name: 'Session 2b', count: 25 }],
      enrolled: 90,
      prior_year_count: 90,
      participants_vs_prior_year: 0,
      two_year_prior_count: 25,
      participant_goal: 100,
      pct_of_goal: 90,
      max: 120,
      prior_max: 100,
    }),
    length({
      length: '2.5-week',
      sessions: [{ name: 'Session 4', count: 30 }],
      enrolled: 30,
      by_session: [
        {
          session_name: 'Session 4',
          enrolled: 30,
          prior_year_count: 50,
          prior_sessions: ['Session 4'],
          prior_max: 100,
          split_with: null,
        },
      ],
    }),
    length({
      length: '3-week',
      prior_sessions: [{ name: 'Session 2', count: 92 }],
      two_year_sessions: [{ name: 'Session 2', count: 80 }],
      prior_year_count: 92,
      two_year_prior_count: 80,
    }),
  ],
  total: length({
    length: null,
    enrolled: 120,
    prior_year_count: 182,
    participants_vs_prior_year: -62,
    two_year_prior_count: 105,
  }),
}

function response(over: Partial<ForecastResponse> = {}): ForecastResponse {
  return {
    year: 2027,
    sessions: [TWO, CABIN, FOUR],
    grand_total: TOTAL,
    week_number: null,
    day_offset: null,
    prior_basis: 'same_point',
    section_totals: { camp: TOTAL },
    outside_rows: {
      camp: [
        {
          kind: 'not_offered',
          prior_year_count: 2,
          two_year_prior_count: null,
          prior_parts: [{ name: 'Session 6', prior: 2, folded: false }],
          two_year_parts: null,
        },
      ],
    },
    lengths: LENGTHS,
    ...over,
  }
}

function show(over: Partial<ForecastResponse> = {}) {
  mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(response(over)) })
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <ForecastPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const sessionTable = async () => (await screen.findAllByRole('table'))[0]!
const lengthTable = async () => (await screen.findAllByRole('table'))[1]!
const cells = (tr: HTMLElement) =>
  within(tr)
    .getAllByRole('cell')
    .map((c) => c.textContent)

beforeEach(() => {
  vi.clearAllMocks()
  mockWeeks.data = []
  mockSession.mockReturnValue({
    selectedSessionCmId: null,
    pickedSessions: null,
    selectedDuration: null,
    sessionTypesParam: 'main,embedded,ag',
    durationParam: undefined,
    sessions: [],
  })
})

describe('Forecast by session', () => {
  it('lists each all-gender cabin right under its session, muted, and keeps it there when sorted', async () => {
    show()
    const table = await sessionTable()
    const names = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((r) => cells(r)[0])
    const natural = ['Session 2', 'incl. AG 2 (7-8)', 'Session 4', 'Not offered in 2027', 'At Camp']
    expect(names()).toEqual(natural)
    expect(within(table).getByText('incl. AG 2 (7-8)').closest('td')!.className).toContain(
      'text-muted-foreground'
    )
    fireEvent.click(within(table).getByRole('button', { name: /vs same point/ }))
    expect(names()).toEqual([
      'Session 4',
      'Session 2',
      'incl. AG 2 (7-8)',
      'Not offered in 2027',
      'At Camp',
    ])
  })

  it('keeps every row as wide as its headings, so a prior figure sits under its own', async () => {
    show()
    const rows = within(await sessionTable()).getAllByRole('row')
    const width = (r: HTMLElement) =>
      [...r.querySelectorAll<HTMLTableCellElement>('th, td')].reduce((n, c) => n + c.colSpan, 0)
    expect(rows.map(width)).toEqual(rows.map(() => width(rows[0]!)))
  })

  it("dots a figure that added sessions, with Today's breakdown, both years", async () => {
    show()
    const table = await sessionTable()
    fireEvent.focus(within(table).getByRole('button', { name: '130' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      '2026: Session 2 70 · 2a 40 · Starter Camp 2 20Sessions with no 2027 match are added to the session that contains them.'
    )
    fireEvent.blur(within(table).getByRole('button', { name: '130' }))
    fireEvent.focus(within(table).getAllByRole('button', { name: '105' })[0]!)
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      '2025: Session 2 80 · 2b 25Sessions with no 2027 match are added to the session that contains them.'
    )
    expect(within(table).queryByRole('button', { name: '50' })).toBeNull()
  })

  it('says the same under the table without hovering', async () => {
    show()
    const notes = await screen.findByTestId('forecast-session-notes')
    expect(notes).toHaveTextContent(
      'Dotted figures add sessions with no match in 2027 to the session whose dates contain them.'
    )
    expect(notes).toHaveTextContent(
      '2026: Session 2 130 = Session 2 70 + Session 2a 40 + Starter Camp 2 20'
    )
    expect(notes).toHaveTextContent('2025: Session 2 105 = Session 2 80 + Session 2b 25')
    expect(notes).toHaveTextContent(
      "All-gender cabins count in their session, this year and last. Session 4's 50 includes 5 campers in all-gender cabins not offered in 2027."
    )
    expect(notes).toHaveTextContent(
      'Not offered in 2027 counts in At Camp but in no session: Session 6 2 (2026).'
    )
  })

  it("names what leaves a session's goal blank", async () => {
    show({
      session_types: { 'All-Gender Cabin-Session 2 (7th & 8th grades)': 'ag' },
      sessions: [
        { ...TWO, goal_missing: ['All-Gender Cabin-Session 2 (7th & 8th grades)'] },
        CABIN,
        FOUR,
      ],
    })
    expect(await screen.findByTestId('forecast-session-notes')).toHaveTextContent(
      "Session 2's goal is blank until AG 2 (7-8) has one too."
    )
  })

  it('names the cabins with no goal beside a session that has none either', async () => {
    show({
      session_types: { 'All-Gender Cabin-Session 2 (7th & 8th grades)': 'ag' },
      sessions: [
        { ...TWO, goal_missing: ['Session 2', 'All-Gender Cabin-Session 2 (7th & 8th grades)'] },
        CABIN,
        FOUR,
      ],
    })
    expect(await screen.findByTestId('forecast-session-notes')).toHaveTextContent(
      "Session 2's goal is blank until it and AG 2 (7-8) have one too."
    )
  })

  it("names a split's other part as its row does", async () => {
    const given = (cm_id: number, name: string, short_name: string) => ({
      year: 2027,
      cm_id,
      name,
      session_type: 'main',
      parent_id: 0,
      short_name,
      tiny_name: '',
    })
    setSessionNames([
      given(FOUR.session_cm_id, 'Session 3 North', 'Three N'),
      given(9100032, 'Session 3 South', 'Three S'),
    ])
    show({
      session_types: { 'Session 3 North': 'main', 'Session 3 South': 'main' },
      sessions: [
        {
          ...FOUR,
          session_name: 'Session 3 North',
          compared_enrolled: 44,
          split_with: ['Session 3 South'],
        },
        row({
          session_cm_id: 9100032,
          session_name: 'Session 3 South',
          enrolled: 20,
          split_with: ['Session 3 North'],
          two_year_split_with: ['Session 3 North'],
        }),
      ],
      lengths: null,
    })
    const table = await sessionTable()
    storeSessionNames()
    expect(table).toHaveTextContent('44 together with Three S')
    expect(table).toHaveTextContent('counted with Three N')
  })

  it("compares a split's parts together on one row, in Today's words", async () => {
    show({
      sessions: [
        {
          ...FOUR,
          session_name: 'Session 3 North',
          compared_enrolled: 44,
          split_with: ['Session 3 South'],
        },
        row({
          session_cm_id: 9100032,
          session_name: 'Session 3 South',
          enrolled: 20,
          split_with: ['Session 3 North'],
          two_year_split_with: ['Session 3 North'],
        }),
      ],
      outside_rows: {
        camp: [
          {
            kind: 'repeats',
            enrolled: 6,
            prior_year_count: 2,
            two_year_prior_count: null,
            prior_parts: null,
            two_year_parts: null,
          },
        ],
      },
      lengths: null,
    })
    const table = await sessionTable()
    expect(table).toHaveTextContent('44 together with Session 3 South')
    // Both years' figures are on that row, so the words are said once, across the prior columns
    expect(within(table).getByText('counted with Session 3 North').closest('td')).toHaveAttribute(
      'colspan',
      '3'
    )
    // This year's second places are in the total's change, so the row shows its share of it
    const second = within(table).getByText('Second place, same camper').closest('tr')!
    expect(cells(second)).toEqual(['Second place, same camper', '', '2', '+4', '', ''])
    expect(screen.getByTestId('forecast-session-notes')).toHaveTextContent(
      'Second place, same camper: a camper in two linked sessions is compared once on their row and counts twice in At Camp.'
    )
    fireEvent.click(screen.getAllByRole('button', { name: /CSV/ })[0]!)
    expect(vi.mocked(downloadCsv).mock.calls[0]![0]).toMatch(/same camper"?,,,,,,,,,2,4,/)
  })

  it("says in the file what the screen says of a split's rows", async () => {
    const split = (over: Partial<SessionForecast> = {}) => [
      {
        ...FOUR,
        session_name: 'Session 3 North',
        compared_enrolled: 44,
        split_with: ['Session 3 South'],
        ...over,
      },
      row({
        session_cm_id: 9100032,
        session_name: 'Session 3 South',
        enrolled: 20,
        split_with: ['Session 3 North'],
      }),
    ]
    show({ sessions: split(), lengths: null })
    await sessionTable()
    expect((await csvNames()).slice(1, 3)).toEqual([
      'Session 3 North (44 together with Session 3 South)',
      'Session 3 South (counted with Session 3 North)',
    ])
    // With no prior year in the file there is nothing to compare, as on screen
    cleanup()
    vi.mocked(downloadCsv).mockClear()
    show({ sessions: split(), lengths: null, prior_basis: 'unavailable' })
    await sessionTable()
    expect((await csvNames()).slice(1, 3)).toEqual(['Session 3 North', 'Session 3 South'])
  })

  it('names the column when only the figure of two years back is on another row', async () => {
    const south = row({
      session_name: 'Session 3 South',
      enrolled: 20,
      prior_year_count: 18,
      two_year_split_with: ['Session 3 North'],
    })
    show({ sessions: [south], lengths: null })
    await sessionTable()
    expect((await csvNames())[1]).toBe('Session 3 South (2yr Prior counted with Session 3 North)')
  })

  it("says whose campers only the total's change counts, when a session has no match", async () => {
    const fresh = row({ session_cm_id: 9100007, session_name: 'Session 7', enrolled: 12 })
    const said = "At Camp's −62 also counts sessions with no match in 2026: Session 7 12."
    show({ sessions: [TWO, CABIN, FOUR, fresh] })
    expect(await screen.findByTestId('forecast-session-notes')).toHaveTextContent(said)
    cleanup()
    show()
    expect(await screen.findByTestId('forecast-session-notes')).not.toHaveTextContent(
      'no match in 2026'
    )
  })

  it('exports the cabins and the row outside the sessions, as on screen', async () => {
    show()
    await sessionTable()
    fireEvent.click(screen.getAllByRole('button', { name: /CSV/ })[0]!)
    const csv = vi.mocked(downloadCsv).mock.calls[0]![0]
    const names = csv.split('\n').map((l) => l.split(',')[0]!.replaceAll('"', '').trim())
    expect(names.slice(0, 6)).toEqual([
      'Session',
      'Session 2',
      'incl. AG 2 (7-8)',
      'Session 4',
      'Not offered in 2027',
      'Total',
    ])
  })
})

describe('Forecast by program length', () => {
  it('names the sessions each year counts, with the two-year prior beside the prior', async () => {
    show()
    const table = await lengthTable()
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent.replace(/[↑↓↕]/g, ''))
    ).toEqual([
      'Length',
      'Sessions counted',
      'Enrolled',
      'Prior Yr',
      'vs same point',
      '2yr Prior',
      'Goal',
      '% Goal',
      'Max filled',
      'Prior Yr Max filled',
    ])
    const two = cells(within(table).getAllByRole('row')[1]!)
    expect(two[0]).toBe('2 weeks')
    expect(two[1]).toMatch(
      /2027\s*Session 2 90.*2026\s*Session 4 50 · Session 2a 40.*2025\s*Session 2b 25/
    )
    expect(two.slice(2)).toEqual([
      '90',
      '90',
      '0',
      '25',
      '100',
      '90.0%',
      '75% of 120',
      '90% of 100',
    ])
  })

  it('says "Max not set" for a length with a session that has none, and never a percent (#2942)', async () => {
    show()
    const half = cells(within(await lengthTable()).getAllByRole('row')[2]!)
    expect(half.slice(-2)).toEqual(['Max not set', '---'])
  })

  it('leaves the prior column out when last year had no Max at all', async () => {
    const [two] = LENGTHS.rows
    show({ lengths: { rows: [{ ...two!, prior_max: null }], total: null } })
    expect(await lengthTable()).not.toHaveTextContent('Prior Yr Max filled')
  })

  it("the total's Max counts only the sessions that have one, and says how many campers that is", async () => {
    show({
      lengths: {
        rows: LENGTHS.rows,
        total: { ...LENGTHS.total!, max: 120, max_enrolled: 90 },
      },
    })
    const total = cells(
      within(await lengthTable())
        .getAllByRole('row')
        .at(-1)!
    )
    expect(total.at(-2)).toBe('75% of 120')
    expect(screen.getByTestId('forecast-length-notes')).toHaveTextContent(
      "Total's Max counts only sessions whose Max is set: 90 of 120 campers."
    )
  })

  it("a length last year did not run has no gain or loss, and shows its session's own comparison", async () => {
    show()
    const half = within(await lengthTable()).getAllByRole('row')[2]!
    const c = cells(half)
    expect(c[0]).toBe('2.5 weeks')
    expect(c[1]).toContain('no 2.5-week program')
    expect(c[1]).toContain("By session: 30 vs 50 in 2026's Session 4, −20 · it was 50% full")
    expect(c.slice(2, 8)).toEqual(['30', '---', 'no match', '---', '---', '---'])
  })

  it('never starts a wrapped line with the dot between two sessions', async () => {
    show()
    const first = within(await lengthTable()).getByText('50', {
      selector: '.whitespace-nowrap *',
    })
    expect(first.closest('.whitespace-nowrap')).toHaveTextContent(/^Session 4 50 ·$/)
  })

  it('a length only last year ran has no match either', async () => {
    show()
    const c = cells(within(await lengthTable()).getAllByRole('row')[3]!)
    expect(c[1]).toContain('no 3-week program')
    expect(c.slice(2, 5)).toEqual(['---', '92', 'no match'])
  })

  it('shows no figure, not "no program", when last year had no such opening to read', async () => {
    const [, half] = LENGTHS.rows
    const none = { prior_year_count: null, participants_vs_prior_year: null }
    show({
      opening: 'priority',
      day_offset: 1,
      as_of_date: '2026-11-04',
      prior_as_of_date: null,
      lengths: {
        rows: [
          {
            ...half!,
            by_session: [{ ...half!.by_session![0]!, prior_year_count: null, prior_sessions: [] }],
          },
        ],
        total: { ...LENGTHS.total!, ...none, two_year_prior_count: null },
      },
    })
    const c = cells(within(await lengthTable()).getAllByRole('row')[1]!)
    expect(c[1]).toMatch(/2027\s*Session 4 30\s*2026\s*---$/)
    expect(c.slice(2, 6)).toEqual(['30', '---', '---', '---'])
    expect(await lengthTable()).not.toHaveTextContent(/no match|program/)
  })

  it('ends on the same total as the session table, and says how the lines make it', async () => {
    show()
    const total = cells(
      within(await lengthTable())
        .getAllByRole('row')
        .at(-1)!
    )
    expect(total.slice(0, 6)).toEqual(['At Camp', '', '120', '182', '−62', '105'])
    const notes = screen.getByTestId('forecast-length-notes')
    expect(notes).toHaveTextContent(
      "At Camp: 0, plus 2.5 weeks' 30 with no match, less 3 weeks' 92 that 2027 doesn't run, make −62."
    )
  })

  it('has its own Copy and CSV', async () => {
    show()
    await lengthTable()
    const buttons = screen.getAllByRole('button', { name: /CSV/ })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[1]!)
    const [csv, file] = vi.mocked(downloadCsv).mock.calls[0]!
    expect(file).toContain('program-length')
    expect(csv).toContain('Session 4 50; Session 2a 40')
    expect(csv.trim().split('\n')).toHaveLength(5)
  })

  it('heads the two tables only when both show', async () => {
    show()
    await sessionTable()
    expect(screen.getByRole('heading', { name: 'By session' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'By program length' })).toBeInTheDocument()
  })

  it('several lengths picked: the total is theirs, not At Camp (#3513)', async () => {
    show({ durations: ['2-week', '2.5-week', '3-week'] })
    const rows = within(await lengthTable()).getAllByRole('row')
    expect(rows.map((tr) => tr.firstElementChild?.textContent)).toContain('Total')
    expect(rows.map((tr) => tr.firstElementChild?.textContent)).not.toContain('At Camp')
  })

  it('names At Camp when Quests show too', async () => {
    const quest = row({
      session_cm_id: 9100500,
      session_name: 'Quest 1',
      session_type: 'quest',
      enrolled: 4,
    })
    show({
      sessions: [TWO, CABIN, FOUR, quest],
      section_totals: { camp: TOTAL, quest: { ...TOTAL, enrolled: 4 } },
    })
    await sessionTable()
    expect(screen.queryByRole('heading', { name: 'By session' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'At Camp by program length' })).toBeInTheDocument()
  })

  it("says nothing of earlier years when the season's dates can't be used (MG-8)", async () => {
    show({ prior_basis: 'unavailable' })
    const table = await lengthTable()
    expect(table).not.toHaveTextContent('2026')
    expect(table).not.toHaveTextContent('Prior')
    expect(await sessionTable()).not.toHaveTextContent('Not offered')
    expect(screen.queryByTestId('forecast-session-notes')).not.toHaveTextContent('2026')
  })

  it('compares on the priority date as on any other day', async () => {
    show({ day_offset: 0 })
    expect(cells(within(await lengthTable()).getAllByRole('row')[1]!)[4]).toBe('0')
  })

  it("a past week says goals and Maxes are today's", async () => {
    show({ day_offset: 13, week_number: 2 })
    await lengthTable()
    expect(screen.getByTestId('forecast-length-notes')).toHaveTextContent(
      "Goals and Max are as they stand now, not that week's."
    )
  })
})

describe('Forecast while the office catches up with an opening', () => {
  const waiting = (count: number, over: Partial<ForecastResponse> = {}) => {
    const view = show(over)
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            String(url).includes('/registration?') ? { total_enrolled: count } : response(over)
          ),
      })
    )
    return view
  }
  const change = async () =>
    within(await sessionTable())
      .getAllByText('−40')[0]!
      .closest('td')!

  it('says how many wait beside the subtitle, on its line, and turns every change against last year grey', async () => {
    waiting(140)
    const line = await screen.findByTestId('waiting-line')
    expect(line).toHaveTextContent('140 waiting for approval, so this will rise')
    expect(line.previousElementSibling).toHaveTextContent(
      /^Budget goals and revenue projections for/
    )
    expect((await change()).className).toContain(DELTA_INK.neutral)
    const total = within(await lengthTable())
      .getByText('−62')
      .closest('td')!
    expect(total.className).toContain(DELTA_INK.neutral)
    const own = within(await lengthTable()).getByText('−20')
    expect(own.className).toContain(DELTA_INK.neutral)
  })

  it('counts the campers in the scope on the page', async () => {
    waiting(140)
    await screen.findByTestId('waiting-line')
    const url = mockFetch.mock.calls
      .map(([u]) => String(u))
      .find((u) => u.includes('/registration?'))
    const asked = new URL(url!, 'http://localhost').searchParams
    expect(Object.fromEntries(asked)).toEqual({
      year: '2027',
      session_types: 'main,embedded,ag',
      statuses: 'applied',
    })
  })

  it('says nothing about a past week, a season that is over, or 25 or fewer', async () => {
    for (const [count, over] of [
      [140, { day_offset: 7, week_number: 1 }],
      [140, { prior_basis: 'final' }],
      [25, {}],
    ] as const) {
      const { unmount } = waiting(count, over)
      expect((await change()).className).not.toContain(DELTA_INK.neutral)
      expect(screen.queryByTestId('waiting-line')).toBeNull()
      unmount()
    }
  })
})

describe('Forecast with a length picked: a plain filter (owner, 2026-12-23)', () => {
  const [weeks, half, only2026] = LENGTHS.rows
  const PICKED: Partial<ForecastResponse> = {
    durations: ['2-week'],
    sessions: [TWO, CABIN],
    section_totals: {
      camp: {
        ...TOTAL,
        enrolled: 90,
        prior_year_count: 130,
        participants_vs_prior_year: -40,
        two_year_prior_count: 105,
      },
    },
    outside_rows: {},
    lengths: { rows: [weeks!], total: null },
  }
  const pickLength = (selectedDuration: string) =>
    mockSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      selectedDuration,
      sessionTypesParam: 'main,embedded,ag,scit,tli',
      durationParam: selectedDuration,
      sessions: [],
    })
  const texts = async (table: Promise<HTMLElement>) =>
    within(await table)
      .getAllByRole('row')
      .slice(1)
      .map(cells)

  beforeEach(() => {
    pickLength('2-week')
  })

  it('asks for camp sessions only, as Today does', async () => {
    show(PICKED)
    await sessionTable()
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    const url = String(mockFetch.mock.calls[0]![0])
    expect(decodeURIComponent(url)).toContain('session_types=main,embedded,ag&')
    expect(url).toContain('duration=2-week')
  })

  it.each([
    [
      'a session',
      { selectedSessionCmId: 9100002, pickedSessions: 9100002 },
      'main,embedded,ag,quest',
    ],
    ['a teen program', { selectedTeenType: 'scit' }, 'scit'],
  ])(
    'a link that names %s beside a length shows that, not the length',
    async (_what, pick, types) => {
      mockSession.mockReturnValue({
        selectedSessionCmId: null,
        pickedSessions: null,
        selectedTeenType: null,
        selectedDuration: '2-week',
        durationParam: '2-week',
        sessionTypesParam: types,
        sessions: [],
        ...pick,
      })
      show({ lengths: null })
      await sessionTable()
      const url = decodeURIComponent(String(mockFetch.mock.calls[0]![0]))
      expect(url).toContain(`session_types=${types}`)
      expect(url).not.toContain('duration')
    }
  )

  it('draws both tables, each row as it is with nothing picked, and one row needs no total', async () => {
    const whole = show()
    const [two, cabin] = await texts(sessionTable())
    const [row2] = await texts(lengthTable())
    whole.unmount()

    show(PICKED)
    expect(await texts(sessionTable())).toEqual([two, cabin])
    expect(two!.slice(8, 11)).toEqual(['130', '−40', '105'])
    expect(await texts(lengthTable())).toEqual([row2])
  })

  it('keeps the notes its figures need, and none about blank columns', async () => {
    show(PICKED)
    await sessionTable()
    const notes = screen.getByTestId('forecast-session-notes')
    expect(notes).toHaveTextContent('Session 2 130 = Session 2 70 + Session 2a 40')
    expect(notes).toHaveTextContent('All-gender cabins count in their session, this year and last')
    expect(notes).not.toHaveTextContent(/only the total compares|counted:/)
  })

  it('each heading says what its table compares, only while a length is picked', async () => {
    const whole = show()
    await sessionTable()
    expect(document.body).not.toHaveTextContent('its own match')
    whole.unmount()

    show(PICKED)
    await sessionTable()
    const heading = (name: string) => screen.getByRole('heading', { name }).parentElement
    expect(heading('By session')).toHaveTextContent(
      'each session beside its own match in 2026 and 2025'
    )
    expect(heading('By program length')).toHaveTextContent(
      'every 2-week session beside every one in 2026 and 2025'
    )
  })

  it("claims no comparison when the season's dates can't be used (MG-8)", async () => {
    show({ ...PICKED, prior_basis: 'unavailable' })
    await sessionTable()
    expect(screen.getByRole('heading', { name: 'By program length' })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/beside|2026/)
  })

  it('two sessions add up to a total of their own', async () => {
    show({
      ...PICKED,
      sessions: [TWO, CABIN, FOUR],
      section_totals: {
        camp: { ...TOTAL, prior_year_count: 180, participants_vs_prior_year: -60 },
      },
    })
    const rows = await texts(sessionTable())
    expect(rows.at(-1)![0]).toBe('Total')
    expect(rows.at(-1)!.slice(8, 10)).toEqual(['180', '−60'])
    expect(await texts(lengthTable())).toHaveLength(1)
  })

  it('a session not offered this year is a second line, so it has a total too', async () => {
    show({ ...PICKED, outside_rows: response().outside_rows! })
    const rows = await texts(sessionTable())
    expect(rows.map((r) => r[0])).toEqual([
      'Session 2',
      'incl. AG 2 (7-8)',
      'Not offered in 2027',
      'Total',
    ])
    expect(screen.getByTestId('forecast-session-notes')).toHaveTextContent(
      'Not offered in 2027 counts in Total but in no session: Session 6 2 (2026).'
    )
  })

  it('says how many the total compares when a split runs in two lengths', async () => {
    const south = {
      ...FOUR,
      session_name: 'Session 3 South',
      prior_year_count: null,
      participants_vs_prior_year: null,
      split_with: ['Session 3 North'],
      split_length: '1-week' as const,
      two_year_split_with: ['Session 3 North'],
      two_year_split_length: '1-week' as const,
    }
    show({
      ...PICKED,
      sessions: [TWO, south],
      section_totals: {
        camp: { ...PICKED.section_totals!['camp']!, enrolled: 120, compared_enrolled: 90 },
      },
    })
    const rows = await texts(sessionTable())
    // North runs one week, so it is not on screen
    expect(rows[1]).toContain('counted with Session 3 North (1 week)')
    expect(rows.at(-1)![0]).toBe('Total90 compared')
    expect(rows.at(-1)!.slice(8, 10)).toEqual(['130', '−40'])
    const names = await csvNames()
    expect(names).toContain('Session 3 South (counted with Session 3 North (1 week))')
    expect(names).toContain('Total (90 compared)')
  })

  it('a length last year did not run keeps "no match", and its session its own', async () => {
    pickLength('2.5-week')
    show({
      ...PICKED,
      durations: ['2.5-week'],
      sessions: [FOUR],
      section_totals: { camp: { ...TOTAL, enrolled: 30 } },
      lengths: { rows: [half!], total: null },
    })
    expect((await texts(sessionTable()))[0]!.slice(8, 10)).toEqual(['50', '−20'])
    expect((await texts(lengthTable()))[0]!.slice(2, 5)).toEqual(['30', '---', 'no match'])
  })

  it('a length this year does not run says so over its length row', async () => {
    pickLength('3-week')
    show({
      ...PICKED,
      durations: ['3-week'],
      sessions: [],
      section_totals: { camp: { ...TOTAL, enrolled: 0 } },
      lengths: { rows: [only2026!], total: null },
    })
    expect(await screen.findByText('No 3-week program in 2027')).toBeInTheDocument()
    expect((await texts(sessionTable()))[0]!.slice(2, 5)).toEqual(['---', '92', 'no match'])
    expect(screen.getAllByRole('table')).toHaveLength(1)
  })

  it('By program length says it too, on the line for a length last year did not run', async () => {
    pickLength('2.5-week')
    const own = {
      ...half!.by_session![0]!,
      session_name: 'Session 3 South',
      prior_year_count: null,
    }
    show({
      ...PICKED,
      durations: ['2.5-week'],
      sessions: [FOUR],
      section_totals: { camp: { ...TOTAL, enrolled: 30 } },
      lengths: {
        rows: [
          {
            ...half!,
            by_session: [{ ...own, split_with: ['Session 3 North'], split_length: '1-week' }],
          },
        ],
        total: null,
      },
    })
    expect((await texts(lengthTable()))[0]!.join(' ')).toMatch(
      /Session 3 South is counted with Session 3 North \(1 week\)/
    )
  })

  it('a length only a teen program runs this year is no camp session, as on Today', async () => {
    pickLength('3-week')
    show({
      ...PICKED,
      durations: ['3-week'],
      length_teens_only: true,
      sessions: [],
      section_totals: { camp: { ...TOTAL, enrolled: 0 } },
      lengths: { rows: [only2026!], total: null },
    })
    expect(await screen.findByText('No camp session of 3 weeks in 2027')).toBeInTheDocument()
  })

  it('a length no season ran has nothing to show', async () => {
    pickLength('4-week+')
    show({ ...PICKED, durations: ['4-week+'], sessions: [], lengths: { rows: [], total: null } })
    expect(await screen.findByText(/No forecast data available/)).toBeInTheDocument()
  })
})

describe('Forecast beside a season that cancelled a session (owner, Jan 1, 2027)', () => {
  const TASTE = row({
    session_cm_id: 9100001,
    session_name: 'Taste of Camp',
    session_type: 'embedded',
    enrolled: 100,
  })
  const ONE = row({
    session_cm_id: 9100002,
    session_name: 'Session 2',
    enrolled: 1000,
    prior_year_count: 950,
    participants_vs_prior_year: 50,
  })
  const ALL = row({
    session_cm_id: 0,
    session_name: 'Total',
    session_type: 'total',
    enrolled: 1100,
    compared_enrolled: 1000,
    prior_year_count: 950,
    participants_vs_prior_year: 50,
  })
  const apart = (campers: number) => ({
    cm_id: 9100001,
    name: 'Taste of Camp',
    session_type: 'embedded',
    campers,
  })
  const taste = [{ name: 'Taste of Camp', count: 100 }]
  const thirdSeason: Partial<ForecastResponse> = {
    sessions: [TASTE, ONE],
    grand_total: ALL,
    section_totals: { camp: ALL },
    outside_rows: {},
    not_compared: { camp: { this_year: [apart(100)], prior: [], two_year: [] } },
    lengths: {
      rows: [
        length({
          length: '1-week',
          sessions: taste,
          not_compared: taste,
          enrolled: 100,
          by_session: [
            {
              session_name: 'Taste of Camp',
              enrolled: 100,
              prior_year_count: null,
              prior_sessions: [],
              prior_max: null,
              split_with: null,
            },
          ],
        }),
        length({
          length: '2-week',
          sessions: [{ name: 'Session 2', count: 1000 }],
          prior_sessions: [{ name: 'Session 2', count: 950 }],
          enrolled: 1000,
          prior_year_count: 950,
          participants_vs_prior_year: 50,
        }),
      ],
      total: length({
        length: null,
        enrolled: 1100,
        prior_year_count: 950,
        participants_vs_prior_year: 50,
      }),
    },
  }

  it('says once that it counts in Enrolled and not in the change, and calls it nothing else', async () => {
    show(thirdSeason)
    await sessionTable()
    const notes = screen.getByTestId('forecast-session-notes')
    expect(notes).toHaveTextContent(
      'Not compared: Taste of Camp was cancelled in 2026, so its 100 count in Enrolled but not in the change.'
    )
    expect(document.body).not.toHaveTextContent(/no match|no 1-week program/)
  })

  it('names it in the length table, whose line shows a dash and whose total needs no explaining', async () => {
    show(thirdSeason)
    const week = within(await lengthTable())
      .getAllByRole('row')
      .find((r) => r.textContent.startsWith('1 week'))!
    expect(week).toHaveTextContent('2026 Taste of Camp cancelled')
    expect(cells(week).slice(2, 5)).toEqual(['100', '---', '---'])
    expect(screen.queryByTestId('forecast-length-notes')?.textContent ?? '').not.toMatch(/make/)
  })

  it('says the earlier seasons leave out what this one cancelled', async () => {
    show({
      ...thirdSeason,
      sessions: [ONE],
      not_compared: { camp: { this_year: [], prior: [apart(90)], two_year: [apart(80)] } },
      lengths: null,
    })
    await sessionTable()
    expect(screen.getByTestId('forecast-session-notes')).toHaveTextContent(
      'Not compared: Taste of Camp was cancelled in 2027, so 2026 (90) and 2025 (80) leave it out too.'
    )
    await csvNames()
    expect(vi.mocked(downloadCsv).mock.calls.at(-1)![0]).toMatch(
      /\n"Not compared: Taste of Camp was cancelled in 2027, so 2026 \(90\) and 2025 \(80\) leave it out too\."$/
    )
  })

  it('says it under the last table when this season cancelled a whole section, which then has none', async () => {
    const quest = { cm_id: 9100009, name: 'River Quest', session_type: 'quest', campers: 60 }
    show({
      ...thirdSeason,
      not_compared: {
        ...thirdSeason.not_compared,
        quest: { this_year: [], prior: [quest], two_year: [] },
      },
    })
    await sessionTable()
    expect(screen.getByTestId('forecast-total-notes')).toHaveTextContent(
      'Not compared: River Quest was cancelled in 2027, so 2026 (60) leaves it out too.'
    )
    expect(screen.getByTestId('forecast-total-notes')).not.toHaveTextContent('Taste of Camp')
  })

  it('names the season when all of it was cancelled, and no session', async () => {
    show({ ...thirdSeason, cancelled_seasons: [2026], lengths: null })
    await sessionTable()
    expect(
      screen.getByText('2026 is not compared: all its sessions were cancelled.')
    ).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('Taste of Camp was cancelled')
  })

  /** Session 2 is not offered this year, and last year cancelled all there is: 100, and 40 beside it. */
  const nothingLeft = (): Partial<ForecastResponse> => {
    const total = row({
      session_cm_id: 0,
      session_name: 'Total',
      session_type: 'total',
      enrolled: 100,
      prior_year_count: 40,
    })
    return {
      ...thirdSeason,
      sessions: [TASTE],
      grand_total: total,
      section_totals: { camp: total },
      outside_rows: {
        camp: [
          {
            kind: 'not_offered',
            prior_year_count: 40,
            prior_parts: [{ name: 'Session 2', prior: 40, folded: false }],
          },
        ],
      },
      lengths: {
        rows: [
          thirdSeason.lengths!.rows[0]!,
          length({
            length: '3-week',
            prior_sessions: [{ name: 'Session 2', count: 40 }],
            enrolled: 0,
            prior_year_count: 40,
          }),
        ],
        total: length({ length: null, enrolled: 100, prior_year_count: 40 }),
      },
    }
  }

  it('shows no loss where last year cancelled all there is, and says what has no match', async () => {
    show(nothingLeft())
    await sessionTable()
    expect(screen.getByTestId('forecast-length-notes')).toHaveTextContent(
      "At Camp: nothing to compare, less 3 weeks' 40 with no match."
    )
    for (const table of [await sessionTable(), await lengthTable()]) {
      const total = within(table).getAllByRole('row').at(-1)!
      expect(cells(total)).toContain('40')
      expect(cells(total)).toContain('---')
    }
    const grey = within(await sessionTable())
      .getAllByRole('row')
      .find((r) => r.textContent.startsWith('Not offered in 2027'))!
    expect(cells(grey).slice(2, 4)).toEqual(['40', '---'])
    const every = screen.getAllByRole('cell').map((cell) => cell.textContent)
    expect(every.filter((text) => /[-−]\d/.test(text))).toEqual([])
  })

  it.each([
    ['nothing else compares', null, "nothing to compare, less 1 week's 40 with no match."],
    ['another length compares', 10, "+50, less 1 week's 40 with no match, make +10."],
  ])('says what a length it cancelled took off the total: %s', async (_when, change, line) => {
    const [week, two] = thirdSeason.lengths!.rows
    const starter = { prior_sessions: [{ name: 'Starter Camp', count: 40 }], prior_year_count: 40 }
    show({
      ...thirdSeason,
      lengths: {
        rows: [{ ...week!, ...starter }, ...(change === null ? [] : [two!])],
        total: length({
          length: null,
          enrolled: change === null ? 100 : 1100,
          prior_year_count: change === null ? 40 : 990,
          participants_vs_prior_year: change,
        }),
      },
    })
    await lengthTable()
    expect(screen.getByTestId('forecast-length-notes')).toHaveTextContent(`At Camp: ${line}`)
  })

  it('writes no loss into the files either', async () => {
    show(nothingLeft())
    await csvNames()
    expect(vi.mocked(downloadCsv).mock.calls.at(-1)![0]).not.toMatch(/[-−]40/)
    fireEvent.click(screen.getAllByRole('button', { name: /CSV/ })[1]!)
    expect(vi.mocked(downloadCsv).mock.calls.at(-1)![0]).not.toMatch(/[-−]40/)
  })

  it('writes the same into the files', async () => {
    show(thirdSeason)
    const names = await csvNames()
    expect(names).toContain('Taste of Camp (cancelled in 2026)')
    expect(vi.mocked(downloadCsv).mock.calls.at(-1)![0]).toContain('Total (1,000 compared)')
    fireEvent.click(screen.getAllByRole('button', { name: /CSV/ })[1]!)
    const csv = vi.mocked(downloadCsv).mock.calls.at(-1)![0]
    expect(csv).toContain('Taste of Camp cancelled')
  })
})

describe('Forecast when a part could not be read', () => {
  const unread = (...parts: NonNullable<ForecastResponse['not_loaded']>) => ({ not_loaded: parts })
  const noPrior = {
    prior_year_count: null,
    participants_vs_prior_year: null,
    prior_cabins_not_offered: null,
  }

  it("says nothing of last year's program of a length when last year was not read", async () => {
    show({
      ...unread('prior'),
      sessions: [{ ...FOUR, ...noPrior }],
      outside_rows: {},
      lengths: {
        rows: [
          length({
            length: '2.5-week',
            sessions: [{ name: 'Session 4', count: 30 }],
            enrolled: 30,
          }),
        ],
        total: null,
      },
    })
    const table = await lengthTable()
    expect(table).not.toHaveTextContent(/no 2\.5-week program|no match/)
    const c = cells(within(table).getAllByRole('row')[1]!)
    expect(c[1]).toContain('2026 ---')
    expect(c.slice(2, 5)).toEqual(['30', '---', '---'])
  })

  it('leaves Max blank, never "Max not set", when this year\'s was not read', async () => {
    show(unread('maxes'))
    expect(await sessionTable()).not.toHaveTextContent('Max not set')
    expect(cells(within(await sessionTable()).getAllByRole('row')[1]!)).toContain('---')
  })

  it('leaves Max blank by length too', async () => {
    show({
      ...unread('maxes'),
      lengths: { rows: LENGTHS.rows.map((r) => ({ ...r, max: null })), total: null },
    })
    const two = cells(within(await lengthTable()).getAllByRole('row')[1]!)
    expect(two.slice(-2)).toEqual(['---', '90% of 100'])
  })

  it("still says which session has no Max when only last year's were not read", async () => {
    show({ ...unread('maxes'), sessions: [{ ...TWO, max: 120 }, FOUR] })
    const four = within(await sessionTable())
      .getAllByRole('row')
      .slice(1)
      .find((r) => cells(r)[0] === 'Session 4')!
    expect(cells(four)).toContain('Max not set')
  })

  it('says in its files why columns are blank', async () => {
    show(unread('maxes', 'prior'))
    await sessionTable()
    for (const button of screen.getAllByRole('button', { name: /CSV/ })) {
      fireEvent.click(button)
      expect(vi.mocked(downloadCsv).mock.calls.at(-1)![0]).toContain(
        '2026 could not be loaded, so nothing is compared with it. Max could not be loaded.'
      )
    }
  })

  it('calls no session unmatched when the list that matches them was not read', async () => {
    show({
      ...unread('pairing'),
      sessions: [
        { ...TWO, ...noPrior },
        { ...FOUR, ...noPrior },
      ],
      outside_rows: {},
    })
    await sessionTable()
    expect(screen.queryByText(/also counts sessions with no match/)).toBeNull()
  })
})
