/** "Copy from last year…" on the season card (carried over from PopulateFromPreviousYear). */
import { AIRY_LIST_SHAPE, shapeOfTable, unlevelRows } from '../../../test/tableShape'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import toast from 'react-hot-toast'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { lineageMap, loadedLineages, type LineageSpec } from '../../../test/lineageFixtures'
import { box, findBox, renderSeasonSetup } from '../../../test/renderSeasonSetup'
import {
  MARKED_AT,
  backend,
  configRow,
  configWrites,
  create,
  factsPrice,
  getFullList,
  pricePuts,
  putPaths,
  refusePut,
  resetBackend,
  update,
  type FactsPrice,
} from '../../../test/seasonSetupBackend'
import { queryKeys } from '../../../utils/queryKeys'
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
vi.mock('../../../hooks/useSessionLineages', () => ({ useSessionLineages: vi.fn() }))

type Lineages = ReturnType<typeof useSessionLineages>
// Sessions pair with last year's through the lineage map. By default it holds the kept ids, each in its own lineage.
const KEPT_IDS: LineageSpec[] = [2025, 2026].flatMap((year) => [
  { year, cm_id: 1001 },
  { year, cm_id: 1002 },
])
const mapLoaded = (specs: LineageSpec[] = KEPT_IDS) =>
  vi
    .mocked(useSessionLineages)
    .mockReturnValue(loadedLineages(lineageMap(specs)) as unknown as Lineages)

const session = (
  year: number,
  cm_id: number,
  name: string,
  session_type = 'main',
  extra: Record<string, unknown> = {}
) => ({
  year,
  cm_id,
  name,
  session_type,
  start_date: `${String(year)}-06-10`,
  end_date: `${String(year)}-06-16`,
  parent_id: null,
  ...extra,
})
const bothYears = (cm_id: number, name: string, type: string, extra = {}) => [
  session(2025, cm_id, name, type, extra),
  session(2026, cm_id, name, type, extra),
]
const SESSIONS = [...bothYears(1001, 'Session 1', 'main'), ...bothYears(1002, 'Session 2', 'main')]
const range = (
  min_grade: number | null,
  max_grade: number | null,
  capacity_override: number | null = null
) => ({
  min_grade,
  max_grade,
  capacity_override,
})
const DATES = [
  configRow('registration', 2025, 'priority_reg_date', '2024-11-10'),
  configRow('registration', 2025, 'early_reg_date', '2024-11-13'),
  configRow('registration', 2025, 'open_reg_date', '2024-11-20'),
]
const GRADES = [
  configRow('session_availability', 2025, '1001', range(3, 6)),
  configRow('session_availability', 2025, '1002', range(4, 8)),
]
// Last year's row still holds the old fee; a copy must leave it behind.
const GOALS = [
  configRow('budget', 2025, 'session_1001', { participant_goal: 150, session_fee: 3500 }),
]
const rates = (family_rate_standard: number | null, family_rate_infant: number | null) => ({
  family_rate_standard,
  family_rate_infant,
})
const NO_RATES = rates(null, null)
const LAST_FEES = [factsPrice(1001, 3400), factsPrice(1002, 6800)]
const facts = ({
  previous = LAST_FEES,
  current = [],
  locked = false,
}: { previous?: FactsPrice[]; current?: FactsPrice[]; locked?: boolean } = {}) => {
  backend.facts = {
    2025: { application_deadline: null, locked: true, prices: previous },
    2026: { application_deadline: null, locked, prices: current },
  }
}
const invalidatedKeys = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((c) => (c[0] as { queryKey?: unknown }).queryKey)
const written = () => configWrites().map((w) => w['config_key'])

const openButton = () => screen.findByRole('button', { name: 'Copy from 2025…' })
const copyButton = () => screen.findByRole('button', { name: /^Copy \d+ Values?$/ })
const tick = (name: RegExp) => screen.getByRole('checkbox', { name })
const FEES = /Last year.s fees/

async function open() {
  const user = userEvent.setup()
  const shown = renderSeasonSetup()
  await user.click(await openButton())
  return { user, ...shown }
}
async function openDetails() {
  const opened = await open()
  await opened.user.click(await screen.findByRole('button', { name: /See each value/ }))
  return opened
}

beforeEach(() => {
  vi.mocked(toast.error).mockReset()
  vi.mocked(toast.success).mockReset()
  resetBackend()
  backend.sessions = SESSIONS
  backend.config = [...DATES, ...GRADES, ...GOALS]
  facts()
  mapLoaded()
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')))
})

it('draws each value in a list with air: grey heads, no line between columns', async () => {
  await openDetails()
  const tables = await screen.findAllByRole('table')
  expect(tables.length).toBeGreaterThan(1)
  for (const table of tables) {
    expect(shapeOfTable(table)).toEqual(AIRY_LIST_SHAPE)
    expect(unlevelRows(table)).toEqual([])
  }
})

describe('the Copy button', () => {
  const nothingToOffer = async () => {
    renderSeasonSetup()
    await screen.findByRole('heading', { name: 'Season 2026' })
    await waitFor(() =>
      expect(getFullList).toHaveBeenCalledWith(
        'config',
        expect.objectContaining({ filter: 'category = "budget" && subcategory = "2025"' })
      )
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByRole('button', { name: /Copy from/ })).toBeNull()
  }

  it('is not there when last year has no sessions', async () => {
    backend.sessions = SESSIONS.filter((s) => s.year === 2026)
    await nothingToOffer()
  })

  it('is not there when last year has nothing set', async () => {
    backend.config = []
    facts({ previous: [factsPrice(1001)] })
    await nothingToOffer()
  })

  it('is there when last year has something set', async () => {
    renderSeasonSetup()
    expect(await openButton()).toBeEnabled()
  })

  it('is off, and says why, when this year has no sessions yet', async () => {
    backend.sessions = SESSIONS.filter((s) => s.year === 2025)
    renderSeasonSetup()
    expect(await openButton()).toBeDisabled()
    expect(screen.getByText(/No sessions found for 2026\. Run a sync/)).toBeInTheDocument()
  })

  // PERSON-RETIRE (OD-08 "the mix"): last year's sessions are a source to copy from, not a choice, so a retired one
  // still matches and still counts as something to copy.
  it('is there when last year’s only session has retired since', async () => {
    const retired_at = '2026-11-03 02:00:00.000Z'
    backend.sessions = [
      session(2025, 1001, 'Session 1', 'main', { retired_at }),
      session(2026, 1001, 'Session 1'),
    ]
    renderSeasonSetup()
    expect(await openButton()).toBeEnabled()
    for (const [collection, o] of getFullList.mock.calls as Array<[string, { filter: string }]>)
      if (collection === 'camp_sessions') expect(o.filter).not.toContain('retired_at')
  })
})

describe('the Copy panel', () => {
  it('ticks dates, grades and goals, leaves the fees unticked, and counts what is ticked', async () => {
    // Owner, 2026-12-21: fees start unticked, because they change most years.
    const { user } = await open()
    expect(await copyButton()).toHaveTextContent('Copy 6 Values')
    expect(tick(/Registration dates/)).toBeChecked()
    expect(tick(/Grades/)).toBeChecked()
    expect(tick(/Goals/)).toBeChecked()
    expect(tick(FEES)).not.toBeChecked()
    expect(screen.getByText('3, moved on one year')).toBeInTheDocument()
    expect(screen.getByText('2 sessions')).toBeInTheDocument()
    expect(screen.getByText('1 session')).toBeInTheDocument()
    expect(screen.getByText('2 sessions, at 2025 amounts')).toBeInTheDocument()
    await user.click(tick(FEES))
    expect(await copyButton()).toHaveTextContent('Copy 8 Values')
    await user.click(tick(/Registration dates/))
    expect(await copyButton()).toHaveTextContent('Copy 5 Values')
  })

  it('writes only the groups ticked', async () => {
    const { user } = await open()
    await copyButton()
    await user.click(tick(/Registration dates/))
    await user.click(tick(/Grades/))
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied 1 value from 2025'))
    expect(written()).toEqual(['session_1001'])
    expect(pricePuts()).toEqual([])
  })

  it('copies every ticked value, shows it on the card, and closes', async () => {
    const { user } = await open()
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied 6 values from 2025'))
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ config_key: 'priority_reg_date', value: '2025-11-10' })
    )
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    await waitFor(() => expect(screen.getByLabelText('Priority')).toHaveValue('2025-11-10'))
    expect(box('Session 1 Goal')).toHaveValue('150')
  })

  it('Cancel closes it and writes nothing', async () => {
    const { user } = await open()
    await copyButton()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(create).not.toHaveBeenCalled()
  })

  it('never wipes what staff have typed', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await user.type(await findBox('Session 1 Goal'), '99')
    await user.click(await openButton())
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(box('Session 1 Goal')).toHaveValue('99')
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
  })

  it('Limited at goes with the grades, and counts as a value', async () => {
    backend.config = [
      ...GRADES,
      configRow('session_availability', 2025, 'limited_threshold', 85, 'thr'),
    ]
    const { user } = await open()
    expect(await copyButton()).toHaveTextContent('Copy 3 Values')
    expect(screen.getByText('2 sessions, and Limited at')).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        category: 'session_availability',
        subcategory: '2026',
        config_key: 'limited_threshold',
        value: 85,
      })
    )
  })

  it('Limited at refused is named itself, not as grades', async () => {
    backend.config = [
      ...GRADES,
      configRow('session_availability', 2025, 'limited_threshold', 85, 'thr'),
    ]
    const works = create.getMockImplementation()
    create.mockImplementation((payload: { config_key: string }) =>
      payload.config_key === 'limited_threshold'
        ? Promise.reject(new Error('Not allowed.'))
        : (works?.(payload) as unknown)
    )
    const { user } = await open()
    await user.click(await copyButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Season 2026: Limited at not copied: Not allowed. Copied: grades.'
      )
    )
  })

  it('a value already set is left alone and said so', async () => {
    backend.config.push(configRow('registration', 2026, 'priority_reg_date', '2025-11-09'))
    const { user } = await open()
    expect(screen.getByText('2, moved on one year · 1 already set')).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(written()).not.toContain('priority_reg_date')
  })

  it('has nothing to copy when every value is set', async () => {
    backend.config.push(
      ...[...DATES, ...GRADES, ...GOALS].map((c) => ({
        ...c,
        id: `cur_${c.id}`,
        subcategory: '2026',
      }))
    )
    facts({ current: [factsPrice(1001, 3500), factsPrice(1002, 7000)] })
    await open()
    expect(await screen.findByRole('button', { name: 'Nothing to Copy' })).toBeDisabled()
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled()
    expect(screen.getAllByText('already set')).toHaveLength(4)
  })

  it('refreshes availability, the forecast and Today, after the server cache is clear', async () => {
    // Forecast answers also sit in the API's server-side cache: a refetch before the clear reads the stale body.
    let release: () => void = () => {}
    vi.mocked(globalThis.fetch).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = () => {
            resolve(new Response('{"cleared":1}'))
          }
        })
    )
    const { user, client } = await open()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await user.click(await copyButton())
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/metrics/cache/invalidate',
        expect.objectContaining({ method: 'POST' })
      )
    )
    // The forecast and Today sit under this prefix, and a copied date moves every other metrics read.
    expect(invalidatedKeys(spy)).not.toContainEqual(['metrics'])
    release()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    for (const key of [
      ['metrics'],
      queryKeys.sessionAvailabilityRoot(),
      queryKeys.populateConfigRoot(),
    ])
      expect(invalidatedKeys(spy)).toContainEqual(key)
  })

  it('still refreshes the forecast when the server cache clear fails', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValue(new Error('network down'))
    const { user, client } = await open()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await user.click(await copyButton())
    await waitFor(() => expect(invalidatedKeys(spy)).toContainEqual(['metrics']))
  })

  it('a write refused partway says so, and still refreshes what was written', async () => {
    const works = create.getMockImplementation()
    create.mockImplementation((payload: { category: string }) =>
      payload.category === 'budget'
        ? Promise.reject(new Error('Not allowed.'))
        : (works?.(payload) as unknown)
    )
    const { user } = await open()
    await user.click(await copyButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Season 2026: Goals not copied: Not allowed. Copied: registration dates, grades.'
      )
    )
    await waitFor(() => expect(screen.getByLabelText('Priority')).toHaveValue('2025-11-10'))
    // Open still, offering only what is left.
    expect(await copyButton()).toHaveTextContent('Copy 1 Value')
  })

  it("reads this year's config under the keys every writer refreshes", async () => {
    const { client } = renderSeasonSetup()
    await openButton()
    for (const category of ['registration', 'session_availability', 'budget'])
      expect(client.getQueryState(queryKeys.populateConfig(category, 2026, ''))).toBeDefined()
  })

  it('fills an empty record in place, never a second one', async () => {
    backend.config = [
      ...GRADES,
      ...GOALS,
      configRow('session_availability', 2026, '1001', range(null, null), 'cur_grade'),
      configRow('budget', 2026, 'session_1001', { session_fee: 3500 }, 'cur_goal'),
    ]
    const { user } = await open()
    await user.click(await copyButton())
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('cur_goal', {
        value: { session_fee: 3500, participant_goal: 150 },
      })
    )
    expect(update).toHaveBeenCalledWith('cur_grade', { value: range(3, 6) })
    expect(create.mock.calls.map((c) => (c[0] as { config_key: string }).config_key)).toEqual([
      '1002',
    ])
  })

  it("carries a teen-type session's grades and goal, and SCIT's", async () => {
    backend.sessions = [...SESSIONS, ...bothYears(4005, 'Winter Retreat', 'teen')]
    backend.config = [
      configRow('session_availability', 2025, '4005', range(9, 12)),
      configRow('session_availability', 2025, 'type_scit', range(11, 12)),
      configRow('budget', 2025, 'session_4005', { participant_goal: 40 }),
    ]
    const { user } = await open()
    await user.click(await copyButton())
    await waitFor(() => expect(create).toHaveBeenCalledTimes(3))
    expect(create).toHaveBeenCalledWith({
      category: 'session_availability',
      subcategory: '2026',
      config_key: 'type_scit',
      value: range(11, 12),
    })
    expect(written()).toEqual(['4005', 'type_scit', 'session_4005'])
  })

  it('carries the weekend and Bay Area goals too, onto the session that continues each', async () => {
    // kindred#3696. A cancelled weekend is not on the card, so it takes no goal.
    backend.sessions = [
      ...SESSIONS,
      session(2025, 4001, 'Try Camp Weekend', 'family'),
      session(2026, 4101, 'Prospective Families Weekend', 'family'),
      session(2025, 4002, 'Family Camp 2', 'family'),
      session(2026, 4002, 'Family Camp 2', 'family', { cancelled_at: MARKED_AT }),
      ...bothYears(4004, 'Bar Mitzvah Weekend', 'bmitzvah'),
      ...bothYears(4006, 'Hebrew 1 - Wednesdays at 4pm', 'hebrew'),
    ]
    mapLoaded([
      ...KEPT_IDS,
      { year: 2025, cm_id: 4001, type: 'family', key: 'prospective' },
      { year: 2026, cm_id: 4101, type: 'family', key: 'prospective' },
      ...[2025, 2026].flatMap((year) => [
        { year, cm_id: 4002, type: 'family' },
        { year, cm_id: 4004, type: 'bmitzvah' },
      ]),
    ])
    facts()
    backend.config = [
      configRow('budget', 2025, 'session_4001', { participant_goal: 80 }),
      configRow('budget', 2025, 'session_4002', { participant_goal: 90 }),
      configRow('budget', 2025, 'session_4004', { participant_goal: 16 }),
      configRow('budget', 2025, 'type_hebrew', { participant_goal: 20 }),
    ]
    const { user } = await openDetails()
    expect(screen.getByRole('cell', { name: 'Hebrew' })).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() => expect(create).toHaveBeenCalledTimes(3))
    expect(written()).toEqual(['session_4101', 'session_4004', 'type_hebrew'])
  })
})

// Adam, 2026-12-23: "set all the costs and grades, but aren't sure yet on capacity or the aid deadline".
describe('Max', () => {
  const CAPS = /^Max/
  const lastYear = (cap: number | null) =>
    configRow('session_availability', 2025, '1001', range(3, 6, cap))
  beforeEach(() => {
    backend.config = [lastYear(90), GRADES[1] as (typeof GRADES)[number]]
  })

  it('start unticked, on their own line, and grades alone leave the cap blank', async () => {
    const { user } = await open()
    expect(await copyButton()).toHaveTextContent('Copy 2 Values')
    expect(tick(CAPS)).not.toBeChecked()
    expect(tick(CAPS).closest('label')).toHaveTextContent('Max1 session')
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied 2 values from 2025'))
    expect(configWrites().map((w) => w['value'])).toEqual([range(3, 6), range(4, 8)])
    expect(box('Session 1 Max')).toHaveValue('')
  })

  it('ticked with the grades, go in the same row and count as a value each', async () => {
    const { user } = await open()
    await copyButton()
    await user.click(tick(CAPS))
    expect(await copyButton()).toHaveTextContent('Copy 3 Values')
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied 3 values from 2025'))
    expect(configWrites().map((w) => w['value'])).toEqual([range(3, 6, 90), range(4, 8)])
    await waitFor(() => expect(box('Session 1 Max')).toHaveValue('90'))
  })

  it('can come later, into a row that already has its grades', async () => {
    backend.config.push(
      configRow('session_availability', 2026, '1001', range(2, 5), 'cur'),
      configRow('session_availability', 2026, '1002', range(4, 8), 'cur2')
    )
    const { user } = await open()
    await waitFor(() => expect(tick(CAPS)).toBeEnabled())
    expect(tick(/^Grades/)).toBeDisabled()
    await user.click(tick(CAPS))
    await user.click(await copyButton())
    await waitFor(() => expect(update).toHaveBeenCalledWith('cur', { value: range(2, 5, 90) }))
    expect(create).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['grades and Max', [] as Array<ReturnType<typeof configRow>>],
    // The grades are there already, so only the Max is copied.
    [
      'Max',
      ['1001', '1002'].map((id) => configRow('session_availability', 2026, id, range(4, 8), id)),
    ],
  ])(
    'when the fees after them are refused, the message names what was copied: %s',
    async (copied, held) => {
      backend.config.push(...held)
      refusePut('/session-prices', 409, 'Round 1 has posted: session prices are locked.')
      const { user } = await open()
      await waitFor(() => expect(tick(CAPS)).toBeEnabled())
      await user.click(tick(CAPS))
      await user.click(tick(FEES))
      await user.click(await copyButton())
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          `Season 2026: Fees not copied: Round 1 has posted: session prices are locked. Copied: ${copied}.`
        )
      )
    }
  )

  it('have no line when last year has none', async () => {
    backend.config = [lastYear(null)]
    await open()
    await copyButton()
    expect(screen.queryByRole('checkbox', { name: CAPS })).toBeNull()
  })

  it('have their own part of See each value', async () => {
    await openDetails()
    expect(screen.getByRole('heading', { name: 'Max' })).toBeInTheDocument()
    expect(screen.getByText('Max: 90')).toBeInTheDocument()
    expect(screen.getByText('Grades 3–6')).toBeInTheDocument()
  })
})

// The save refuses a Max below its goal (#2942), so a copy leaves such a pair out and says which.
describe('a Max below the goal', () => {
  const max = (year: number, n: number, id?: string) =>
    configRow('session_availability', year, '1001', range(null, null, n), id)
  const goal = (year: number, n: number, id?: string) =>
    configRow('budget', year, 'session_1001', { participant_goal: n }, id)

  it("last year's Max under this year's goal is left out, and named", async () => {
    backend.config = [max(2025, 90), goal(2026, 100, 'now')]
    await open()
    await copyButton()
    expect(tick(/^Max/)).toBeDisabled()
    expect(screen.getByText("Session 1: Max 90 is below this year's goal, 100")).toBeInTheDocument()
  })

  it("last year's goal over this year's Max is left out, and the rest still copies", async () => {
    backend.config = [
      max(2026, 120, 'now'),
      goal(2025, 150),
      configRow('budget', 2025, 'session_1002', { participant_goal: 40 }),
    ]
    const { user } = await open()
    await copyButton()
    expect(
      screen.getByText("Session 1: goal 150 is above this year's Max, 120")
    ).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied 1 value from 2025'))
    expect(written()).toEqual(['session_1002'])
  })

  it("last year's goal over a cabin's Max of 0 is left out, and a session's 0 is a blank", async () => {
    const ag = (year: number) => session(year, 2001, 'AG Session 2', 'ag', { parent_id: 1002 })
    backend.sessions = [...SESSIONS, ag(2025), ag(2026)]
    backend.config = [
      max(2026, 0, 'now'),
      goal(2025, 150),
      configRow('session_availability', 2026, '2001', range(null, null, 0), 'cabin'),
      configRow('budget', 2025, 'session_2001', { participant_goal: 8 }),
    ]
    const { user } = await open()
    await copyButton()
    expect(screen.getByText(/goal 8 is above this year's Max, 0/)).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied 1 value from 2025'))
    expect(written()).toEqual(['session_1001'])
  })

  it("a session's Max of 0 is a blank: this year's takes last year's, and last year's is not copied", async () => {
    const own = (year: number, key: string, n: number, id?: string) =>
      configRow('session_availability', year, key, range(null, null, n), id)
    backend.config = [
      own(2026, '1001', 0, 'now'),
      own(2025, '1001', 90),
      own(2025, '1002', 0),
      configRow('budget', 2026, 'session_1002', { participant_goal: 40 }),
    ]
    const { user } = await open()
    await waitFor(() => expect(tick(/^Max/)).toBeEnabled())
    expect(tick(/^Max/).closest('label')).toHaveTextContent('Max1 session')
    expect(screen.queryByText(/below this year's goal/)).toBeNull()
    await user.click(tick(/^Max/))
    await user.click(await copyButton())
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('now', { value: range(null, null, 90) })
    )
    expect(create).not.toHaveBeenCalled()
  })

  it('a pair last year held that way copies its goal and leaves the Max', async () => {
    backend.config = [max(2025, 90), goal(2025, 100)]
    const { user } = await open()
    await copyButton()
    await user.click(tick(/^Goals/))
    await user.click(tick(/^Max/))
    // Without the goal the Max is fine
    expect(await copyButton()).toHaveTextContent('Copy 1 Value')
    await user.click(tick(/^Goals/))
    expect(tick(/^Max/)).toBeDisabled()
    await user.click(await copyButton())
    await waitFor(() => expect(written()).toEqual(['session_1001']))
  })

  it('names a left-out Max only once the Maxes are ticked, while others can still copy', async () => {
    backend.config = [
      max(2025, 90),
      configRow('session_availability', 2025, '1002', range(null, null, 60)),
      goal(2026, 100, 'now'),
    ]
    const { user } = await open()
    await waitFor(() => expect(tick(/^Max/)).toBeEnabled())
    expect(screen.queryByText(/Not copied/)).toBeNull()
    await user.click(tick(/^Max/))
    expect(screen.getByText("Session 1: Max 90 is below this year's goal, 100")).toBeInTheDocument()
  })
})

describe('what someone else saves while the panel is open', () => {
  it('stays: a cap goes in beside the grades saved since, not over them', async () => {
    backend.config = [
      configRow('session_availability', 2025, '1001', range(3, 6, 90)),
      configRow('session_availability', 2026, '1001', range(2, 5), 'cur'),
    ]
    const { user } = await open()
    await waitFor(() => expect(tick(/^Max/)).toBeEnabled())
    await user.click(tick(/^Max/))
    backend.config = backend.config.map((c) =>
      c['id'] === 'cur' ? { ...c, value: range(3, 6) } : c
    )
    await user.click(await copyButton())
    await waitFor(() => expect(update).toHaveBeenCalledWith('cur', { value: range(3, 6, 90) }))
  })

  it('stays: a date, grades, a goal and a fee set since are not written again', async () => {
    const { user } = await open()
    await copyButton()
    await user.click(tick(FEES))
    backend.config.push(
      configRow('registration', 2026, 'priority_reg_date', '2025-11-09'),
      configRow('session_availability', 2026, '1001', range(2, 5)),
      configRow('budget', 2026, 'session_1001', { participant_goal: 99 })
    )
    facts({ current: [factsPrice(1001, 3500)] })
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied 4 values from 2025'))
    expect(written()).toEqual(['early_reg_date', 'open_reg_date', '1002'])
    expect(pricePuts()).toEqual([[{ cm_id: 1002, price: 6800, ...NO_RATES }]])
  })

  it('and the check reads the season copied into, even when staff switch seasons meanwhile', async () => {
    backend.config = [
      configRow('session_availability', 2025, '1001', range(3, 6)),
      configRow('session_availability', 2026, '1001', range(null, null), 'row2026'),
      configRow('session_availability', 2027, '1001', range(null, null), 'row2027'),
    ]
    backend.sessions = [...SESSIONS, session(2027, 1001, 'Session 1')]
    const { user, showYear } = await open()
    // 2027 is loaded already, so it could answer in 2026's place.
    showYear(2027)
    await screen.findByRole('button', { name: 'Copy from 2026…' })
    await findBox('Session 1 Goal')
    showYear(2026)
    await copyButton()
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const read = getFullList.getMockImplementation()
    getFullList.mockImplementation(async (...args: unknown[]) => {
      await held
      return read?.(...args) as unknown
    })
    await user.click(await copyButton())
    showYear(2027)
    release()
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(update.mock.calls.map((c) => c[0] as string)).toEqual(['row2026'])
  })

  it('and the fees, which go last, land in the season copied into too', async () => {
    backend.sessions = [...SESSIONS, session(2027, 1001, 'Session 1')]
    const { user, showYear } = await open()
    await copyButton()
    await user.click(tick(FEES))
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const write = create.getMockImplementation()
    create.mockImplementation(async (...args: unknown[]) => {
      await held
      return write?.(...args) as unknown
    })
    await user.click(await copyButton())
    await waitFor(() => expect(create).toHaveBeenCalled())
    showYear(2027)
    await screen.findByRole('heading', { name: 'Season 2027' })
    release()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(putPaths()).toEqual(['2026/session-prices'])
    expect(backend.facts[2027]?.prices ?? []).toEqual([])
  })

  it('a failed check writes nothing, and says why', async () => {
    const { user } = await open()
    await copyButton()
    getFullList.mockRejectedValue(new Error('timeout'))
    await user.click(await copyButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Season 2026: Failed to copy: timeout')
    )
    expect(configWrites()).toEqual([])
  })
})

describe('the aid deadline', () => {
  it('is said not to be copied, when last year has one', async () => {
    facts()
    const last = backend.facts[2025]
    if (last !== undefined) last.application_deadline = '2025-02-01'
    const { user } = await open()
    expect(screen.getByText('3, moved on one year · aid deadline not copied')).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(backend.facts[2026]?.application_deadline).toBeNull()
  })
})

describe('See each value', () => {
  const table = (name: string) =>
    within(screen.getByRole('heading', { name }).parentElement ?? document.body)

  it('lists the dates moved on one year, the grades and the goals', async () => {
    await openDetails()
    expect(table('Registration dates').getByText('2025-11-10')).toBeInTheDocument()
    expect(table('Grades').getByText('Grades 3–6')).toBeInTheDocument()
    expect(table('Goals').getByText('Goal: 150')).toBeInTheDocument()
    expect(table("Last year's fees").getByText('$3,400')).toBeInTheDocument()
  })

  it('marks a value already set, and one whose record holds nothing as new', async () => {
    backend.config.push(
      configRow('registration', 2026, 'priority_reg_date', '2025-11-09'),
      configRow('session_availability', 2026, '1001', range(null, null)),
      configRow('session_availability', 2026, '1002', range(null, null))
    )
    await openDetails()
    expect(table('Registration dates').getByText('already set')).toBeInTheDocument()
    expect(table('Grades').getAllByText('new')).toHaveLength(2)
  })

  const renamed = (name: string) => {
    backend.sessions = [session(2025, 9100005, 'Session C'), session(2026, 9100004, name)]
    backend.config = [configRow('session_availability', 2025, '9100005', range(2, 5))]
    facts({ previous: [], current: [] })
  }

  it("pairs a renamed session through its lineage, with its old name on the row's second line", async () => {
    // Owner pick B: the "(was …)" name sits on a smaller muted line, so a long old name never widens the column.
    renamed('Session C2')
    mapLoaded([
      { year: 2026, cm_id: 9100004, key: 'SUM:C' },
      { year: 2025, cm_id: 9100005, key: 'SUM:C' },
    ])
    await openDetails()
    const alias = screen.getByText('(was Session C)')
    expect(alias.tagName).toBe('DIV')
    expect(alias).toHaveClass('text-muted-foreground', 'text-xs', 'font-normal')
    expect(alias.closest('td')?.firstChild?.textContent).toBe('Session C2')
    expect(screen.getByText('alias')).toBeInTheDocument()
  })

  it('does not pair a new id with last year by name', async () => {
    renamed('Session C')
    mapLoaded([
      { year: 2026, cm_id: 9100004 },
      { year: 2025, cm_id: 9100005 },
    ])
    await open()
    expect(await screen.findByText('Not matched to a 2025 session: Session C')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nothing to Copy' })).toBeDisabled()
  })
})

describe('matching sessions with last year', () => {
  // The card leaves both out, so neither may push this one to its full name here and not there (#2790)
  it('names a weekend as the card does beside a retired one and a placeholder of the same number', async () => {
    const weekend = (cm_id: number, theme: string, extra = {}) =>
      session(2026, cm_id, `Family Camp 9: ${theme}`, 'family', extra)
    backend.sessions = [
      ...SESSIONS,
      weekend(9003, 'Winter Weekend'),
      weekend(9004, 'Harvest Weekend', { retired_at: '2026-11-03 02:00:00.000Z' }),
      weekend(9005, 'Spring Weekend'),
    ]
    facts({ current: [factsPrice(9005, null, { placeholder: true })] })
    await open()
    expect(
      await screen.findByText('Not matched to a 2025 session: Family Camp 9')
    ).toBeInTheDocument()
  })

  it('names each session that matches none, a Family Camp weekend too', async () => {
    backend.sessions = [
      ...SESSIONS,
      session(2026, 9001, 'Brand New Session'),
      session(2026, 9002, 'Quest Extended', 'quest'),
      session(2026, 9003, 'Family Camp 9: Winter Weekend', 'family'),
    ]
    await open()
    expect(
      await screen.findByText(
        'Not matched to a 2025 session: Brand New Session, Quest Extended, Family Camp 9'
      )
    ).toBeInTheDocument()
  })

  it('waits for the lineage map', async () => {
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as Lineages)
    await open()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByText(/Loading last year/)).toBeInTheDocument()
  })

  it('says the lineage map failed, with Try again, instead of an empty list', async () => {
    const refetch = vi.fn()
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('timeout'),
      refetch,
    } as unknown as Lineages)
    const { user } = await open()
    const failed = screen.getByText(/Failed to load session pairing data: timeout/)
    // The panel's own card draws the box, so the failed panel inside it has none of its own.
    expect(failed.closest('[data-kit-state="error"]')).not.toHaveClass('border')
    expect(screen.queryByRole('checkbox')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})

describe("last year's fees, once ticked", () => {
  const copyFees = async () => {
    const { user } = await open()
    await copyButton()
    await user.click(tick(FEES))
    await user.click(await copyButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
  }

  it('go through the prices endpoint, never into config rows', async () => {
    await copyFees()
    expect(pricePuts()).toEqual([
      [
        { cm_id: 1001, price: 3400, ...NO_RATES },
        { cm_id: 1002, price: 6800, ...NO_RATES },
      ],
    ])
    const goal = configWrites().find((w) => w['category'] === 'budget')
    expect(goal?.['value']).toEqual({ participant_goal: 150 })
    expect(JSON.stringify(configWrites())).not.toContain('session_fee')
  })

  it('a refused fee leaves the rest saved, and says why and what was copied', async () => {
    refusePut('/session-prices', 409, 'Round 1 has posted: session prices are locked.')
    const { user } = await open()
    await copyButton()
    await user.click(tick(FEES))
    await user.click(await copyButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Season 2026: Fees not copied: Round 1 has posted: session prices are locked. Copied: registration dates, grades, goals.'
      )
    )
    expect(written()).toContain('session_1001')
  })

  it('cannot be ticked in a locked season, which says why', async () => {
    facts({ locked: true })
    const { user } = await open()
    await copyButton()
    expect(tick(FEES)).toBeDisabled()
    expect(screen.getByText('locked: Round 1 has posted')).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(pricePuts()).toEqual([])
  })

  it("take each session type's shape, and skip a cancelled or hidden target", async () => {
    // Scan decision 4 (owner, approved): an id CampMinder reused for a session of another type carries no fee.
    backend.sessions = [
      ...SESSIONS,
      ...bothYears(4001, 'Family Weekend 1', 'family'),
      ...bothYears(4002, 'Family Weekend 2', 'family'),
      ...bothYears(4003, 'Adult Weekend', 'adult'),
      ...bothYears(4004, 'Bar Mitzvah Weekend', 'bmitzvah'),
      ...bothYears(4005, 'Winter Retreat', 'teen'),
      session(2025, 4007, 'Cancelled Weekend', 'adult'),
      session(2026, 4007, 'Cancelled Weekend', 'adult', { cancelled_at: MARKED_AT }),
      ...bothYears(4008, 'Visitor Holder', 'other'),
      session(2025, 4009, 'Reused Id', 'adult'),
      session(2026, 4009, 'Reused Id', 'bmitzvah'),
    ]
    facts({
      previous: [
        ...LAST_FEES,
        factsPrice(4001, null, rates(450, 120)),
        // A price on a family session cannot be carried (the server takes rates there): skipped.
        factsPrice(4002, 999),
        factsPrice(4003, 300),
        factsPrice(4004, 300),
        factsPrice(4005, 700),
        ...[4007, 4008, 4009].map((id) => factsPrice(id, 310)),
      ],
      current: [factsPrice(4008, null, { placeholder: true })],
    })
    await copyFees()
    expect(pricePuts()[0]).toEqual([
      { cm_id: 1001, price: 3400, ...NO_RATES },
      { cm_id: 1002, price: 6800, ...NO_RATES },
      { cm_id: 4001, price: null, ...rates(450, 120) },
      { cm_id: 4003, price: 300, ...NO_RATES },
      { cm_id: 4004, price: 300, ...NO_RATES },
      { cm_id: 4005, price: 700, ...NO_RATES },
    ])
  })

  // Only the mark "cancelled" takes a session out of the copy (#4126), not a list an older version of the aid rules holds.
  it('reach a session, goal included, that an older version of the aid rules called not running', async () => {
    backend.sessions = [...SESSIONS, ...bothYears(4003, 'Adult Weekend', 'adult')]
    backend.config.push(configRow('budget', 2025, 'session_4003', { participant_goal: 40 }))
    facts({
      previous: [...LAST_FEES, factsPrice(4003, 300)],
      current: [factsPrice(4003, null, { not_running: true } as Partial<FactsPrice>)],
    })
    await copyFees()
    expect(pricePuts()[0]).toContainEqual({ cm_id: 4003, price: 300, ...NO_RATES })
    expect(written()).toContain('session_4003')
  })

  it('reach a session marked cancelled that shares its fee with one that runs', async () => {
    const marked = (cm_id: number, type: string, extra: Record<string, unknown> = {}) =>
      session(2026, cm_id, `Marked ${String(cm_id)}`, type, { cancelled_at: MARKED_AT, ...extra })
    backend.sessions = [
      ...SESSIONS,
      ...bothYears(5001, 'Counselor Training', 'scit'),
      ...bothYears(7001, 'B*Mitzvah Year 1', 'bmitzvah'),
      ...bothYears(7002, 'B*Mitzvah Year 2', 'bmitzvah'),
      ...bothYears(8001, 'Leadership', 'tli'),
      marked(5002, 'scit'),
      marked(5003, 'scit', { start_date: '2026-10-01', end_date: '2026-10-03' }), // its own fee
      marked(7003, 'bmitzvah'),
      marked(8002, 'tli'), // nothing is copied to its program
      marked(1009, 'main'),
    ]
    facts({
      previous: [
        ...LAST_FEES,
        factsPrice(5001, 1500),
        factsPrice(7001, 900),
        factsPrice(7002, 900),
        factsPrice(8001, 2000),
      ],
      current: [factsPrice(5002, 1400), factsPrice(7001, 950), factsPrice(8001, 2100)],
    })
    await copyFees()
    const sent = (pricePuts()[0] ?? []).toSorted((a, b) => Number(a.cm_id) - Number(b.cm_id))
    expect(sent.map((p) => [p.cm_id, p.price])).toEqual([
      [1001, 3400],
      [1002, 6800],
      [5001, 1500],
      [5002, 1500],
      // Nothing for B*Mitzvah: its box shows this year's fee. The next Save gives that to 7002 and 7003.
    ])
    expect(document.body.textContent).not.toContain('Marked')
  })

  it('the panel says a set fee changes only on a cancelled session that shares it', async () => {
    await open()
    expect(
      await screen.findByText(
        "Fills blanks only. Nothing already set for 2026 changes, except a cancelled session's shared fee."
      )
    ).toBeVisible()
  })

  // The server refuses cents, and one refused fee refuses the whole PUT: every other copied fee would be lost.
  it('leave a session marked cancelled alone when the fee it shares has cents', async () => {
    backend.sessions = [
      ...SESSIONS,
      ...bothYears(7001, 'B*Mitzvah Year 1', 'bmitzvah'),
      ...bothYears(7002, 'B*Mitzvah Year 2', 'bmitzvah'),
      session(2026, 7003, 'B*Mitzvah Year 3', 'bmitzvah', { cancelled_at: MARKED_AT }),
    ]
    facts({
      previous: [...LAST_FEES, factsPrice(7002, 900)],
      current: [factsPrice(7001, 950.5)],
    })
    await copyFees()
    expect(pricePuts()[0]?.map((p) => [p.cm_id, p.price])).toEqual([
      [1001, 3400],
      [1002, 6800],
    ])
  })

  it("give a session marked cancelled the whole-dollar fee copied into its empty box, never last year's cents", async () => {
    backend.sessions = [
      ...SESSIONS,
      ...bothYears(7001, 'B*Mitzvah Year 1', 'bmitzvah'),
      ...bothYears(7002, 'B*Mitzvah Year 2', 'bmitzvah'),
      session(2026, 7003, 'B*Mitzvah Year 3', 'bmitzvah', { cancelled_at: MARKED_AT }),
    ]
    facts({ previous: [...LAST_FEES, factsPrice(7001, 900.5), factsPrice(7002, 900)] })
    await copyFees()
    expect(pricePuts()[0]?.map((p) => [p.cm_id, p.price])).toEqual([
      [1001, 3400],
      [1002, 6800],
      [7002, 900],
      [7003, 900],
    ])
  })

  // SCIT, TLI and B*Mitzvah each have one fee box for all their sessions. What it shows is what Copy reads: a session
  // with no fee yet, behind a box with this year's, took last year's, and if it came first the next Save spread it.
  describe('behind one shared box', () => {
    const shared = (type: string, name: string) => {
      const on = (year: number, cm_id: number, day: string) =>
        session(year, cm_id, `${name} ${String(cm_id)}`, type, {
          start_date: `${String(year)}-06-${day}`,
        })
      backend.sessions = [
        ...SESSIONS,
        ...[2025, 2026].flatMap((year) => [on(year, 6001, '10'), on(year, 6002, '12')]),
      ]
    }
    const LAST = [...LAST_FEES, factsPrice(6001, 900), factsPrice(6002, 900)]
    const sent = (put: number) => pricePuts()[put]?.map((p) => [p.cm_id, p.price])

    it.each([
      ['scit', 'SCIT Fee'],
      ['tli', 'TLI Fee'],
      ['bmitzvah', /^B\*Mitzvah Fee$/],
    ])("%s: this year's fee stays when the first session has none yet", async (type, feeBox) => {
      shared(type, 'Program')
      facts({ previous: LAST, current: [factsPrice(6002, 950)] })
      await copyFees()
      expect(sent(0)).toEqual([
        [1001, 3400],
        [1002, 6800],
      ])
      expect(await findBox(feeBox)).toHaveValue('950')
      // The card's own Save then gives the session without a fee this year's.
      await userEvent.click(await screen.findByRole('button', { name: 'Save' }))
      await waitFor(() => expect(pricePuts()).toHaveLength(2))
      expect(sent(1)).toEqual([[6001, 950]])
    })

    it('counts every session of a filled box as already set', async () => {
      shared('bmitzvah', 'Program')
      facts({ previous: LAST, current: [factsPrice(6002, 950)] })
      const { user } = await openDetails()
      expect(screen.getByText('2 sessions, at 2025 amounts · 2 already set')).toBeInTheDocument()
      await user.click(tick(FEES))
      const row = screen.getByRole('cell', { name: 'Program 6001' }).closest('tr') as HTMLElement
      expect(within(row).getByText('already set')).toBeInTheDocument()
    })

    it("does not list last year's cents for a session whose box is filled", async () => {
      shared('bmitzvah', 'Program')
      facts({
        previous: [...LAST_FEES, factsPrice(6001, 900.5)],
        current: [factsPrice(6002, 950)],
      })
      const { user } = await open()
      await copyButton()
      await user.click(tick(FEES))
      expect(screen.queryByText(/had cents/)).toBeNull()
    })

    it('fills every session when the box has no fee', async () => {
      shared('tli', 'Program')
      facts({ previous: LAST })
      await copyFees()
      expect(sent(0)).toEqual([
        [1001, 3400],
        [1002, 6800],
        [6001, 900],
        [6002, 900],
      ])
    })

    it('a SCIT session outside the summer has its own box, so the shared one does not stop it', async () => {
      shared('scit', 'Program')
      const fall = (year: number) =>
        session(year, 6003, 'Program 6003', 'scit', {
          start_date: `${String(year)}-10-01`,
          end_date: `${String(year)}-10-03`,
        })
      backend.sessions = [...backend.sessions, fall(2025), fall(2026)]
      facts({ previous: [...LAST, factsPrice(6003, 200)], current: [factsPrice(6002, 950)] })
      await copyFees()
      expect(sent(0)).toEqual([
        [1001, 3400],
        [1002, 6800],
        [6003, 200],
      ])
    })
  })

  it("follow a renamed weekend's lineage, never a name", async () => {
    backend.sessions = [
      ...SESSIONS,
      session(2025, 4101, 'Family Weekend 1', 'family'),
      session(2025, 4102, 'Family Weekend 2', 'family'),
      session(2026, 4201, 'Family Weekend One', 'family'),
      session(2026, 4202, 'Family Weekend 2', 'family'),
    ]
    mapLoaded([
      ...KEPT_IDS,
      { year: 2025, cm_id: 4101, key: 'FC:1' },
      { year: 2026, cm_id: 4201, key: 'FC:1' },
      // Same name, new id, no lineage row: a new session, so no fee carries.
      { year: 2025, cm_id: 4102, type: 'family' },
      { year: 2026, cm_id: 4202, type: 'family' },
    ])
    facts({
      previous: [
        ...LAST_FEES,
        factsPrice(4101, null, rates(450, 120)),
        factsPrice(4102, null, rates(460, 130)),
      ],
    })
    await copyFees()
    expect(pricePuts()[0]?.map((p) => [p.cm_id, p.family_rate_standard])).toEqual([
      [1001, null],
      [1002, null],
      [4201, 450],
    ])
  })

  it('never cross an id the lineage map files under two different sessions', async () => {
    // Scan decision 4 on the prices PR: CampMinder reused the id for another kind of session.
    backend.sessions = [
      ...SESSIONS,
      session(2025, 4009, 'Reused Id', 'teen'),
      session(2026, 4009, 'Reused Id', 'bmitzvah'),
    ]
    mapLoaded([
      ...KEPT_IDS,
      { year: 2025, cm_id: 4009, type: 'teen' },
      { year: 2026, cm_id: 4009, type: 'bmitzvah' },
    ])
    facts({ previous: [...LAST_FEES, factsPrice(4009, 700)] })
    await copyFees()
    expect(pricePuts()[0]?.map((p) => p.cm_id)).toEqual([1001, 1002])
  })

  it('never go to an AG session, kept id or new: its fee is its parent’s', async () => {
    const ag = (year: number, id: number) =>
      session(year, id, `AG Cabin ${String(id)}`, 'ag', { parent_id: 1002 })
    backend.sessions = [...SESSIONS, ag(2025, 2001), ag(2026, 2001), ag(2026, 2002)]
    facts({ previous: [...LAST_FEES, factsPrice(2001, 6800, { inherits_from: 1002 })] })
    await copyFees()
    expect(pricePuts()[0]?.map((p) => p.cm_id)).toEqual([1001, 1002])
  })

  it('leave out a half-filled Family Camp fee, say why, and carry the rest', async () => {
    backend.sessions = [
      ...SESSIONS,
      ...bothYears(4001, 'Family Weekend 1', 'family'),
      ...bothYears(4002, 'Family Weekend 2', 'family'),
    ]
    facts({
      previous: [
        ...LAST_FEES,
        factsPrice(4001, null, rates(450, 120)),
        factsPrice(4002, null, rates(450, null)),
      ],
    })
    const { user } = await open()
    await copyButton()
    const why = /Family Weekend 2: last year had a fee but no infant fee; Family Camp needs both/
    expect(screen.queryByText(why)).toBeNull()
    await user.click(tick(FEES))
    expect(screen.getByText(/not copied/i)).toBeInTheDocument()
    expect(screen.getByText(why)).toBeInTheDocument()
    await user.click(await copyButton())
    await waitFor(() => expect(pricePuts()[0]?.map((p) => p.cm_id)).toEqual([1001, 1002, 4001]))
  })

  it('leave out a fee with cents, say why, and carry the rest', async () => {
    facts({ previous: [factsPrice(1001, 3400), factsPrice(1002, 6800.5)] })
    const { user } = await open()
    await copyButton()
    await user.click(tick(FEES))
    expect(screen.getByText('Not copied, set these fees yourself:')).toBeVisible()
    expect(
      screen.getByText("Session 2: last year's fee had cents; fees are whole dollars")
    ).toBeVisible()
    await user.click(await copyButton())
    await waitFor(() =>
      expect(pricePuts()[0]?.map((p) => [p.cm_id, p.price])).toEqual([[1001, 3400]])
    )
  })

  it('names a half-filled fee even when there is no other fee to tick', async () => {
    backend.sessions = [...SESSIONS, ...bothYears(4002, 'Family Weekend 2', 'family')]
    facts({ previous: [factsPrice(4002, null, rates(450, null))] })
    await open()
    await copyButton()
    expect(tick(FEES)).toBeDisabled()
    expect(screen.getByText('none to copy')).toBeInTheDocument()
    expect(
      screen.getByText(/Family Weekend 2: last year had a fee but no infant fee/)
    ).toBeVisible()
  })

  it("a copied weekend writes nothing for its Adult Reg, which pays the weekend's fee", async () => {
    const reg = { parent_id: 4001 }
    backend.sessions = [
      ...SESSIONS,
      ...bothYears(4001, 'Family Weekend 1', 'family'),
      ...bothYears(4101, 'Adult Reg: Family Weekend 1', 'family_adult', reg),
      session(2026, 4102, 'Adult Reg: Family Weekend 1 (new)', 'family_adult', reg),
      // Its weekend is not in CampMinder, so it takes a fee like any other session.
      ...bothYears(4103, 'Adult Reg: Family Weekend 9', 'family_adult'),
    ]
    facts({
      previous: [
        ...LAST_FEES,
        factsPrice(4001, null, rates(450, 120)),
        factsPrice(4101, 450, { inherits_from: 4001 }),
        factsPrice(4103, 300),
      ],
      current: [4101, 4102].map((id) => factsPrice(id, null, { inherits_from: 4001 })),
    })
    const { user } = await open()
    await copyButton()
    expect(screen.getByText('4 sessions, at 2025 amounts')).toBeInTheDocument()
    expect(screen.queryByText(/Not matched/)).toBeNull()
    await user.click(tick(FEES))
    await user.click(await copyButton())
    await waitFor(() =>
      expect(pricePuts()[0]?.slice(2)).toEqual([
        { cm_id: 4001, price: null, ...rates(450, 120) },
        { cm_id: 4103, price: 300, ...NO_RATES },
      ])
    )
  })
})
