/**
 * Money › Funders end to end through its real hooks (who-pays spec PR 3, §5, §9; the approved mock
 * `money-funders-reorg.html`, Proposed): every CampMinder line grouped by who pays it, one "Who pays" decision per
 * line, and a fund editor whose group, label and pays-last are the season's. Only `fetch` is faked, routed by URL
 * and method. Finance (`rules`) decides any line and edits any fund; development (`grantors`) never a camp-side one.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import type {
  ApiAidFund,
  ApiAidFundingSources,
  ApiAidFunds,
  ApiAidSources,
} from '../../../types/api-types'
import { FundersTab } from './FundersTab'
import {
  FUND_A,
  FUND_C,
  FUNDS,
  FUNDS_2027,
  LINE_A1,
  LINE_A2,
  LINE_D,
  LINE_OWN_SUMMER,
  LINE_UNDECIDED_X,
  LINES,
} from './fundsFixtures'
import { RULES_2027 } from './ledgerFixtures'
import { FUNDING_SOURCES_2027 } from './registryFixtures'

vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
let granted: string[] = []
vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
/** The season picked on screen (the page builds the tab's view from it), and the dashboard's own current season. */
let shownSeason = 2027
let configuredSeason: number | undefined = 2027
vi.mock('../../../hooks/useCurrentYear', () => ({
  useYear: () => shownSeason,
  useConfiguredYear: () => configuredSeason,
}))
// The camp's name comes from branding, never from code: a fictional one here.
vi.mock('../../../config/branding', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../config/branding')>()),
  getCampNameShort: () => 'Camp Alder',
}))
vi.mock('../shell/AidDefinitionNotes', () => ({
  AidDefinitionNotes: ({ surface }: { surface: string }) => <p>{`Notes for ${surface}`}</p>,
}))

const FINANCE = [
  'financial_aid.view',
  'financial_aid.casework',
  'financial_aid.rules',
  'financial_aid.grantors',
]
const DEVELOPMENT = ['financial_aid.summary', 'financial_aid.grantors']
const REGISTRAR = ['financial_aid.view', 'financial_aid.casework']
const BASE = '/api/financial-aid'

let sourcesRead: ApiAidSources = { year: 2027, sources: [...LINES] }
let fundsRead: ApiAidFunds = FUNDS_2027
/** 2026's funds, when a test shows that season too; every other season reads `fundsRead`. */
let fundsOf2026: ApiAidFunds | undefined
/** Each write's answer in turn; an Error is a dropped connection (fetch rejects), a promise one still out. */
let answers: Array<Response | Promise<Response> | Error> = []
/** The registry's notes for Money › Funders; none unless a test sets them. */
let definitionNotes: ReadonlyArray<Record<string, unknown>> = []
/** A read made to fail (500) or never answer, by route. */
let failing: 'sources' | 'funding' | null = null
let hanging: 'sources' | 'funding' | null = null
let fundingRead: ApiAidFundingSources = FUNDING_SOURCES_2027
let fetchSpy: MockInstance<typeof fetch>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const writes = () =>
  fetchSpy.mock.calls
    .map(([url, init]) => ({
      url: String(url),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    }))
    .filter((call) => call.method !== 'GET')

beforeEach(() => {
  granted = FINANCE
  shownSeason = 2027
  configuredSeason = 2027
  fundsOf2026 = undefined
  sourcesRead = { year: 2027, sources: [...LINES] }
  fundsRead = FUNDS_2027
  answers = []
  definitionNotes = []
  failing = null
  hanging = null
  fundingRead = FUNDING_SOURCES_2027
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const path = String(url)
    const method = init?.method ?? 'GET'
    if (method !== 'GET') {
      const queued = answers.shift()
      if (queued instanceof Error) return Promise.reject(queued)
      return Promise.resolve(queued ?? json({}))
    }
    if (path.startsWith(`${BASE}/funds`)) {
      const of2026 = path.includes('year=2026') ? fundsOf2026 : undefined
      return Promise.resolve(json(of2026 ?? fundsRead))
    }
    if (path.includes('/funding-sources')) {
      if (hanging === 'funding') return new Promise<Response>(() => undefined)
      if (failing === 'funding') return Promise.resolve(json({ detail: 'down' }, 500))
      return Promise.resolve(json(fundingRead))
    }
    if (path.includes('/definitions')) {
      return Promise.resolve(json({ surface: 'money-sources', notes: definitionNotes }))
    }
    if (path.includes('/rules/')) return Promise.resolve(json(RULES_2027))
    if (hanging === 'sources') return new Promise<Response>(() => undefined)
    if (failing === 'sources') return Promise.resolve(json({ detail: 'down' }, 500))
    return Promise.resolve(json(sourcesRead))
  })
})
afterEach(() => fetchSpy.mockRestore())

function Where() {
  const { search } = useLocation()
  return <div data-testid="where">{search}</div>
}

function renderTab(path = '/aid/money/funders') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  })
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FundersTab view={{ year: shownSeason, asOf: { kind: 'live' } }} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender, ...rest } = render(page())
  /** The Season picker: the same page, now on `year`; a season seen before comes from the cache. */
  const pickSeason = (year: number) => {
    shownSeason = year
    rerender(page())
  }
  return { ...rest, pickSeason }
}

/** The router moves the URL in a transition, so after an answered write it can trail the status words: wait for it. */
const where = () => screen.getByTestId('where').textContent
const rowKeys = () =>
  Array.from(document.querySelectorAll('tbody tr[data-row-key]')).map((r) =>
    r.getAttribute('data-row-key')
  )
const rowByKey = (key: string) => {
  const found = document.querySelector(`tr[data-row-key="${key}"]`)
  if (!(found instanceof HTMLElement)) throw new Error(`no row ${key}`)
  return found
}
const loaded = () => screen.findByText('Community Fund A')
const openPicker = (scope: HTMLElement, label: string) =>
  userEvent.click(within(scope).getByRole('button', { name: new RegExp(`^${label}:`) }))
const pickOption = async (scope: HTMLElement, label: string, option: string | RegExp) => {
  await openPicker(scope, label)
  await userEvent.click(await screen.findByRole('option', { name: option }))
}
const lineEditor = () => screen.findByTestId('who-pays-editor')
const fundEditor = () => screen.findByTestId('fund-editor')
const openLine = async (description: string) => {
  await userEvent.click(await screen.findByText(description))
  return screen.findByTestId('line-panel')
}
const openFund = async (key: string) => {
  await loaded()
  await userEvent.click(within(rowByKey(`fund:${key}`)).getAllByRole('cell')[0] as HTMLElement)
  return screen.findByTestId('fund-panel')
}

describe('the footnotes (who-pays spec §6: the mock’s three)', () => {
  it('marks Who pays 1, Program group and Label 2 both, and Lines this season 3', async () => {
    const note = (key: string, n: number, text: string) => ({
      key,
      n,
      term: text.split(':')[0],
      text,
      also_bold: [],
    })
    definitionNotes = [
      note(
        'who_pays',
        1,
        "Who pays: Camp Alder's own aid programs, an outside funder, or Not aid."
      ),
      note('group_and_label', 2, 'Program group and Label: set once on the funder.'),
      note('lines_this_season', 3, 'Lines this season: live CampMinder lines and their net.'),
    ]
    renderTab()
    await loaded()
    const mark = async (header: RegExp, n: string) =>
      within(await screen.findByRole('columnheader', { name: header })).findByText(n)
    expect(await mark(/^Funder/, '1')).toHaveAttribute('title', expect.stringMatching(/^Who pays:/))
    expect(await mark(/^Program group/, '2')).toBeInTheDocument()
    expect(await mark(/^Label/, '2')).toBeInTheDocument()
    expect(await mark(/^Lines this season/, '3')).toBeInTheDocument()
  })
})

describe('the list, grouped by who pays (mock Proposed)', () => {
  it('runs Needs a decision, the camp’s own aid, outside funders A–Z, then Not aid', async () => {
    renderTab()
    await loaded()
    expect(rowKeys()).toEqual([
      'decide',
      'line:srcundecided001',
      'line:srcundecided002',
      'caption:own',
      'fund:own_aid',
      'line:srcownsummer001',
      'line:srcownquest0002',
      'fund:match_program',
      'line:srcmatch0000001',
      'caption:outside',
      'fund:community_fund_a',
      'line:srcfunda0000001',
      'line:srcfunda0000003',
      'line:srcfunda0000004',
      'more:community_fund_a',
      'fund:community_fund_b',
      'line:srcfundb0000001',
      'fund:community_fund_c',
      'caption:not-aid',
      'not-aid',
    ])
    expect(screen.getByText("Camp Alder's own aid")).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: /Funder · appears in CampMinder as/ })
    ).toBeInTheDocument()
    for (const header of ['Program group', 'Label', 'Lines this season', '$ this season']) {
      expect(
        screen.getByRole('columnheader', {
          name: new RegExp(header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
        })
      ).toBeInTheDocument()
    }
  })

  // Owner ruling 2026-12-08: a line under a funder reads "appears as {description}"; the undecided and Not aid
  // lines are not under a funder and keep the bare description.
  it('prefixes the lines under a funder with "appears as", and no other line', async () => {
    renderTab()
    await loaded()
    const row = (key: string) => document.querySelector(`tr[data-row-key="${key}"]`) as HTMLElement
    expect(within(row('line:srcfundb0000001')).getByText('appears as')).toBeInTheDocument()
    expect(within(row('line:srcundecided001')).queryByText('appears as')).toBeNull()
    expect(
      rowKeys().filter((k) => k?.startsWith('line:') && row(k).textContent.includes('appears as'))
    ).not.toContain('line:srcundecided001')
  })

  it('reads a fund’s group, label and pays-last off its terms for the season', async () => {
    renderTab()
    await loaded()
    const own = rowByKey('fund:own_aid')
    expect(within(own).getByText("each request's program")).toBeInTheDocument()
    expect(within(own).getByText('Need-based')).toBeInTheDocument()
    const a = rowByKey('fund:community_fund_a')
    expect(within(a).getByText('Pool A')).toBeInTheDocument()
    expect(within(a).getByText('Pays last')).toBeInTheDocument()
    expect(within(a).getByText(/5 line names · pays last/)).toBeInTheDocument()
    const b = rowByKey('fund:community_fund_b')
    expect(within(b).getByText('Needs a group')).toBeInTheDocument()
    expect(within(b).getByText('Incentive')).toBeInTheDocument()
  })

  it('opens the rest of a fund’s lines from its "+ more" row, and the Not aid lines from their head', async () => {
    renderTab()
    await loaded()
    await userEvent.click(screen.getByText(/\+ 2 more line names/))
    expect(rowKeys()).toContain('line:srcfunda0000002')
    expect(rowKeys()).not.toContain('more:community_fund_a')
    expect(rowKeys()).not.toContain('line:srcmarker000001')
    await userEvent.click(within(rowByKey('not-aid')).getByText('Not aid'))
    expect(rowKeys()).toContain('line:srcmarker000001')
  })

  it('shows the archived funds last with Show archived, in the URL as ?archived=1', async () => {
    renderTab()
    await loaded()
    expect(rowKeys()).not.toContain('fund:community_fund_d')
    await userEvent.click(screen.getByRole('checkbox', { name: /Show archived \(2\)/ }))
    expect(where()).toContain('archived=1')
    expect(rowKeys().slice(-4)).toEqual([
      'caption:archived',
      'fund:community_fund_d',
      'line:srcfundd0000001',
      'fund:community_fund_e',
    ])
  })

  it('keeps only what needs a decision under ?show=decide', async () => {
    renderTab('/aid/money/funders?show=decide')
    await screen.findByText('Community Fund B')
    expect(rowKeys()).toEqual([
      'decide',
      'line:srcundecided001',
      'line:srcundecided002',
      'fund:community_fund_b',
      'line:srcfundb0000001',
    ])
    await userEvent.click(screen.getByRole('button', { name: /^All/ }))
    expect(where()).not.toContain('show=')
  })

  it('shows a camp-side fund with no program group as a muted "no group yet"', async () => {
    fundsRead = {
      year: 2027,
      funds: FUNDS.map((f) => (f.key === 'match_program' ? noGroup(f) : f)),
    }
    renderTab()
    await loaded()
    const words = within(rowByKey('fund:match_program')).getByText('no group yet')
    expect(words).toHaveClass('text-muted-foreground')
    expect(within(rowByKey('fund:community_fund_a')).queryByText('no group yet')).toBeNull()
  })

  it('shows a fund whose families span several pools as "several groups"', async () => {
    fundsRead = {
      year: 2027,
      funds: FUNDS.map((f) => (f.key === FUND_C.key ? severalGroups(f) : f)),
    }
    renderTab()
    await loaded()
    expect(
      within(rowByKey('fund:community_fund_c')).getByText('several groups')
    ).toBeInTheDocument()
  })
})

const noGroup = (f: ApiAidFund): ApiAidFund => ({
  ...f,
  terms: f.terms ? { ...f.terms, reporting_group: null, reporting_group_label: '' } : null,
})
const severalGroups = (f: ApiAidFund): ApiAidFund => ({
  ...f,
  terms: f.terms
    ? {
        ...f.terms,
        reporting_group: null,
        reporting_group_label: 'several groups',
        program_families: ['family_camp', 'summer'],
      }
    : null,
})

describe('the look (visual audit against the mock)', () => {
  it('says nothing matches when a search finds nothing, with no empty heads or captions', async () => {
    renderTab()
    await loaded()
    await userEvent.type(screen.getByPlaceholderText('Funder or line name'), 'zzzqqq')
    expect(await screen.findByText('No funder or line name matches.')).toBeInTheDocument()
    expect(rowKeys()).toEqual([])
  })

  it('right-aligns the two figure headers, as their figures are', async () => {
    renderTab()
    await loaded()
    for (const header of [/^Lines this season/, /^\$ this season/]) {
      expect(screen.getByRole('columnheader', { name: header }).className).toContain('text-right')
    }
  })

  it('draws a caption in 800 weight with 12px above it', async () => {
    renderTab()
    await loaded()
    const words = within(rowByKey('caption:own')).getByText("Camp Alder's own aid")
    expect(words.parentElement).toHaveClass('font-extrabold', 'pt-3', 'uppercase')
  })

  it('indents a fund head, a line and "+ more" as the mock does', async () => {
    renderTab()
    await loaded()
    const firstCell = (key: string) => rowByKey(key).querySelector('td')?.firstElementChild
    expect(firstCell('fund:community_fund_a')?.className).toContain('gap-0')
    expect(firstCell(`line:${LINE_A1.id}`)?.className).toMatch(/\bpl-4\b/)
    expect(firstCell(`line:${LINE_A1.id}`)?.className).toContain('gap-0')
    expect(firstCell('more:community_fund_a')?.className).toMatch(/\bpl-4\b/)
  })

  it('puts the Not aid head’s name at the mock’s offset: no gap on the button, the meta carries ml-1.5', async () => {
    renderTab()
    await loaded()
    const head = rowByKey('not-aid').querySelector('td')?.firstElementChild
    expect(head?.className).toContain('gap-0')
    expect(head?.className).not.toContain('gap-1.5')
    expect(within(rowByKey('not-aid')).getByText(/^· /)).toHaveClass('ml-1.5')
  })

  it('heads every panel of an opened line in the editors’ head style, indented under the line', async () => {
    renderTab()
    await loaded()
    const panel = await openLine('New line X')
    const head = within(panel).getByText('This line in CampMinder')
    expect(head).toHaveClass('uppercase', 'text-[11px]')
    expect(within(panel).getByText('What you can change')).toHaveClass('uppercase')
    expect(panel.className).toContain('pl-[22px]')
    expect(within(panel).getByText('New line X', { selector: 'p' })).toHaveClass('text-[13.5px]')
    expect(within(panel).getByText(/this season ·/)).toHaveClass('text-[12.5px]')
  })

  it('heads an opened fund’s panels the same way', async () => {
    renderTab()
    const panel = await openFund('community_fund_a')
    expect(within(panel).getByText('Outside funder')).toHaveClass('uppercase', 'text-[11px]')
    expect(within(panel).getByText('What you can change')).toHaveClass('uppercase')
    expect(panel.className).toContain('pl-[22px]')
    expect(within(panel).getByText(/^Pays last: Camp Alder awards first/)).toHaveClass(
      'text-[13.5px]'
    )
    expect(within(panel).getByText(/line names in CampMinder/)).toHaveClass('text-[12.5px]')
  })
})

describe('Keyboard and archive on the Funders tab', () => {
  it('↓ on a fresh tab opens the first line or fund, ↑ the last', async () => {
    renderTab()
    await loaded()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(where()).toMatch(/row=|funder=/))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(where()).not.toMatch(/row=|funder=/))
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(where()).toMatch(/row=|funder=/))
  })

  // Bug 175: the server counts the lines of the dashboard's current season only, whichever season is on screen.
  it('leaves Archive… to the server when the season shown is not the current one', async () => {
    configuredSeason = 2028
    renderTab('/aid/money/funders?funder=community_fund_a')
    const panel = await screen.findByTestId('fund-panel')
    // The opened funder still says how many of its line names have lines in the season shown.
    expect(
      within(panel).getByText('5 line names in CampMinder · 4 with lines this season')
    ).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    expect(within(await fundEditor()).getByRole('button', { name: 'Archive…' })).toBeEnabled()
  })

  it('holds Archive… while the season shown is the current one and lines have money', async () => {
    renderTab('/aid/money/funders?funder=community_fund_a')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const archive = within(await fundEditor()).getByRole('button', { name: 'Archive…' })
    expect(archive).toBeDisabled()
    expect(archive).toHaveAttribute(
      'title',
      '4 line names still have lines this season: archive it after the season'
    )
  })

  // Bug 200: a click on a heading opened the line or funder above it (below it, for the first heading).
  it.each([
    ['the first heading', 'decide'],
    ['a heading in the middle', 'caption:outside'],
    ['the empty part of a "+ more" row', 'more:community_fund_a'],
    ['the last heading', 'not-aid'],
  ])('opens nothing on a click on %s', async (_what, key) => {
    renderTab()
    await loaded()
    const cells = within(rowByKey(key)).getAllByRole('cell')
    await userEvent.click(cells[cells.length - 1] as HTMLElement)
    expect(where()).toBe('')
    expect(screen.queryByTestId('line-panel')).toBeNull()
    expect(screen.queryByTestId('fund-panel')).toBeNull()
  })

  it('leaves the open funder open on a click on a heading', async () => {
    renderTab('/aid/money/funders?funder=community_fund_c')
    await screen.findByTestId('fund-panel')
    await userEvent.click(screen.getByText("Camp Alder's own aid"))
    expect(where()).toBe('?funder=community_fund_c')
    expect(screen.getByTestId('fund-panel')).toBeInTheDocument()
  })

  it('still walks past the headings with ↓ and ↑', async () => {
    renderTab('/aid/money/funders?funder=community_fund_c')
    await screen.findByTestId('fund-panel')
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(where()).toBe('?row=srcfundb0000001'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(where()).toBe(''))
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(where()).toBe('?row=srcundecided001'))
  })

  it('cuts every truncated table text with a title', async () => {
    renderTab()
    await loaded()
    const cut = Array.from(
      document.querySelectorAll('tbody [class*="truncate"]:not([class*="rounded-full"])')
    )
    expect(cut.length).toBeGreaterThan(0)
    expect(
      cut.filter((el) => !el.hasAttribute('title')).map((el) => el.outerHTML.slice(0, 200))
    ).toEqual([])
  })
})

// Bug 183: the editor kept what it was opened with, so Save wrote one season's settings into the other.
describe('a season picked while something is open', () => {
  const both = () => {
    fundsOf2026 = {
      year: 2026,
      funds: FUNDS.map((f) =>
        f.key === FUND_C.key && f.terms
          ? { ...f, terms: { ...f.terms, year: 2026, incentive: true, pays_last: true } }
          : f
      ),
    }
  }
  /** 2027 then 2026, each read once: going back to either comes from the cache, with no loading state between. */
  const seenBoth = async (path: string) => {
    both()
    const page = renderTab(path)
    await loaded()
    page.pickSeason(2026)
    await loaded()
    return page
  }

  it('closes an open funder’s editor, and its next one holds the season on screen', async () => {
    const { pickSeason } = await seenBoth('/aid/money/funders?funder=community_fund_c')
    const edit = async () => {
      const panel = await screen.findByTestId('fund-panel')
      await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
      return fundEditor()
    }
    expect(within(await edit()).getByRole('checkbox', { name: /Pays last/ })).toBeChecked()
    pickSeason(2027)
    // Nothing typed for 2026 is left to save into 2027; the funder itself stays open.
    expect(screen.queryByTestId('fund-editor')).toBeNull()
    expect(screen.getByTestId('fund-panel')).toBeInTheDocument()
    const now = await edit()
    expect(within(now).getByText('Settings for 2027')).toBeInTheDocument()
    expect(within(now).getByRole('checkbox', { name: /Pays last/ })).not.toBeChecked()
    expect(within(now).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(writes()).toEqual([])
  })

  it('empties a new funder’s form, so its group is picked from the season on screen', async () => {
    const { pickSeason } = await seenBoth('/aid/money/funders')
    await userEvent.click(screen.getByRole('button', { name: 'New Funder…' }))
    const editor = await fundEditor()
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Name' }), 'Community Fund J')
    await pickOption(editor, 'Program group', 'Pool B')
    pickSeason(2027)
    const now = await fundEditor()
    expect(within(now).getByText('Settings for 2027')).toBeInTheDocument()
    expect(within(now).getByRole('textbox', { name: 'Name' })).toHaveValue('')
    expect(within(now).getByRole('button', { name: 'Program group: — pick —' })).toBeInTheDocument()
  })

  it('keeps the new form open when a save begun on the other season comes back', async () => {
    const { pickSeason } = await seenBoth('/aid/money/funders')
    let answer: (response: Response) => void = () => undefined
    answers = [new Promise<Response>((resolve) => (answer = resolve))]
    await userEvent.click(screen.getByRole('button', { name: 'New Funder…' }))
    const first = await fundEditor()
    await userEvent.type(within(first).getByRole('textbox', { name: 'Name' }), 'Community Fund J')
    await pickOption(first, 'Program group', 'Pool B')
    await userEvent.click(within(first).getByRole('button', { name: 'Save Funder' }))
    pickSeason(2027)
    const name = within(await fundEditor()).getByRole('textbox', { name: 'Name' })
    await userEvent.type(name, 'Community Fund K')
    answer(json({ key: 'community_fund_j', name: 'Community Fund J' }))
    // The first save opened its funder; what is typed for the second stays.
    await waitFor(() => expect(where()).toBe('?funder=community_fund_j'))
    expect(name).toBeInTheDocument()
    expect(name).toHaveValue('Community Fund K')
  })

  it('closes a line’s Who pays editor', async () => {
    const { pickSeason } = await seenBoth(`/aid/money/funders?row=${LINE_UNDECIDED_X.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Say who pays…' }))
    await lineEditor()
    pickSeason(2027)
    expect(screen.queryByTestId('who-pays-editor')).toBeNull()
    expect(screen.getByTestId('line-panel')).toBeInTheDocument()
  })
})

describe('Who pays for one line', () => {
  it('keeps a line’s fund expanded once it was opened: ↓ then ↑ comes back to the same line', async () => {
    renderTab(`/aid/money/funders?row=${LINE_A2.id}`)
    await screen.findByTestId('line-panel')
    expect(where()).toContain(`row=${LINE_A2.id}`)
    await userEvent.keyboard('{ArrowDown}')
    expect(where()).not.toContain(`row=${LINE_A2.id}`)
    await userEvent.keyboard('{ArrowUp}')
    expect(where()).toContain(`row=${LINE_A2.id}`)
  })

  it('opens a line from ?row= and keeps it in the URL', async () => {
    renderTab(`/aid/money/funders?row=${LINE_A1.id}`)
    const panel = await screen.findByTestId('line-panel')
    expect(within(panel).getByText('This line in CampMinder')).toBeInTheDocument()
    expect(within(panel).getByText(/10 lines this season/)).toBeInTheDocument()
    // Owner 2026-12-08: the opened line sits right under its funder's row, so it doesn't repeat who pays.
    expect(within(panel).queryByText(/Who pays:/)).toBeNull()
    expect(within(panel).queryByText('Community Fund A')).toBeNull()
  })

  it('decides a line: PUT …/payer with the fund, the status names it, and the fund opens', async () => {
    answers = [json({ ...LINE_UNDECIDED_X, payer: FUND_A.key, side: 'outside' })]
    renderTab()
    const panel = await openLine('New line X')
    expect(where()).toContain(`row=${LINE_UNDECIDED_X.id}`)
    await userEvent.click(within(panel).getByRole('button', { name: 'Say who pays…' }))
    const editor = await lineEditor()
    expect(within(editor).getByText('Who pays for “New line X”?')).toBeInTheDocument()
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeDisabled()
    await pickOption(editor, 'Who pays', /Community Fund A · pays last/)
    expect(within(editor).getByTestId('who-pays-consequence').textContent).toMatch(
      /^It joins Community Fund A, which pays last/
    )
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Note' }), 'confirmed')
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          url: `${BASE}/sources/${LINE_UNDECIDED_X.id}/payer`,
          method: 'PUT',
          body: { payer: FUND_A.key, note: 'confirmed' },
        },
      ])
    )
    expect(await screen.findByText('✓ New line X: Community Fund A.')).toBeInTheDocument()
    await waitFor(() => expect(where()).toContain(`funder=${FUND_A.key}`))
    expect(where()).not.toContain('row=')
  })

  it('keeps Save off until the pick differs from who pays now', async () => {
    renderTab(`/aid/money/funders?row=${LINE_A1.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Change who pays…' }))
    const editor = await lineEditor()
    const save = within(editor).getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    expect(within(editor).getByText('Nothing to save yet.')).toBeInTheDocument()
    await pickOption(editor, 'Who pays', /Community Fund C/)
    expect(save).toBeEnabled()
  })

  it('offers the camp’s own funds, the outside ones and Not aid to finance', async () => {
    renderTab(`/aid/money/funders?row=${LINE_UNDECIDED_X.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Say who pays…' }))
    await openPicker(await lineEditor(), 'Who pays')
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual([
      'Camp aid',
      'Match Program · incentive',
      'Community Fund A · pays last',
      'Community Fund B',
      'Community Fund C',
      'Not aid (never counted)',
    ])
  })

  it('shows a refusal the picker did not predict under the picker, in the server’s words', async () => {
    answers = [json({ detail: "A fund on the camp's side is finance's to change" }, 403)]
    granted = DEVELOPMENT
    renderTab(`/aid/money/funders?row=${LINE_UNDECIDED_X.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Say who pays…' }))
    const editor = await lineEditor()
    await pickOption(editor, 'Who pays', /Community Fund C/)
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    const refusal = await within(editor).findByTestId('who-pays-refusal')
    expect(refusal).toHaveTextContent("A fund on the camp's side is finance's to change")
  })

  // Owner 2026-12-08: the opened line no longer repeats who pays (its archived funder's row says so); the editor
  // still names the archived payer.
  it('names a current payer that is archived, marked so, and lets finance pick a live one', async () => {
    renderTab(`/aid/money/funders?row=${LINE_D.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Change who pays…' }))
    const editor = await lineEditor()
    expect(
      within(editor).getByRole('button', { name: /^Who pays: Community Fund D · archived/ })
    ).toBeInTheDocument()
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeDisabled()
    await pickOption(editor, 'Who pays', /Community Fund C/)
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeEnabled()
  })
})

describe('development (§9)', () => {
  beforeEach(() => {
    granted = DEVELOPMENT
  })

  it('never offers the camp’s own funds', async () => {
    renderTab(`/aid/money/funders?row=${LINE_UNDECIDED_X.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Say who pays…' }))
    await openPicker(await lineEditor(), 'Who pays')
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).not.toContain('Camp aid')
    expect(options).not.toContain('Match Program · incentive')
    expect(options).toContain('Not aid (never counted)')
  })

  it('reads a line the camp pays as read only', async () => {
    renderTab(`/aid/money/funders?row=${LINE_OWN_SUMMER.id}`)
    const panel = await screen.findByTestId('line-panel')
    expect(within(panel).queryByRole('button', { name: /who pays/ })).toBeNull()
    expect(within(panel).getByText(/Read only for you/)).toBeInTheDocument()
  })

  it('reads a camp-side fund’s settings as read only, and edits an outside one', async () => {
    renderTab('/aid/money/funders?funder=match_program')
    const own = await screen.findByTestId('fund-panel')
    expect(within(own).queryByRole('button', { name: 'Edit…' })).toBeNull()
    expect(within(own).getByText(/Read only for you/)).toBeInTheDocument()
    const outside = await openFund('community_fund_c')
    expect(within(outside).getByRole('button', { name: 'Edit…' })).toBeInTheDocument()
  })
})

describe('the fund editor', () => {
  it('opens a fund from ?funder= and says its settings are the season’s', async () => {
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    expect(within(panel).getByText('Outside funder')).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const editor = await fundEditor()
    expect(within(editor).getByText('Editing · Community Fund C')).toBeInTheDocument()
    expect(within(editor).getByText('Settings for 2027')).toBeInTheDocument()
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('shows what a picked group covers, and saves only what changed for the season', async () => {
    answers = [json(FUND_C.terms)]
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const editor = await fundEditor()
    expect(within(editor).getByText(/Covers: Family camp|Covers: Family Camp/)).toBeInTheDocument()
    await pickOption(editor, 'Program group', 'Pool A')
    expect(within(editor).getByText(/^Covers: .*Quest/)).toBeInTheDocument()
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          url: `${BASE}/funds/community_fund_c/terms/2027`,
          method: 'PUT',
          body: { reporting_group: 'pool_a' },
        },
      ])
    )
    expect(
      await screen.findByText('✓ Community Fund C: saved. Its 0 line names follow it.')
    ).toBeInTheDocument()
  })

  it('leaves a several-groups fund’s groups alone when only its label changes', async () => {
    fundsRead = {
      year: 2027,
      funds: FUNDS.map((f) => (f.key === FUND_C.key ? severalGroups(f) : f)),
    }
    answers = [json(FUND_C.terms)]
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const editor = await fundEditor()
    expect(
      within(editor).getByRole('button', { name: /^Program group: several groups/ })
    ).toBeInTheDocument()
    await userEvent.click(
      within(within(editor).getByRole('group', { name: 'Label' })).getByRole('button', {
        name: 'Incentive',
      })
    )
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          url: `${BASE}/funds/community_fund_c/terms/2027`,
          method: 'PUT',
          body: { incentive: true },
        },
      ])
    )
  })

  it('saves a new name for every season with the fund’s own save', async () => {
    answers = [json({ ...FUND_C, name: 'Community Fund Z' })]
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const editor = await fundEditor()
    const name = within(editor).getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Community Fund Z')
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          url: `${BASE}/funds/community_fund_c`,
          method: 'PUT',
          body: { name: 'Community Fund Z', notes: '' },
        },
      ])
    )
  })

  it('archives a fund, and shows the server’s refusal with its count', async () => {
    answers = [
      json(
        {
          detail: {
            message:
              "Community Fund C can't be archived yet: 2 lines in 2027 are paid by it. Give them another funder first, or archive it once 2027 is over.",
            lines: 2,
          },
        },
        409
      ),
    ]
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    await userEvent.click(within(await fundEditor()).getByRole('button', { name: 'Archive…' }))
    const confirm = await screen.findByTestId('fund-state')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Archive' }))
    expect(await within(confirm).findByText(/2 lines in 2027 are paid by it/)).toBeInTheDocument()
    expect(writes()[0]?.url).toBe(`${BASE}/funds/community_fund_c/archive`)
  })

  it('restores an archived fund', async () => {
    answers = [json({ ...FUNDS.find((f) => f.key === 'community_fund_d'), retired_at: '' })]
    renderTab('/aid/money/funders?funder=community_fund_d')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Restore…' }))
    const confirm = await screen.findByTestId('fund-state')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Restore' }))
    expect(await screen.findByText('✓ Community Fund D: restored.')).toBeInTheDocument()
    expect(writes()[0]?.url).toBe(`${BASE}/funds/community_fund_d/restore`)
  })

  it('creates a funder from New Funder…, outside by default', async () => {
    answers = [json({ ...FUND_C, key: 'community_fund_f', name: 'Community Fund F' })]
    renderTab()
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'New Funder…' }))
    const editor = await fundEditor()
    expect(within(editor).getByText('New funder')).toBeInTheDocument()
    const save = within(editor).getByRole('button', { name: 'Save Funder' })
    expect(save).toBeDisabled()
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Name' }), 'Community Fund F')
    expect(within(editor).getByText('Pick a program group.')).toBeInTheDocument()
    await pickOption(editor, 'Program group', 'Pool B')
    await userEvent.click(save)
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          url: `${BASE}/funds`,
          method: 'POST',
          body: {
            name: 'Community Fund F',
            side: 'outside',
            notes: '',
            year: 2027,
            terms: { reporting_group: 'pool_b', incentive: false, pays_last: false },
          },
        },
      ])
    )
    expect(await screen.findByText('✓ Community Fund F: new funder saved.')).toBeInTheDocument()
    await waitFor(() => expect(where()).toContain('funder=community_fund_f'))
  })

  it('creates an incentive funder from the Need-based | Incentive control, sending incentive true', async () => {
    answers = [json({ ...FUND_C, key: 'community_fund_g', name: 'Community Fund G' })]
    renderTab()
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'New Funder…' }))
    const editor = await fundEditor()
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Name' }), 'Community Fund G')
    await pickOption(editor, 'Program group', 'Pool B')
    await userEvent.click(
      within(within(editor).getByRole('group', { name: 'Label' })).getByRole('button', {
        name: 'Incentive',
      })
    )
    await userEvent.click(within(editor).getByRole('button', { name: 'Save Funder' }))
    await waitFor(() =>
      expect(writes()[0]?.body).toMatchObject({
        side: 'outside',
        terms: { reporting_group: 'pool_b', incentive: true, pays_last: false },
      })
    )
  })

  it('sends pays_last false when the camp side is picked, even after Pays last was ticked', async () => {
    answers = [json({ ...FUND_C, key: 'community_fund_h', name: 'Community Fund H' })]
    renderTab()
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'New Funder…' }))
    const editor = await fundEditor()
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Name' }), 'Community Fund H')
    await pickOption(editor, 'Program group', 'Pool B')
    await userEvent.click(within(editor).getByRole('checkbox', { name: /Pays last/ }))
    await pickOption(editor, 'Who pays it', /own aid/)
    expect(within(editor).queryByRole('checkbox', { name: /Pays last/ })).toBeNull()
    await userEvent.click(within(editor).getByRole('button', { name: 'Save Funder' }))
    await waitFor(() =>
      expect(writes()[0]?.body).toMatchObject({
        side: 'camp',
        terms: { incentive: false, pays_last: false },
      })
    )
  })

  it('offers no side on an existing fund’s edit', async () => {
    answers = [json(FUND_C.terms)]
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const editor = await fundEditor()
    expect(within(editor).queryByText('Who pays it')).toBeNull()
  })

  it('offers no New Funder… and no decisions to a person who may only look', async () => {
    granted = REGISTRAR
    renderTab(`/aid/money/funders?row=${LINE_UNDECIDED_X.id}`)
    const panel = await screen.findByTestId('line-panel')
    expect(screen.queryByRole('button', { name: 'New Funder…' })).toBeNull()
    expect(within(panel).queryByRole('button', { name: /who pays/ })).toBeNull()
  })
})

describe('fix round 1 (review of the Funders tab)', () => {
  it('says the list is loading, then that it could not load', async () => {
    hanging = 'sources'
    const { unmount } = renderTab()
    expect(await screen.findByText(/Loading funders data/)).toBeInTheDocument()
    unmount()
    hanging = null
    failing = 'sources'
    renderTab()
    expect(await screen.findByText(/Failed to load funders data/)).toBeInTheDocument()
  })

  it('reads "Nothing needs a decision." when nothing does', async () => {
    sourcesRead = { year: 2027, sources: [LINE_A1] }
    fundsRead = { year: 2027, funds: [FUND_A] }
    renderTab('/aid/money/funders?show=decide')
    expect(await screen.findByText('Nothing needs a decision.')).toBeInTheDocument()
  })

  it('opens a fund from the old ?grantor= link too', async () => {
    renderTab('/aid/money/funders?grantor=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    expect(within(panel).getByText('Outside funder')).toBeInTheDocument()
    expect(rowKeys()).toContain('fund:community_fund_c')
  })

  it('sends no note when a who-pays save has none', async () => {
    answers = [json({ ...LINE_UNDECIDED_X, payer: FUND_A.key, side: 'outside' })]
    renderTab(`/aid/money/funders?row=${LINE_UNDECIDED_X.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Say who pays…' }))
    const editor = await lineEditor()
    await pickOption(editor, 'Who pays', /Community Fund A · pays last/)
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          url: `${BASE}/sources/${LINE_UNDECIDED_X.id}/payer`,
          method: 'PUT',
          body: { payer: FUND_A.key },
        },
      ])
    )
  })

  it('opens the Not aid list and clears the row after a Not aid decision', async () => {
    answers = [json({ ...LINE_UNDECIDED_X, payer: 'not_aid', side: 'not_aid' })]
    renderTab(`/aid/money/funders?row=${LINE_UNDECIDED_X.id}`)
    const panel = await screen.findByTestId('line-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Say who pays…' }))
    const editor = await lineEditor()
    await pickOption(editor, 'Who pays', /Not aid/)
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(where()).not.toContain('row='))
    expect(rowKeys()).toContain('line:srcmarker000001')
  })

  it('clears an open fund when the Show filter changes, as opening a row does', async () => {
    renderTab('/aid/money/funders?grantor=community_fund_b')
    await screen.findByTestId('fund-panel')
    await userEvent.click(screen.getByRole('button', { name: /^Needs a decision/ }))
    expect(where()).toContain('show=decide')
    expect(where()).not.toContain('grantor=')
    expect(where()).not.toContain('funder=')
  })

  it('closes an open archived fund when Show archived is unchecked', async () => {
    renderTab('/aid/money/funders?funder=community_fund_d')
    await screen.findByTestId('fund-panel')
    const box = screen.getByRole('checkbox', { name: /Show archived/ })
    expect(box).toBeChecked()
    await userEvent.click(box)
    expect(where()).not.toContain('funder=')
    expect(screen.queryByTestId('fund-panel')).toBeNull()
    expect(screen.getByRole('checkbox', { name: /Show archived/ })).not.toBeChecked()
  })

  it('says the groups are loading or could not load in a new funder’s editor', async () => {
    hanging = 'funding'
    const { unmount } = renderTab()
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'New Funder…' }))
    expect(await within(await fundEditor()).findByText('Groups loading…')).toBeInTheDocument()
    unmount()
    hanging = null
    failing = 'funding'
    renderTab()
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'New Funder…' }))
    expect(
      await within(await fundEditor()).findByText("⚠ Groups couldn't load.")
    ).toBeInTheDocument()
  })

  it('writes the season’s settings first; when the name is then refused, says what saved and stays open', async () => {
    answers = [json(FUND_C.terms), json({ detail: { message: 'That name is taken' } }, 409)]
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const editor = await fundEditor()
    await pickOption(editor, 'Program group', 'Pool A')
    const name = within(editor).getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Community Fund A')
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    expect(
      await within(editor).findByText(
        /^Settings for 2027 saved; the name and notes weren't: That name is taken/
      )
    ).toBeInTheDocument()
    expect(writes().map((w) => w.url)).toEqual([
      `${BASE}/funds/community_fund_c/terms/2027`,
      `${BASE}/funds/community_fund_c`,
    ])
    expect(screen.getByTestId('fund-editor')).toBeInTheDocument()
  })

  it.each([
    ['a server error', () => json({ detail: 'Something broke' }, 500)],
    ['a dropped connection', () => new TypeError('Failed to fetch')],
  ])(
    'when the name save then fails with %s, says the name and notes may not have saved',
    async (_what, answer) => {
      answers = [json(FUND_C.terms), answer()]
      renderTab('/aid/money/funders?funder=community_fund_c')
      const panel = await screen.findByTestId('fund-panel')
      await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
      const editor = await fundEditor()
      await pickOption(editor, 'Program group', 'Pool A')
      const name = within(editor).getByRole('textbox', { name: 'Name' })
      await userEvent.clear(name)
      await userEvent.type(name, 'Community Fund E')
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
      // Not a refusal: the name may have reached the server, so the words never say it didn't.
      expect(
        await within(editor).findByText(
          /^Settings for 2027 saved; the name and notes may not have saved: \S/
        )
      ).toBeInTheDocument()
      expect(within(editor).queryByText(/weren't/)).toBeNull()
    }
  )

  it('sends only the fund’s own save when only Notes changed', async () => {
    answers = [json({ ...FUND_C, notes: 'Keep this' })]
    renderTab('/aid/money/funders?funder=community_fund_c')
    const panel = await screen.findByTestId('fund-panel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit…' }))
    const editor = await fundEditor()
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Notes' }), 'Keep this')
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          url: `${BASE}/funds/community_fund_c`,
          method: 'PUT',
          body: { name: 'Community Fund C', notes: 'Keep this' },
        },
      ])
    )
  })

  it('offers development no Restore… on an archived camp-side fund', async () => {
    granted = DEVELOPMENT
    fundsRead = {
      year: 2027,
      funds: FUNDS.map((f) =>
        f.key === 'match_program' ? { ...f, retired_at: '2026-01-05T17:00:00Z' } : f
      ),
    }
    renderTab('/aid/money/funders?funder=match_program')
    const panel = await screen.findByTestId('fund-panel')
    expect(within(panel).queryByRole('button', { name: /Restore/ })).toBeNull()
    expect(within(panel).getByText(/Read only for you/)).toBeInTheDocument()
  })
})

describe('a season with no approved rules (owner ruling 2026-12-23)', () => {
  const REASON = "Groups follow 2026's rules (2025 has no rules of its own)"

  it('says under the table whose groups the Program group column follows', async () => {
    fundingRead = {
      ...FUNDING_SOURCES_2027,
      not_built: [{ figure: 'groups_from', reason: REASON }],
    }
    renderTab()
    const line = await screen.findByText(`${REASON}.`)
    const table = screen.getByRole('table')
    expect(table.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(line).toHaveClass('text-muted-foreground')
  })

  it('says nothing when the season has its own groups', async () => {
    renderTab()
    await screen.findByRole('table')
    await waitFor(() => expect(rowKeys().length).toBeGreaterThan(0))
    expect(document.body.textContent).not.toContain('Groups follow')
  })
})
