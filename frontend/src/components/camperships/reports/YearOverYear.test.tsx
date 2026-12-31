/** Statistics › Year over year through its real hooks (spec §9.7; S4-2). Only `fetch` is faked. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { KIT_CARD_HEADING } from '../../../kit/tokens'
import { pickDay, typeDay } from '../../../test/dayBox'
import { reportHeadings } from '../../../test/reportHeadings'
import { COMMITTEE } from './committeeFixtures'
import { PRICES } from './pricesFixtures'
import { YearOverYear } from './YearOverYear'

const downloadCsv = vi.fn<(content: string, name: string) => void>()
vi.mock('../../../utils/csvExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/csvExport')>()),
  downloadCsv: (content: string, name: string) => downloadCsv(content, name),
}))
vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => p === 'financial_aid.view' }),
}))
let season = 2027
vi.mock('../../../hooks/useCurrentYear', () => ({
  useYear: () => season,
  useConfiguredYear: () => 2027,
}))

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
let fetchSpy: MockInstance<typeof fetch>
let committee = COMMITTEE
let committeeFor = null as ((url: string) => Response | Promise<Response>) | null
let pricesFor: () => Response
let notesFor: (surface: string) => unknown[]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const committeeCalls = () =>
  fetchSpy.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/committee'))

beforeEach(() => {
  downloadCsv.mockClear()
  season = 2027
  committee = COMMITTEE
  committeeFor = null
  pricesFor = () => json(PRICES)
  notesFor = () => []
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((url) =>
      Promise.resolve(
        String(url).includes('/definitions')
          ? json({ surface: 'any', notes: notesFor(String(url)) })
          : String(url).includes('/prices')
            ? pricesFor()
            : (committeeFor?.(String(url)) ?? json(committee))
      )
    )
})
afterEach(() => fetchSpy.mockRestore())

function Where() {
  const { search } = useLocation()
  return <div data-testid="where">{search}</div>
}

function renderView(path = '/aid/reports/year-over-year') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <YearOverYear view={VIEW} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const toolbar = () => screen.getByTestId('aid-toolbar')
const PHASES = 'Round 1 phases, year over year'
const CUTOFF = 'Applications and Round 1 ask at the cutoff'
const BUDGET = 'Budget against actuals by pool'
const APPEALS = 'Appeals and % of ask in Round 1'
const PRICES_TABLE = 'Prices beside aid, year over year'
const headingRow = (name: string) =>
  screen
    .getByRole('heading', { name: new RegExp(`^${name}`) })
    .closest('[data-testid=report-heading-row]') as HTMLElement

describe('YearOverYear (spec §9.7; approved final mock reports-yoy.html)', () => {
  it('draws the four tables from one read', async () => {
    renderView()
    const phases = await screen.findByRole('table', { name: PHASES })
    expect(within(phases).getByText('2027')).toBeInTheDocument()
    for (const name of [CUTOFF, BUDGET, APPEALS]) {
      expect(screen.getByRole('table', { name })).toBeInTheDocument()
    }
    // and the prices table, from a read of its own
    await screen.findByRole('table', { name: PRICES_TABLE })
    expect(screen.getAllByRole('table')).toHaveLength(5)
    expect(screen.queryByRole('table', { name: 'Applications and appeals' })).toBeNull()
    expect(screen.queryByRole('table', { name: '% of ask awarded in Round 1' })).toBeNull()
    expect(committeeCalls()).toHaveLength(1)
  })

  it("puts each table's description inline on its heading row, with Copy and Download CSV", async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    for (const [name, words] of [
      [PHASES, 'how much went out by the deadline, after it, and in appeals'],
      [CUTOFF, 'all pools · By pool splits them'],
      [BUDGET, 'all pools, and this season by pool'],
      [APPEALS, "all pools · By pool splits this season's Round 1"],
    ] as const) {
      const row = headingRow(name)
      expect(within(row).getByText(words)).toBeInTheDocument()
      expect(within(row).getByRole('button', { name: /copy/i })).toBeInTheDocument()
      expect(within(row).getByRole('button', { name: /download csv/i })).toBeInTheDocument()
    }
  })

  it('has ONE controls row, with no reporting-controls box and none of the old sentences', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    expect(screen.getAllByTestId('aid-toolbar')).toHaveLength(1)
    const text = document.body.textContent
    expect(text).not.toContain('Reporting controls')
    expect(text).not.toContain('off by default')
    expect(text).not.toContain("P = the dashboard's Posted; r = as reported, typed once")
    expect(text).not.toContain('Applications are counted at the Round 1 deadline unless')
    expect(text).not.toContain('Phases shown as')
  })

  it('draws no table footnote paragraphs: the add-up and cutoff lines are the only lines under a table', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    const text = document.body.textContent
    expect(text).not.toContain('The band under a % compares')
    expect(text).not.toContain("Finance's appeals: requests with any")
    expect(text).not.toContain("The camp's own money only")
    expect(
      screen.getByText(/^Total − Σ phases: 2026 \$10,000\. The typed total is more than/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /^2026: the typed pools add up to 14 apps and \$38,000 less than the headline/
      )
    ).toBeInTheDocument()
  })

  it('draws no add-up check when every season adds up', async () => {
    committee = {
      ...COMMITTEE,
      phases: COMMITTEE.phases.map((row) => ({ ...row, reconciliation: 0 })),
    }
    renderView()
    await screen.findByRole('table', { name: PHASES })
    expect(screen.queryByText(/Total − Σ phases/)).toBeNull()
  })

  it('marks the band on one line in the % cell, the band in its title, none under the figure', async () => {
    renderView()
    const phases = await screen.findByRole('table', { name: PHASES })
    const cell = within(phases).getByText('60.0%', { exact: false, selector: 'td' })
    expect(cell.textContent).toBe('60.0%↑')
    expect(cell).toHaveAttribute('title', expect.stringContaining('Target band 51–55%'))
    expect(within(phases).queryByText('51–55%: above')).toBeNull()
  })

  it('draws the season as a year and a line pill, the basis in its title', async () => {
    renderView()
    const phases = await screen.findByRole('table', { name: PHASES })
    const pill = within(phases).getByText('P · to date')
    expect(pill).toHaveAttribute('title', expect.stringContaining("P = the dashboard's Posted"))
    expect(pill.className).toContain('border')
  })

  it('leaves the seven added columns out of the screen, and keeps them in each CSV', async () => {
    renderView()
    const cutoff = await screen.findByRole('table', { name: CUTOFF })
    expect(within(cutoff).queryByText('As of')).toBeNull()
    expect(within(cutoff).queryByText('No received date')).toBeNull()
    expect(within(screen.getByRole('table', { name: BUDGET })).queryByText('Pool share')).toBeNull()
    expect(within(screen.getByRole('table', { name: APPEALS })).queryByText('R1 asked')).toBeNull()
    await userEvent.click(within(headingRow(CUTOFF)).getByRole('button', { name: /download csv/i }))
    const csv = downloadCsv.mock.calls[0]?.[0] ?? ''
    expect(csv).toContain('Season end · As of')
    expect(csv).toContain('Season end · Avg ask')
    expect(csv).toContain('Received since · Avg ask')
    expect(csv).toContain('vs last year · Asked')
  })
})

describe('YearOverYear: awarded by round (#3542)', () => {
  it('draws the rounds under Awarded with their shares, and no notes', async () => {
    renderView('/aid/reports/year-over-year?pools=pool')
    const budget = await screen.findByRole('table', { name: BUDGET })
    for (const header of ['Awarded', 'Round 1', 'Round 2', 'Round 3', 'All rounds']) {
      expect(within(budget).getByRole('columnheader', { name: header })).toBeInTheDocument()
    }
    expect(within(budget).getAllByText('100.0%').length).toBe(2)
    expect(within(budget).queryByRole('columnheader', { name: 'Note' })).toBeNull()
    // two header rows, then one line per budget row: nothing else is drawn
    expect(within(budget).getAllByRole('row')).toHaveLength(2 + COMMITTEE.budget.length)
  })
})

describe('YearOverYear: the one controls row', () => {
  it('draws the phases switch as a segmented well, % of budget chosen', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    const well = within(toolbar()).getByRole('group', { name: 'Phases as' })
    expect(within(well).getByRole('button', { name: '% of budget' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(well).getByRole('button', { name: 'Share of the phases' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(within(toolbar()).getByText('Phases as')).toBeInTheDocument()
  })

  it('switches the phases to their share in the URL, without reading again', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    await userEvent.click(screen.getByRole('button', { name: 'Share of the phases' }))
    expect(screen.getByTestId('where')).toHaveTextContent('?phases=share')
    expect(screen.getAllByText('66.7%').length).toBeGreaterThan(0)
    expect(committeeCalls()).toHaveLength(1)
  })

  it('splits the cutoff, budget and Round 1 tables by pool from the URL, without reading again', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    const well = within(toolbar()).getByRole('group', { name: 'Pools' })
    expect(within(well).getByRole('button', { name: 'All pools' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await userEvent.click(within(well).getByRole('button', { name: 'By pool' }))
    expect(screen.getByTestId('where')).toHaveTextContent('?pools=pool')
    expect(
      within(screen.getByRole('table', { name: CUTOFF })).getAllByText('Pool A').length
    ).toBeGreaterThan(0)
    expect(within(headingRow(CUTOFF)).getByText('each pool, then all pools')).toBeInTheDocument()
    expect(within(headingRow(BUDGET)).getByText('every season by pool')).toBeInTheDocument()
    expect(
      within(headingRow(APPEALS)).getByText('this season by pool; appeals count once per season')
    ).toBeInTheDocument()
    expect(committeeCalls()).toHaveLength(1)
  })

  it('opens with "Through the R1 deadline" checked and the date shown but off', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    const check = within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    expect(check).toBeChecked()
    expect(check.closest('label')).toHaveAttribute(
      'title',
      'Count applications received by the Round 1 deadline, Feb 1, 2027 (the default)'
    )
    const date = within(toolbar()).getByLabelText('Received through')
    expect(date).toBeDisabled()
    expect(date).toHaveValue('2027-02-01')
    expect(date).toHaveAttribute(
      'title',
      'Off while Through the R1 deadline is checked: uncheck it to type or pick any date'
    )
  })

  it("unchecking keeps the deadline as the date, then a date picked from the calendar moves this season's cutoff at once; checking again clears it", async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    await userEvent.click(
      within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    )
    expect(screen.getByTestId('where')).toHaveTextContent('?through=2027-02-01')
    const date = within(toolbar()).getByLabelText('Received through')
    expect(date).toBeEnabled()
    expect(date).toHaveAttribute('title', expect.stringContaining('Moves this season'))
    pickDay(date, '2027-02-15')
    await waitFor(() =>
      expect(committeeCalls().at(-1)).toBe(
        '/api/financial-aid/reports/2027/committee?received_through=2027-02-15'
      )
    )
    await userEvent.click(
      within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    )
    expect(screen.getByTestId('where')).toHaveTextContent('')
    expect(screen.getByTestId('where').textContent).toBe('')
  })

  // Chromium reports '' at the first '0' of 03/15/2027 and at every Backspace: that is typing, not "back to the deadline".
  // An emptied box does mean the deadline (release check 2026-12-23), once it is left.
  it('keeps the date box open while a day is typed, and an emptied box returns to the deadline', async () => {
    renderView('/aid/reports/year-over-year?through=2027-02-15')
    await screen.findByRole('table', { name: PHASES })
    const date = within(toolbar()).getByLabelText('Received through')
    typeDay(date, '')
    expect(date).toBeEnabled()
    expect(
      within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    ).not.toBeChecked()
    expect(screen.getByTestId('where')).toHaveTextContent('?through=2027-02-15')
    fireEvent.blur(date)
    expect(screen.getByTestId('where').textContent).toBe('')
    expect(
      within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    ).toBeChecked()
    await waitFor(() => expect(date).toHaveValue('2027-02-01'))
    expect(date).toBeDisabled()
    // Nothing is read for the days it passes through; Enter reads the one that was meant.
    await userEvent.click(
      within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    )
    const before = committeeCalls().length
    typeDay(date, '2027-03-01')
    typeDay(date, '2027-03-15')
    expect(committeeCalls()).toHaveLength(before)
    fireEvent.keyDown(date, { key: 'Enter' })
    expect(screen.getByTestId('where')).toHaveTextContent('?through=2027-03-15')
  })

  it('shows a refusal in the row as a warning, the full words in its title, and the tables keep the controls', async () => {
    committeeFor = (url) =>
      url.includes('received_through')
        ? json(
            {
              detail:
                'The reporting controls work from 2027: every 2026 request was recorded on one day.',
            },
            422
          )
        : json(COMMITTEE)
    renderView('/aid/reports/year-over-year?through=2026-12-01')
    const status = await screen.findByText(/^⚠ Can't count at Dec 1, 2026:/)
    expect(toolbar().contains(status)).toBe(true)
    expect(status.className).toContain('text-amber-700')
    expect(status).toHaveAttribute(
      'title',
      expect.stringContaining('every 2026 request was recorded on one day')
    )
    expect(
      within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    ).not.toBeChecked()
  })

  it('replaces only the cutoff table on a refusal: the other three read the default and stay (approved final mock)', async () => {
    committeeFor = (url) =>
      url.includes('received_through')
        ? json(
            {
              detail:
                'The reporting controls work from 2027: every 2026 request was recorded on one day.',
            },
            422
          )
        : json(COMMITTEE)
    renderView('/aid/reports/year-over-year?through=2026-12-01')
    await screen.findByRole('table', { name: PHASES })
    for (const name of [BUDGET, APPEALS]) {
      expect(screen.getByRole('table', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('table', { name: CUTOFF })).toBeNull()
    const row = headingRow(CUTOFF)
    expect(within(row).getByText('Received through Dec 1, 2026')).toBeInTheDocument()
    // the lead is the empty panel's title, and the heading row is bare: nothing to Copy or download
    const lead = screen.getByText('Nothing to count at Dec 1, 2026')
    expect(lead.parentElement).toHaveAttribute('data-kit-state', 'empty')
    expect(lead.nextElementSibling?.textContent).toBe(
      'The reporting controls work from 2027: every 2026 request was recorded on one day. Pick a later date, or check Through the R1 deadline.'
    )
    expect(within(row).queryByRole('button', { name: /copy/i })).toBeNull()
    expect(within(row).queryByRole('button', { name: /download csv/i })).toBeNull()
    // the second read carries no date; it is the only other read
    const calls = committeeCalls()
    expect(calls.some((u) => u.endsWith('/committee'))).toBe(true)
    expect(screen.getAllByTestId('aid-toolbar')).toHaveLength(1)
  })

  it('makes no second read while the date is accepted', async () => {
    renderView('/aid/reports/year-over-year?through=2027-02-15')
    await screen.findByRole('table', { name: PHASES })
    expect(committeeCalls()).toEqual([
      '/api/financial-aid/reports/2027/committee?received_through=2027-02-15',
    ])
  })

  it('shows the deadline in the box when the emptied date was the deadline itself', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    await userEvent.click(
      within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    )
    const date = within(toolbar()).getByLabelText('Received through')
    typeDay(date, '')
    fireEvent.blur(date)
    expect(screen.getByTestId('where').textContent).toBe('')
    expect(date).toHaveValue('2027-02-01')
  })

  // The press leaves the box, which already goes back to the deadline: the click must not then untick it.
  it('goes to the deadline when the emptied box is left by pressing its checkbox', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    const box = within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
    await userEvent.click(box)
    const date = within(toolbar()).getByLabelText('Received through')
    typeDay(date, '')
    fireEvent.mouseDown(box)
    fireEvent.blur(date)
    fireEvent.click(box)
    expect(box).toBeChecked()
    expect(screen.getByTestId('where').textContent).toBe('')
    // A later press unticks it as ever.
    await userEvent.click(box)
    expect(box).not.toBeChecked()
  })

  describe('while the figures for a new date load', () => {
    let answer: (response: Response) => void
    const typeADate = async () => {
      committeeFor = (url) =>
        url.includes('2027-03-15')
          ? new Promise<Response>((resolve) => {
              answer = resolve
            })
          : json(COMMITTEE)
      renderView('/aid/reports/year-over-year?through=2027-02-15')
      await screen.findByRole('table', { name: PHASES })
      const date = within(toolbar()).getByLabelText('Received through')
      typeDay(date, '2027-03-15')
      return date
    }

    it('keeps the old tables, dimmed, and a Download CSV clicked straight away gives the new figures', async () => {
      const date = await typeADate()
      const button = within(headingRow(CUTOFF)).getByRole('button', { name: /download csv/i })
      // The press leaves the box, which writes the day; the click lands on the same button.
      fireEvent.mouseDown(button)
      fireEvent.blur(date)
      await waitFor(() => expect(committeeCalls().at(-1)).toContain('received_through=2027-03-15'))
      expect(button).toBeInTheDocument()
      expect(button).toBeEnabled()
      expect(screen.getByRole('table', { name: CUTOFF }).closest('[data-stale]')).toHaveClass(
        'opacity-60'
      )
      fireEvent.click(button)
      // Never the last date's figures under the new date.
      expect(downloadCsv).not.toHaveBeenCalled()
      answer(json({ ...COMMITTEE, figures_on: '2027-04-12' }))
      await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
      const csv = downloadCsv.mock.calls[0]?.[0] ?? ''
      expect(csv).toContain('Apr 12, 2027')
      expect(csv).toContain('through=2027-03-15')
      expect(document.querySelector('[data-stale]')).toBeNull()
    })

    it('drops the click when the date is refused: there is nothing to download', async () => {
      const date = await typeADate()
      const button = within(headingRow(CUTOFF)).getByRole('button', { name: /download csv/i })
      fireEvent.blur(date)
      await waitFor(() => expect(committeeCalls().at(-1)).toContain('received_through=2027-03-15'))
      fireEvent.click(button)
      answer(json({ detail: 'That date is before the season.' }, 422))
      await screen.findByText('Nothing to count at Mar 15, 2027')
      expect(downloadCsv).not.toHaveBeenCalled()
    })

    // From the default view the read without a date is cached already, so the refusal never takes the tables down.
    it.each([PHASES, CUTOFF, BUDGET, APPEALS])(
      'drops the click on %s when the date is refused and the tables stay up',
      async (table) => {
        committeeFor = (url) =>
          url.includes('received_through')
            ? new Promise<Response>((resolve) => {
                answer = resolve
              })
            : json(COMMITTEE)
        renderView()
        await screen.findByRole('table', { name: PHASES })
        await userEvent.click(
          within(toolbar()).getByRole('checkbox', { name: 'Through the R1 deadline' })
        )
        await waitFor(() => expect(committeeCalls().at(-1)).toContain('received_through='))
        fireEvent.click(within(headingRow(table)).getByRole('button', { name: /download csv/i }))
        answer(json({ detail: 'That date is before the season.' }, 422))
        await screen.findByText('Nothing to count at Feb 1, 2027')
        expect(downloadCsv).not.toHaveBeenCalled()
      }
    )
  })

  it('says a future date counts to today', async () => {
    renderView('/aid/reports/year-over-year?through=2027-05-01')
    await screen.findByRole('table', { name: PHASES })
    expect(within(toolbar()).getByText('Counts to today, Apr 10')).toBeInTheDocument()
  })
})

describe('YearOverYear: words and type (R4)', () => {
  it('prints no RPT-, D-number or O-930 id and no "Not built yet" line', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    expect(document.body.textContent).not.toMatch(/\bRPT-\d|\bD\d{2,3}\b|O-930/)
    expect(screen.queryByText(/Not built yet/)).toBeNull()
  })

  it('sets every table heading in the sans card heading, not the display serif', async () => {
    renderView()
    await screen.findByRole('table', { name: PHASES })
    await screen.findByRole('table', { name: PRICES_TABLE })
    const headings = screen.getAllByRole('heading', { level: 2 })
    expect(headings).toHaveLength(5)
    for (const h of headings) {
      expect(h.className).toContain(KIT_CARD_HEADING)
      expect(h.className).not.toContain('font-display')
    }
  })
})

describe('YearOverYear: prices beside aid (kindred#3668; approved mock 2026-12-23)', () => {
  it('draws the prices table last, a row a season, with its own Copy and Download CSV', async () => {
    renderView()
    const table = await screen.findByRole('table', { name: PRICES_TABLE })
    await screen.findByRole('table', { name: APPEALS })
    expect(screen.getAllByRole('table').at(-1)).toBe(table)
    expect(within(table).getAllByRole('row')).toHaveLength(2 + 3) // two header rows, three seasons
    expect(within(table).getByText('$1,673,576')).toBeInTheDocument()
    expect(within(table).getByText('to date')).toBeInTheDocument()
    expect(
      within(headingRow(PRICES_TABLE)).getByText(
        'summer programs · what camp costs, and how much of the fees aid covers'
      )
    ).toBeInTheDocument()
    await userEvent.click(
      within(headingRow(PRICES_TABLE)).getByRole('button', { name: /download csv/i })
    )
    const [content, name] = downloadCsv.mock.calls[0] ?? []
    expect(name).toBe('camperships-reports-year-over-year-prices-2027.csv')
    expect(content).toContain('1673576.25')
    expect(content).toContain('Waitlist · No spot at all')
  })

  it('opens no list: a count is a number, never a link', async () => {
    renderView()
    const table = await screen.findByRole('table', { name: PRICES_TABLE })
    expect(within(table).queryAllByRole('link')).toHaveLength(0)
  })

  it('reads the prices once, and not again when Pools changes', async () => {
    renderView()
    await screen.findByRole('table', { name: PRICES_TABLE })
    await userEvent.click(within(toolbar()).getByRole('button', { name: 'By pool' }))
    const reads = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/prices'))
    expect(reads).toHaveLength(1)
  })

  it('leaves the other tables standing when the prices fail to load', async () => {
    pricesFor = () => json({ detail: 'no' }, 422)
    renderView()
    await screen.findByRole('table', { name: APPEALS })
    expect(await screen.findByText(/prices beside aid/i)).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: PRICES_TABLE })).toBeNull()
  })

  it('says under the table which season lacks a price', async () => {
    const [first, ...rest] = PRICES.rows
    pricesFor = () =>
      json({ ...PRICES, rows: [{ ...first, fees: null, unpriced: ['Session 2'] }, ...rest] })
    renderView()
    expect(await screen.findByText(/^Blank for want of a price: 2025/)).toBeInTheDocument()
  })

  const twoSurfaces = (url: string) =>
    url.includes('reports-prices')
      ? [
          {
            n: 1,
            key: 'prices_per_day',
            term: 'Average a day',
            text: 'Average a day: by the day.',
          },
          { n: 2, key: 'prices_fees', term: 'Fees', text: 'Fees: full prices.' },
        ]
      : [
          { n: 1, key: 'finance_budget', term: 'Budget', text: 'Budget: the total.' },
          { n: 2, key: 'committee_awarded', term: 'Awarded', text: 'Awarded: Posted.' },
        ]

  it("numbers its notes after the page's own, and folds them, so six at most show at once", async () => {
    notesFor = twoSurfaces
    renderView()
    const table = await screen.findByRole('table', { name: PRICES_TABLE })
    await waitFor(() =>
      expect(within(table).getByRole('columnheader', { name: /Average a day/ })).toHaveTextContent(
        'Average a day3'
      )
    )
    expect(within(table).getByRole('columnheader', { name: /^Fees\s?4?$/ })).toHaveTextContent(
      'Fees4'
    )
    expect(screen.queryByText(/by the day\./)).toBeNull()
    await userEvent.click(
      screen.getByRole('button', { name: 'Notes on prices beside aid (3 to 4)' })
    )
    expect(screen.getAllByRole('listitem').at(-1)).toHaveTextContent('4. Fees: full prices.')
  })

  it("says under the table that Aid holds the winter retreat's, which the counts beside it leave out", async () => {
    renderView()
    const table = await screen.findByRole('table', { name: PRICES_TABLE })
    const said = screen.getByText(
      "Aid includes the winter retreat's, as on Development. Fees, Enrolled and Waitlist leave the retreat out."
    )
    expect(table.compareDocumentPosition(said)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('always says what the seasons cannot show, folded notes or not', async () => {
    renderView()
    expect(
      await screen.findByText(
        "The seasons show what moved together. They can't show that a price changed who came."
      )
    ).toBeInTheDocument()
  })
})

describe('Copy and Download CSV of a closed season (CSD-2)', () => {
  let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>
  beforeEach(() => {
    writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  it('say closed, not live, over all five tables', async () => {
    season = 2025
    committee = { ...COMMITTEE, year: 2025 }
    pricesFor = () => json({ ...PRICES, year: 2025 })
    renderView()
    await screen.findByRole('table', { name: PHASES })
    await screen.findByRole('table', { name: PRICES_TABLE })
    const heads = await reportHeadings(writeText, downloadCsv)
    const names = [PHASES, CUTOFF, BUDGET, APPEALS, PRICES_TABLE]
    expect(heads.map((head) => head[0])).toEqual([...names, ...names])
    for (const head of heads) {
      expect(head[1]).toMatch(/^Season 2025 · closed, shown as history · As of [A-Z][^()]+$/)
    }
  })

  it.each([2026, 2027])('keep %i, still open, live', async (year) => {
    season = year
    committee = { ...COMMITTEE, year }
    pricesFor = () => json({ ...PRICES, year })
    renderView()
    await screen.findByRole('table', { name: PHASES })
    await screen.findByRole('table', { name: PRICES_TABLE })
    for (const head of await reportHeadings(writeText, downloadCsv)) {
      expect(head[1]).toMatch(new RegExp(`^Season ${String(year)} · As of .+ \\(live\\)$`))
    }
  })
})
