/** Which sessions the card lists, where, and which of them it writes (carried over from SessionConfigTable). */
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  box,
  findBox,
  gradePicker,
  noSaveButton,
  pickGrade,
  renderSeasonSetup,
  retype,
  saveButton,
} from '../../../test/renderSeasonSetup'
import {
  backend,
  configRow,
  configWrites,
  factsPrice,
  fetchWithAuth,
  getFullList,
  jsonResponse,
  pricePuts,
  resetBackend,
  update,
} from '../../../test/seasonSetupBackend'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

vi.mock(
  '../../../lib/pocketbase',
  async () => (await import('../../../test/seasonSetupBackend')).pocketbaseMock
)
vi.mock(
  '../../../hooks/useApiWithAuth',
  async () => (await import('../../../test/seasonSetupBackend')).apiMock
)
vi.mock(
  '../../../contexts/AuthContext',
  async () => (await import('../../../test/seasonSetupBackend')).authMock
)
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

const session = (
  cm_id: number,
  name: string,
  session_type: string,
  start_date: string,
  end_date: string,
  extra: Record<string, unknown> = {}
) => ({ cm_id, name, session_type, start_date, end_date, year: 2026, parent_id: null, ...extra })

// One of every type. The two mains bound the summer window (06-10 .. 08-14).
const SESSIONS = [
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
const RATES = (family_rate_standard: number, family_rate_infant: number) => ({
  family_rate_standard,
  family_rate_infant,
})
const NO_RATES = { family_rate_standard: null, family_rate_infant: null }
const facts = (locked = false) => {
  backend.facts[2026] = {
    application_deadline: null,
    locked,
    prices: [
      factsPrice(1001, 3500),
      factsPrice(4001, null, RATES(440, 110)),
      factsPrice(4002, null, { not_running: true }),
      factsPrice(4005, null, { ...RATES(400, 100), cancelled: true }),
      factsPrice(2001, 3000, { not_running: true }),
      factsPrice(7003, null, { placeholder: true }),
      factsPrice(6001, 300),
      factsPrice(7001, 300),
    ],
  }
}
const written = () => JSON.stringify(configWrites())
const rowOf = (key: string) =>
  within(document.querySelector<HTMLElement>(`[data-row="${key}"]`) ?? document.createElement('i'))
const follows = (a: string, b: string) =>
  Boolean(
    screen.getByText(a).compareDocumentPosition(screen.getByText(b)) &
    Node.DOCUMENT_POSITION_FOLLOWING
  )
const openFold = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: /No fee set/ }))
}

beforeEach(() => {
  resetBackend()
  backend.sessions = SESSIONS
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')))
})

describe('SeasonSetupCard lists every running session, by section', () => {
  beforeEach(() => {
    facts()
  })

  it('draws the camp sections, then Family Camp, then adult weekends and B*Mitzvah', async () => {
    renderSeasonSetup()
    await screen.findByText('Adult Weekend')
    const order = [
      'Summer',
      'Quests',
      'Teen Programs',
      'Family Camp',
      'Adult weekends, B*Mitzvah and Hebrew',
    ]
    for (let i = 1; i < order.length; i++)
      expect(follows(order[i - 1] ?? '', order[i] ?? '')).toBe(true)
    // Owner, round 5: "just use 'fee' instead of 'price' or 'person fee'"; Family Camp shows fee and infant fee.
    expect(screen.getAllByText('Fee')).toHaveLength(3)
    expect(screen.getByText('Infant fee')).toBeInTheDocument()
    for (const gone of [/person fee/i, /^price$/i, /ag sessions/i, /aid program/i, /family rate/i])
      expect(screen.queryByText(gone)).toBeNull()
  })

  it("writes each list's column headings in the tables' heading grey", async () => {
    renderSeasonSetup()
    await screen.findByText('Adult Weekend')
    for (const first of ['Session', 'Family Camp', 'Adult weekends, B*Mitzvah and Hebrew']) {
      const head = screen.getByText(first, { selector: 'span' }).parentElement
      expect(head).toHaveClass('text-table-head', 'text-xs')
      expect(head).not.toHaveClass('text-muted-foreground')
      for (const word of head?.children ?? []) expect(word).not.toHaveClass('text-muted-foreground')
    }
  })

  it('draws no React key warning', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderSeasonSetup()
      await screen.findByText('Adult Weekend')
      const warned = consoleError.mock.calls.filter((args) =>
        args.some((a) => typeof a === 'string' && a.includes('unique "key" prop'))
      )
      expect(warned).toEqual([])
    } finally {
      consoleError.mockRestore()
    }
  })

  it('omits a retired session and a holder', async () => {
    renderSeasonSetup()
    await screen.findByText('Family Weekend 1')
    expect(screen.queryByText('Family Weekend 3')).toBeNull()
    expect(screen.queryByText('Visitor Holder')).toBeNull()
  })

  it('shows a not-running session and a cancelled one read-only, each with its mark', async () => {
    // Owner, round 5: "hide retired, read only cancelled"; not running reads like cancelled (it isn't retired).
    renderSeasonSetup()
    await screen.findByText('Adult Weekend')
    expect(rowOf('session_4002').getByText('Not running')).toBeInTheDocument()
    expect(rowOf('session_4005').getByText('Cancelled')).toBeInTheDocument()
    for (const name of ['Family Weekend 2', 'Family Weekend 5']) {
      expect(box(`${name} Fee`)).toBeDisabled()
      expect(box(`${name} Infant fee`)).toBeDisabled()
    }
    expect(box('Family Weekend 5 Fee')).toHaveValue('400')
    expect(box('Family Weekend 1 Fee')).toBeEnabled()
  })

  it('a not-running all-gender cabin still takes a Max and a goal, so its 0 can be typed', async () => {
    // Owner, 2026-12-26: with none its session's Max stays "not set". A 0 is no places.
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Adult Weekend')
    expect(rowOf('session_2001').getByText('Not running')).toBeInTheDocument()
    expect(gradePicker('AG 1 Min Grade')).toBeDisabled()
    expect(box('AG 1 Goal')).toBeEnabled()
    await user.type(box('AG 1 Max'), '0')
    await user.click(saveButton())
    await waitFor(() =>
      expect(configWrites()).toMatchObject([
        { config_key: '2001', value: { min_grade: null, max_grade: null, capacity_override: 0 } },
      ])
    )
    expect(pricePuts()).toEqual([])
  })

  it('never writes a read-only row on Save', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('Adult Weekend Fee')
    await retype(user, 'Adult Weekend Fee', '320')
    await user.click(saveButton())
    await waitFor(() => expect(pricePuts().map((p) => p.map((r) => r.cm_id))).toEqual([[6001]]))
    expect(configWrites()).toEqual([])
  })

  it('lists AG in Summer, in date order with the mains', async () => {
    renderSeasonSetup()
    await screen.findByText('Adult Weekend')
    expect(follows('Summer', 'Session 1')).toBe(true)
    expect(follows('Session 1', 'AG 1')).toBe(true)
    expect(follows('AG 1', 'Session 2')).toBe(true)
    expect(follows('Session 2', 'Quests')).toBe(true)
  })

  it('refuses a fee that is not whole dollars', async () => {
    // Owner, round 5: "everything is whole dollars, including session fees".
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('Adult Weekend Fee')
    await retype(user, 'Adult Weekend Fee', '320.5')
    expect(screen.getAllByText(/a fee is whole dollars/i)[0]).toBeVisible()
    expect(saveButton()).toBeDisabled()
  })

  it('puts each type under its section, and one with no fee behind the fold', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Adult Weekend')
    expect(follows('Family Camp', 'Family Weekend 1')).toBe(true)
    expect(follows('Family Weekend 1', 'Adult weekends, B*Mitzvah and Hebrew')).toBe(true)
    for (const name of ['Adult Weekend', 'Adult Reg', 'B*Mitzvah'])
      expect(follows('Adult weekends, B*Mitzvah and Hebrew', name)).toBe(true)
    expect(follows('Teen Programs', 'Winter Retreat')).toBe(true)
    expect(follows('Winter Retreat', 'Family Camp')).toBe(true)
    // Hebrew School and a teen program outside the summer have no fee yet.
    const fold = screen.getByRole('button', { name: /No fee set \(2\)/ })
    expect(screen.getByText('Hebrew School · Fall Teen Interns')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Hebrew School Fee' })).toBeNull()
    await user.click(fold)
    expect(box('Hebrew School Fee')).toBeEnabled()
    expect(box('Fall Teen Interns Fee')).toBeEnabled()
  })

  it('an Adult Reg that matches no weekend keeps its box, marked', async () => {
    renderSeasonSetup()
    await screen.findByText('Adult Weekend')
    expect(rowOf('session_6002').getByText('matches no weekend')).toBeInTheDocument()
    expect(box('Adult Reg Fee')).toBeEnabled()
  })

  it('a teen-type session has grade and cap boxes; fee sections have none', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await openFold(user)
    expect(gradePicker('Winter Retreat Min Grade')).toBeInTheDocument()
    expect(box('Winter Retreat Goal')).toBeInTheDocument()
    expect(box('Winter Retreat Fee')).toBeInTheDocument()
    for (const name of ['Family Weekend 1', 'Adult Weekend', 'B\\*Mitzvah', 'Fall Teen Interns']) {
      expect(screen.queryByRole('button', { name: new RegExp(`${name}.*Grade`) })).toBeNull()
      expect(screen.queryByRole('textbox', { name: new RegExp(`${name}.*Max`) })).toBeNull()
    }
  })

  it('has a goal box for every program Forecast lists, and none for the rest', async () => {
    // kindred#3696: a goal for the weekend and Bay Area programs, beside their fee.
    const user = userEvent.setup()
    renderSeasonSetup()
    await openFold(user)
    for (const name of ['Family Weekend 1', 'Adult Weekend', 'Adult Reg', 'Hebrew'])
      expect(box(`${name} Goal`)).toBeEnabled()
    // One fee for every B*Mitzvah session, but a goal for each
    expect(screen.queryByRole('textbox', { name: 'B*Mitzvah Goal' })).toBeNull()
    expect(rowOf('session_7001').getByText('Bar Mitzvah Weekend')).toBeInTheDocument()
    expect(box('Bar Mitzvah Weekend Goal')).toBeEnabled()
    expect(screen.queryByRole('textbox', { name: 'Bar Mitzvah Weekend Fee' })).toBeNull()
    // Hebrew's goal is for every class; a class keeps its own fee
    expect(screen.queryByRole('textbox', { name: 'Hebrew School Goal' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Hebrew Fee' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Fall Teen Interns Goal' })).toBeNull()
    // Read-only as its fee is
    expect(box('Family Weekend 5 Goal')).toBeDisabled()
  })

  it('saves those goals as Forecast reads them, each with its own key and nothing else', async () => {
    backend.config = [configRow('budget', 2026, 'session_4001', { participant_goal: 80 }, 'b1')]
    const user = userEvent.setup()
    renderSeasonSetup()
    expect(await findBox('Family Weekend 1 Goal')).toHaveValue('80')
    await retype(user, 'Family Weekend 1 Goal', '90')
    await user.type(box('Bar Mitzvah Weekend Goal'), '16')
    await user.type(box('Hebrew Goal'), '20')
    await user.click(saveButton())
    await waitFor(() => expect(configWrites()).toHaveLength(3))
    const goals = configWrites().map((w) => [w['config_key'], w['value']])
    expect(goals).toEqual(
      expect.arrayContaining([
        ['session_7001', { participant_goal: 16 }],
        ['type_hebrew', { participant_goal: 20 }],
      ])
    )
    expect(update).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ config_key: 'session_4001', value: { participant_goal: 90 } })
    )
    expect(pricePuts()).toEqual([])
    expect(written()).not.toContain('session_availability')
  })

  it('a locked season still takes these goals', async () => {
    facts(true)
    renderSeasonSetup()
    expect(await findBox('Family Weekend 1 Goal')).toBeEnabled()
    expect(box('Family Weekend 1 Fee')).toBeDisabled()
  })

  it('a family row saves its rates with price null, and writes no config', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('Family Weekend 1 Fee')
    await retype(user, 'Family Weekend 1 Fee', '450')
    await user.click(saveButton())
    await waitFor(() =>
      expect(pricePuts()).toEqual([[{ cm_id: 4001, price: null, ...RATES(450, 110) }]])
    )
    expect(configWrites()).toEqual([])
  })

  it('a family row refuses one rate alone', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await user.clear(await findBox('Family Weekend 1 Infant fee'))
    expect(screen.getAllByText(/needs a fee and an infant fee, or neither/i)[0]).toBeVisible()
    expect(saveButton()).toBeDisabled()
  })

  it('an adult row and the B*Mitzvah box save a price with rates null, and write no config', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('Adult Weekend Fee')
    await retype(user, 'Adult Weekend Fee', '320')
    await user.clear(box(/^B\*Mitzvah Fee$/))
    await user.type(box(/^B\*Mitzvah Fee$/), '260')
    await user.click(saveButton())
    // Rows go by start date, so the earlier B*Mitzvah goes first.
    await waitFor(() =>
      expect(pricePuts()).toEqual([
        [
          { cm_id: 7001, price: 260, ...NO_RATES },
          { cm_id: 6001, price: 320, ...NO_RATES },
        ],
      ])
    )
    expect(configWrites()).toEqual([])
  })

  it('a teen-type session writes its goal under session_<cm_id> and its grades under <cm_id>', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await user.type(await findBox('Winter Retreat Goal'), '40')
    await pickGrade(user, 'Winter Retreat Min Grade', '9th')
    await user.click(saveButton())
    await waitFor(() => expect(configWrites()).toHaveLength(2))
    expect(configWrites()).toEqual([
      expect.objectContaining({
        category: 'session_availability',
        config_key: '5003',
        value: { min_grade: 9, max_grade: null, capacity_override: null },
      }),
      expect.objectContaining({
        category: 'budget',
        config_key: 'session_5003',
        value: { participant_goal: 40 },
      }),
    ])
  })

  it('an off-window scit row saves a price with rates null, and writes no type_scit config', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await openFold(user)
    await user.type(box('Fall Teen Interns Fee'), '300')
    await user.click(saveButton())
    await waitFor(() => expect(pricePuts()).toEqual([[{ cm_id: 5002, price: 300, ...NO_RATES }]]))
    expect(written()).not.toContain('type_scit')
  })

  it('a session typed in behind the fold stays there until it is saved', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await openFold(user)
    await user.type(box('Hebrew School Fee'), '300')
    expect(screen.getByRole('button', { name: /No fee set \(2\)/ })).toBeInTheDocument()
    expect(box('Hebrew School Fee')).toHaveFocus()
    await user.click(saveButton())
    expect(await screen.findByRole('button', { name: /No fee set \(1\)/ })).toBeInTheDocument()
    expect(box('Hebrew School Fee')).toHaveValue('300')
  })

  it('waits for the season facts, then lists only running sessions', async () => {
    const pending: Array<() => void> = []
    const answer = jsonResponse(200, { year: 2026, ...backend.facts[2026] })
    fetchWithAuth.mockImplementation((url: string) =>
      url.endsWith('/session-names')
        ? Promise.resolve(jsonResponse(200, { year: 2026, names: [] }))
        : new Promise<Response>((resolve) => {
            pending.push(() => {
              resolve(answer)
            })
          })
    )
    renderSeasonSetup()
    await waitFor(() => expect(getFullList).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByText(/loading/i)).toBeInTheDocument()
    expect(screen.queryByText('Visitor Holder')).toBeNull()
    expect(screen.queryByText('Family Weekend 1')).toBeNull()
    for (const release of pending) release()
    await screen.findByText('Family Weekend 1')
    expect(screen.queryByText('Visitor Holder')).toBeNull()
  })

  it('shows the error, not every session, when the season facts fail to load', async () => {
    fetchWithAuth.mockImplementation(() => Promise.resolve(jsonResponse(500, {})))
    renderSeasonSetup()
    expect(await screen.findByText(/failed to load/i)).toBeInTheDocument()
    expect(screen.queryByText('Family Weekend 1')).toBeNull()
  })

  it('a locked season shows every fee already set read-only', async () => {
    facts(true)
    renderSeasonSetup()
    expect(await findBox('Adult Weekend Fee')).toBeDisabled()
    for (const name of ['Family Weekend 1 Fee', 'Family Weekend 1 Infant fee', 'Session 1 Fee'])
      expect(box(name)).toBeDisabled()
    expect(box(/^B\*Mitzvah Fee$/)).toBeDisabled()
    expect(screen.getByText(/fees already set are read-only/i)).toBeInTheDocument()
  })

  it('a locked season leaves an empty fee box open, and saves only that first fee', async () => {
    // Owner, round 5 (scan decision 3, approved): a session with no fee yet can take its first after Round 1.
    facts(true)
    const user = userEvent.setup()
    renderSeasonSetup()
    await openFold(user)
    expect(box('Winter Retreat Fee')).toBeEnabled()
    await user.type(box('Hebrew School Fee'), '300')
    await user.click(saveButton())
    await waitFor(() => expect(pricePuts()).toEqual([[{ cm_id: 7002, price: 300, ...NO_RATES }]]))
  })
})

describe('SeasonSetupCard: SCIT and TLI', () => {
  const CIT = 940000005
  const SIT = 940000007
  const TEEN = [
    session(1001, 'Session 2', 'main', '2026-06-07', '2026-08-03'),
    session(CIT, 'Counselor In-Training', 'scit', '2026-06-07', '2026-07-03'),
    session(SIT, 'Specialist In-Training', 'scit', '2026-06-07', '2026-07-03'),
    session(940000008, 'Teen Leadership Institute', 'tli', '2026-07-10', '2026-08-02'),
  ]
  const fees = (cit: number | null, sit: number | null, locked = false) => {
    backend.facts[2026] = {
      application_deadline: null,
      locked,
      prices: [factsPrice(CIT, cit), factsPrice(SIT, sit), factsPrice(940000008)],
    }
  }
  const sent = () => pricePuts().map((p) => p.map((r) => [r.cm_id, r.price]))
  beforeEach(() => {
    backend.sessions = TEEN
    backend.config = [configRow('budget', 2026, 'type_scit', { participant_goal: 50 }, 'b_scit')]
    fees(1500, 1500)
  })

  it('collapses CIT and SIT into one SCIT row and draws a TLI row', async () => {
    renderSeasonSetup()
    expect(await findBox('SCIT Fee')).toHaveValue('1,500')
    expect(screen.getAllByText('SCIT')).toHaveLength(1)
    expect(screen.getByText('TLI')).toBeInTheDocument()
    expect(screen.getByText('Teen Programs')).toBeInTheDocument()
    expect(screen.queryByText('fees differ')).toBeNull()
    // Session 2, SCIT and TLI each have a min and a max.
    expect(screen.getAllByRole('button', { name: /(Min|Max) Grade: / })).toHaveLength(6)
  })

  it('marks the row when the two fees differ, and Save with no edit writes the shown one', async () => {
    fees(1500, 1600)
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('SCIT Fee')
    expect(rowOf('type_scit').getByText('fees differ')).toBeInTheDocument()
    await user.click(saveButton())
    await waitFor(() => expect(sent()).toEqual([[[SIT, 1500]]]))
  })

  it('shows the fee that exists when the first session has none, and Save gives it to that one', async () => {
    fees(null, 1500)
    const user = userEvent.setup()
    renderSeasonSetup()
    expect(await findBox('SCIT Fee')).toHaveValue('1,500')
    expect(rowOf('type_scit').getByText('fees differ')).toBeInTheDocument()
    await retype(user, 'SCIT Goal', '40')
    await user.click(saveButton())
    await waitFor(() => expect(configWrites()).toHaveLength(1))
    expect(sent()).toEqual([[[CIT, 1500]]])
  })

  it('offers no Save when the fees agree and nothing is edited', async () => {
    renderSeasonSetup()
    await findBox('SCIT Fee')
    expect(noSaveButton()).toBe(true)
  })

  // Owner, scan decision 3 on #3549: a locked row keeps the fee already set, and Save gives it to the member with none.
  it.each([
    ['CIT priced, SIT not', 1500, null, SIT],
    ['SIT priced, CIT not', null, 1500, CIT],
  ])('a locked season gives the set fee to the one with none (%s)', async (_, cit, sit, blank) => {
    fees(cit, sit, true)
    const user = userEvent.setup()
    renderSeasonSetup()
    expect(await findBox('SCIT Fee')).toBeDisabled()
    expect(box('SCIT Fee')).toHaveValue('1,500')
    expect(screen.getByText('fees differ')).toBeInTheDocument()
    await user.click(saveButton())
    await waitFor(() => expect(sent()).toEqual([[[blank, 1500]]]))
  })

  it('a locked season whose two set fees differ offers no Save', async () => {
    fees(1500, 1600, true)
    renderSeasonSetup()
    await screen.findByText('fees differ')
    expect(noSaveButton()).toBe(true)
  })

  it('shows and saves its grades under type_scit', async () => {
    backend.config = [
      configRow('session_availability', 2026, 'type_scit', { min_grade: 12, max_grade: 12 }, 'g'),
    ]
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('SCIT Fee')
    expect(gradePicker('SCIT Min Grade')).toHaveTextContent('12th')
    await pickGrade(user, 'SCIT Min Grade', '11th')
    await user.click(saveButton())
    await waitFor(() =>
      expect(configWrites()).toEqual([
        {
          category: 'session_availability',
          subcategory: '2026',
          config_key: 'type_scit',
          value: { min_grade: 11, max_grade: 12, capacity_override: null },
        },
      ])
    )
  })

  it('saves one SCIT fee onto both the CIT and the SIT session', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('SCIT Fee')
    await retype(user, 'SCIT Fee', '1600')
    await user.click(saveButton())
    await waitFor(() =>
      expect(sent()).toEqual([
        [
          [CIT, 1600],
          [SIT, 1600],
        ],
      ])
    )
  })
})
