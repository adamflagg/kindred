import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SessionConfigTable } from './SessionConfigTable'

const { mockGetFullList, mockUpdate, mockCreate, mockCollection } = vi.hoisted(() => ({
  mockGetFullList: vi.fn(),
  mockUpdate: vi.fn(),
  mockCreate: vi.fn(),
  mockCollection: vi.fn(),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: mockCollection, authStore: { token: '' } },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
const { mockFetchWithAuth } = vi.hoisted(() => ({ mockFetchWithAuth: vi.fn() }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: '1' }, isLoading: false }),
}))

const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status < 400, status, json: () => Promise.resolve(body) }) as Response

const session = (
  cm_id: number,
  name: string,
  session_type: string,
  start_date: string,
  end_date: string,
  extra: Record<string, unknown> = {}
) => ({ cm_id, name, session_type, start_date, end_date, year: 2026, parent_id: null, ...extra })

// One of every type. The two mains bound the summer window (06-10 .. 08-14).
const sessions = [
  session(1001, 'Session 1', 'main', '2026-06-10', '2026-07-01'),
  session(1002, 'Session 2', 'main', '2026-07-20', '2026-08-14'),
  session(3001, 'Quest Adventure', 'quest', '2026-07-02', '2026-07-08'),
  session(2001, 'AG Session 1', 'ag', '2026-06-10', '2026-07-01', { parent_id: 1001 }),
  session(5001, 'Counselor Training', 'scit', '2026-06-12', '2026-07-03'),
  session(5002, 'Fall Teen Interns', 'scit', '2026-11-03', '2026-11-05'),
  session(5003, 'Winter Retreat', 'teen', '2026-12-26', '2026-12-30'),
  session(4001, 'Family Weekend 1', 'family', '2026-09-04', '2026-09-06'),
  session(4002, 'Family Weekend 2', 'family', '2026-09-11', '2026-09-13'),
  session(4003, 'Family Weekend 3', 'family', '2026-09-18', '2026-09-20', {
    retired_at: '2026-11-03 02:00:00.000Z',
  }),
  session(6001, 'Adult Weekend', 'adult', '2026-10-02', '2026-10-04'),
  session(6002, 'Adult Reg', 'family_adult', '2026-09-04', '2026-09-06'),
  session(7001, 'Bar Mitzvah Weekend', 'bmitzvah', '2026-05-01', '2026-05-02'),
  session(7002, 'Hebrew School', 'hebrew', '2026-04-01', '2026-04-02'),
  session(7003, 'Visitor Holder', 'other', '2026-06-01', '2026-08-30'),
  session(4005, 'Family Weekend 5', 'family', '2026-10-09', '2026-10-11'),
]

interface Row {
  cm_id: number
  price: number | null
  family_rate_standard: number | null
  family_rate_infant: number | null
  not_running: boolean
  placeholder: boolean
  cancelled: boolean
}
const row = (cm_id: number, price: number | null = null, extra: Partial<Row> = {}): Row => ({
  cm_id,
  price,
  family_rate_standard: null,
  family_rate_infant: null,
  not_running: false,
  placeholder: false,
  cancelled: false,
  ...extra,
})

function serveFacts(locked = false) {
  mockFetchWithAuth.mockImplementation(() =>
    Promise.resolve(
      jsonResponse(200, {
        year: 2026,
        application_deadline: null,
        locked,
        prices: [
          row(1001, 3500),
          row(4001, null, { family_rate_standard: 440, family_rate_infant: 110 }),
          row(4002, null, { not_running: true }),
          row(4005, null, { family_rate_standard: 400, family_rate_infant: 100, cancelled: true }),
          row(2001, 3000, { not_running: true }),
          row(7003, null, { placeholder: true }),
          row(6001, 300),
          row(7001, 300),
        ],
      })
    )
  )
}
const putCalls = () =>
  mockFetchWithAuth.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')
const putBody = () =>
  JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as { prices: Row[] }

function load() {
  mockGetFullList
    .mockResolvedValueOnce(sessions)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(
    <QueryClientProvider client={qc}>
      <SessionConfigTable />
    </QueryClientProvider>
  )
}

const follows = (a: HTMLElement, b: HTMLElement) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('SessionConfigTable lists every running session, by section', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    serveFacts()
    mockCollection.mockReturnValue({
      getFullList: mockGetFullList,
      update: mockUpdate,
      create: mockCreate,
    })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})
  })

  it('renders each section under its own heading and fee columns, in one table', async () => {
    load()
    await screen.findByText('Adult Weekend')
    expect(document.querySelectorAll('table')).toHaveLength(1)
    const order = [
      'Summer',
      'Quests',
      'Teen Programs',
      'Family Camp',
      'Adult Programs',
      'Down the Mountain',
    ]
    for (const heading of order) expect(screen.getByText(heading)).toBeInTheDocument()
    for (let i = 1; i < order.length; i++) {
      expect(follows(screen.getByText(order[i - 1]!), screen.getByText(order[i]!))).toBe(true)
    }
    // Owner, round 5: "just use 'fee' instead of 'price' or 'person fee'"; Family Camp shows fee and infant fee.
    expect(document.getElementById('col-fee')).toHaveTextContent(/^Fee$/)
    expect(document.getElementById('col-family-fee')).toHaveTextContent(/^Fee$/)
    expect(document.getElementById('col-family-infant-fee')).toHaveTextContent(/^Infant fee$/)
    expect(document.getElementById('col-adult-fee')).toHaveTextContent(/^Fee$/)
    expect(document.getElementById('col-dtm-fee')).toHaveTextContent(/^Fee$/)
    expect(screen.queryByText(/person fee/i)).toBeNull()
    expect(screen.queryByText(/^price$/i)).toBeNull()
    // AG is part of Summer, not a section of its own.
    expect(screen.queryByText(/ag sessions/i)).toBeNull()
    expect(screen.queryByText(/aid program sessions/i)).toBeNull()
    expect(screen.queryByText(/priced for aid/i)).toBeNull()
    // The family columns no longer sit in the camp part.
    expect(screen.queryByText(/family rate/i)).toBeNull()
  })

  it('renders the section heading rows without a missing-key warning', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      load()
      await screen.findByText('Adult Weekend')
      const keyWarnings = consoleError.mock.calls.filter((args) =>
        args.some((a) => typeof a === 'string' && a.includes('unique "key" prop'))
      )
      expect(keyWarnings).toEqual([])
    } finally {
      consoleError.mockRestore()
    }
  })

  it('omits a retired session and a holder', async () => {
    load()
    await screen.findByText('Adult Weekend')
    expect(screen.getByText('Family Weekend 1')).toBeInTheDocument()
    expect(screen.queryByText('Family Weekend 3')).toBeNull()
    expect(screen.queryByText('Visitor Holder')).toBeNull()
  })

  it('shows a not-running session and a cancelled one read-only, each with its mark', async () => {
    // Owner, round 5: "hide retired, read only cancelled"; not running reads like cancelled (it isn't retired).
    load()
    await screen.findByText('Adult Weekend')
    const notRunning = screen.getByRole('rowheader', { name: /Family Weekend 2/ })
    expect(within(notRunning).getByText('Not running')).toBeInTheDocument()
    const cancelled = screen.getByRole('rowheader', { name: /Family Weekend 5/ })
    expect(within(cancelled).getByText('Cancelled')).toBeInTheDocument()
    for (const name of ['Family Weekend 2', 'Family Weekend 5']) {
      expect(screen.getByRole('spinbutton', { name: new RegExp(`^${name} Fee$`) })).toBeDisabled()
      expect(
        screen.getByRole('spinbutton', { name: new RegExp(`^${name} Infant fee$`) })
      ).toBeDisabled()
    }
    expect(screen.getByRole('spinbutton', { name: /^Family Weekend 5 Fee$/ })).toHaveValue(400)
    // A not-running summer row is read-only whole: its grades, cap and goal too.
    const ag = screen.getByRole('rowheader', { name: /AG Session 1/ })
    expect(within(ag).getByText('Not running')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: /AG Session 1.*Min Grade/ })).toBeDisabled()
    expect(
      screen.getByRole('spinbutton', { name: /AG Session 1.*Participant Goal/ })
    ).toBeDisabled()
    expect(screen.getByRole('spinbutton', { name: /^AG Session 1 Fee$/ })).toBeDisabled()
    // A running row stays editable.
    expect(screen.getByRole('spinbutton', { name: /^Family Weekend 1 Fee$/ })).toBeEnabled()
  })

  it('never writes a read-only row on Save', async () => {
    const user = userEvent.setup()
    load()
    const adult = await screen.findByRole('spinbutton', { name: /^Adult Weekend Fee$/ })
    await waitFor(() => expect(adult).toHaveValue(300))
    await user.clear(adult)
    await user.type(adult, '320')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    expect(putBody().prices.map((r) => r.cm_id)).toEqual([6001])
    const written = [...mockCreate.mock.calls, ...mockUpdate.mock.calls].map((c) =>
      JSON.stringify(c)
    )
    expect(
      written.some((k) => k.includes('2001') || k.includes('4002') || k.includes('4005'))
    ).toBe(false)
  })

  it('lists AG in Summer, in date order with the mains', async () => {
    load()
    await screen.findByText('Adult Weekend')
    const h = (t: string) => screen.getByText(t)
    expect(follows(h('Summer'), h('Session 1'))).toBe(true)
    expect(follows(h('Session 1'), h('AG Session 1'))).toBe(true)
    expect(follows(h('AG Session 1'), h('Session 2'))).toBe(true)
    expect(follows(h('Session 2'), h('Quests'))).toBe(true)
  })

  it('centres every Summer input under its column heading', async () => {
    load()
    const tr = (await screen.findByRole('rowheader', { name: /^Session 1$/ })).closest('tr')!
    const cells = [...tr.querySelectorAll('td')]
    expect(cells).toHaveLength(5)
    for (const td of cells) expect(td.className).toContain('text-center')
  })

  it('refuses a fee that is not whole dollars', async () => {
    // Owner, round 5: "everything is whole dollars, including session fees".
    const user = userEvent.setup()
    load()
    const adult = await screen.findByRole('spinbutton', { name: /^Adult Weekend Fee$/ })
    await waitFor(() => expect(adult).toHaveValue(300))
    await user.clear(adult)
    await user.type(adult, '320.5')
    expect(screen.getByText(/a fee is whole dollars/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save config/i })).toBeDisabled()
  })

  it('puts each type under its section', async () => {
    load()
    await screen.findByText('Adult Weekend')
    const h = (t: string) => screen.getByText(t)
    // Adult Reg (family_adult) is an adult program; bar mitzvah, hebrew and an off-window scit are Down the Mountain.
    expect(follows(h('Family Camp'), h('Family Weekend 1'))).toBe(true)
    expect(follows(h('Family Weekend 1'), h('Adult Programs'))).toBe(true)
    expect(follows(h('Adult Programs'), h('Adult Weekend'))).toBe(true)
    expect(follows(h('Adult Programs'), h('Adult Reg'))).toBe(true)
    expect(follows(h('Adult Reg'), h('Down the Mountain'))).toBe(true)
    for (const name of ['Bar Mitzvah Weekend', 'Hebrew School', 'Fall Teen Interns']) {
      expect(follows(h('Down the Mountain'), h(name))).toBe(true)
    }
    // A teen-type session sits under Teen Programs, ahead of Family Camp.
    expect(follows(h('Teen Programs'), h('Winter Retreat'))).toBe(true)
    expect(follows(h('Winter Retreat'), h('Family Camp'))).toBe(true)
  })

  it('a teen-type session has grade, cap and goal inputs; fee sections have none', async () => {
    load()
    await screen.findByText('Winter Retreat')
    expect(screen.getByRole('combobox', { name: /Winter Retreat.*Min Grade/ })).toBeInTheDocument()
    expect(
      screen.getByRole('spinbutton', { name: /Winter Retreat.*Participant Goal/ })
    ).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: /^Winter Retreat Fee$/ })).toBeInTheDocument()
    for (const name of [
      'Family Weekend 1',
      'Adult Weekend',
      'Bar Mitzvah Weekend',
      'Fall Teen Interns',
    ]) {
      expect(screen.queryByRole('combobox', { name: new RegExp(name) })).toBeNull()
      expect(screen.queryByRole('spinbutton', { name: new RegExp(`${name}.*Goal`) })).toBeNull()
      expect(screen.queryByRole('spinbutton', { name: new RegExp(`${name}.*Cap`) })).toBeNull()
    }
  })

  it('a family row saves its rates with price null, and writes no config', async () => {
    const user = userEvent.setup()
    load()
    const standard = await screen.findByRole('spinbutton', {
      name: /^Family Weekend 1 Fee$/,
    })
    await waitFor(() => expect(standard).toHaveValue(440))
    await user.clear(standard)
    await user.type(standard, '450')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    expect(putBody().prices).toEqual([
      { cm_id: 4001, price: null, family_rate_standard: 450, family_rate_infant: 110 },
    ])
    const keys = [...mockCreate.mock.calls, ...mockUpdate.mock.calls].map((c) => JSON.stringify(c))
    expect(keys.some((k) => k.includes('4001'))).toBe(false)
  })

  it('a family row refuses one rate alone', async () => {
    const user = userEvent.setup()
    load()
    const infant = await screen.findByRole('spinbutton', { name: /^Family Weekend 1 Infant fee$/ })
    await waitFor(() => expect(infant).toHaveValue(110))
    await user.clear(infant)
    expect(screen.getByText(/needs a fee and an infant fee, or neither/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save config/i })).toBeDisabled()
  })

  it('an adult row and a Down the Mountain row save a price with rates null, and write no config', async () => {
    const user = userEvent.setup()
    load()
    const adult = await screen.findByRole('spinbutton', { name: /^Adult Weekend Fee$/ })
    const dtm = screen.getByRole('spinbutton', { name: /^Bar Mitzvah Weekend Fee$/ })
    await waitFor(() => expect(adult).toHaveValue(300))
    await user.clear(adult)
    await user.type(adult, '320')
    await user.clear(dtm)
    await user.type(dtm, '260')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    // Rows list by start date, so the earlier bar mitzvah weekend goes first.
    expect(putBody().prices).toEqual([
      { cm_id: 7001, price: 260, family_rate_standard: null, family_rate_infant: null },
      { cm_id: 6001, price: 320, family_rate_standard: null, family_rate_infant: null },
    ])
    const written = [...mockCreate.mock.calls, ...mockUpdate.mock.calls].map((c) =>
      JSON.stringify(c)
    )
    expect(written.some((k) => k.includes('6001') || k.includes('7001'))).toBe(false)
  })

  it('a teen-type session writes its goal under session_<cm_id>', async () => {
    const user = userEvent.setup()
    load()
    const goal = await screen.findByRole('spinbutton', { name: /Winter Retreat.*Participant Goal/ })
    await user.type(goal, '40')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'budget',
          config_key: 'session_5003',
          value: { participant_goal: 40 },
        })
      )
    )
  })

  it('a teen-type session writes its grades under <cm_id>', async () => {
    const user = userEvent.setup()
    load()
    const min = await screen.findByRole('combobox', { name: /Winter Retreat.*Min Grade/ })
    await user.selectOptions(min, '9')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'session_availability',
          config_key: '5003',
          value: expect.objectContaining({ min_grade: 9 }),
        })
      )
    )
  })

  it('an off-window scit row saves a price with rates null, and writes no type_scit config', async () => {
    const user = userEvent.setup()
    load()
    const price = await screen.findByRole('spinbutton', { name: /^Fall Teen Interns Fee$/ })
    await user.type(price, '300')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    expect(putBody().prices).toEqual([
      { cm_id: 5002, price: 300, family_rate_standard: null, family_rate_infant: null },
    ])
    const written = [...mockCreate.mock.calls, ...mockUpdate.mock.calls].map((c) =>
      JSON.stringify(c)
    )
    expect(written.some((k) => k.includes('type_scit'))).toBe(false)
  })

  it('every table row spans the same six columns', async () => {
    load()
    await screen.findByText('Adult Weekend')
    const rows = [...document.querySelectorAll('tr')]
    expect(rows.length).toBeGreaterThan(5)
    for (const tr of rows) {
      const cells = [...tr.children] as HTMLTableCellElement[]
      const span = cells.reduce((n, c) => n + (c.colSpan || 1), 0)
      // Section headings span the table, or sit in one cell with the rest filled; every row totals six.
      expect(span).toBe(6)
    }
  })

  it('shows the loading state until the season facts settle, then lists only running sessions', async () => {
    let release: (r: Response) => void = () => undefined
    mockFetchWithAuth.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve
        })
    )
    load()
    // Every other read has settled; only the season facts are pending.
    await waitFor(() => expect(mockGetFullList).toHaveBeenCalledTimes(4))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByText(/loading session config/i)).toBeInTheDocument()
    expect(screen.queryByText('Visitor Holder')).toBeNull()
    expect(screen.queryByText('Family Weekend 1')).toBeNull()
    release(
      jsonResponse(200, {
        year: 2026,
        application_deadline: null,
        locked: false,
        prices: [row(7003, null, { placeholder: true })],
      })
    )
    await screen.findByText('Family Weekend 1')
    expect(screen.queryByText('Visitor Holder')).toBeNull()
  })

  it('shows the error state, not every session, when the season facts fail to load', async () => {
    mockFetchWithAuth.mockImplementation(() => Promise.resolve(jsonResponse(500, {})))
    load()
    expect(await screen.findByText(/failed to load session config/i)).toBeInTheDocument()
    expect(screen.queryByText('Visitor Holder')).toBeNull()
    expect(screen.queryByText('Family Weekend 1')).toBeNull()
  })

  it('a locked season shows every fee already set read-only', async () => {
    serveFacts(true)
    load()
    const adult = await screen.findByRole('spinbutton', { name: /^Adult Weekend Fee$/ })
    expect(adult).toBeDisabled()
    expect(screen.getByRole('spinbutton', { name: /^Family Weekend 1 Infant fee$/ })).toBeDisabled()
    expect(screen.getByRole('spinbutton', { name: /^Bar Mitzvah Weekend Fee$/ })).toBeDisabled()
    expect(screen.getByRole('spinbutton', { name: /^Session 1 Fee$/ })).toBeDisabled()
    expect(within(document.body).getByText(/fees already set are read-only/i)).toBeInTheDocument()
  })

  it('a locked season leaves an empty fee box editable, and saves only that first fee', async () => {
    // Owner, round 5 (scan decision 3, approved): a session with no fee yet can take its first after Round 1.
    serveFacts(true)
    const user = userEvent.setup()
    load()
    const hebrew = await screen.findByRole('spinbutton', { name: /^Hebrew School Fee$/ })
    expect(hebrew).toBeEnabled()
    expect(screen.getByRole('spinbutton', { name: /^Winter Retreat Fee$/ })).toBeEnabled()
    await user.type(hebrew, '300')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    expect(putBody().prices).toEqual([
      { cm_id: 7002, price: 300, family_rate_standard: null, family_rate_infant: null },
    ])
  })
})
