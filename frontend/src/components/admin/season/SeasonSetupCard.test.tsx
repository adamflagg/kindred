/** What the one card adds: edits that outlast a refetch, fees by length, one box for many sessions, one Save. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import toast from 'react-hot-toast'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  box,
  findBox,
  noSaveButton,
  renderSeasonSetup,
  retype,
  saveButton,
} from '../../../test/renderSeasonSetup'
import {
  backend,
  configRow,
  configWrites,
  create,
  factsPrice,
  fetchWithAuth,
  MARKED_AT,
  pricePuts,
  putPaths,
  refusePut,
  resetBackend,
  update,
  type FactsPrice,
} from '../../../test/seasonSetupBackend'
import { storeSessionNames } from '../../../test/sessionNames'
import { queryKeys } from '../../../utils/queryKeys'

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
  start: string,
  end: string,
  parent_id: number | null = null,
  year = 2027
) => ({ cm_id, name, session_type, start_date: start, end_date: end, year, parent_id })
const SESSIONS = [
  session(1002, 'Session 2', 'main', '2027-06-14', '2027-06-26'),
  session(1003, 'Session 2a', 'embedded', '2027-06-14', '2027-06-22'),
  session(1004, 'Session 3', 'main', '2027-07-01', '2027-07-20'),
  session(3001, 'Pine and Creek Quest', 'quest', '2027-06-14', '2027-06-26'),
  session(4001, 'Family Camp 1: Spring Weekend', 'family', '2027-05-28', '2027-05-31'),
  session(4002, 'Family Camp 2', 'family', '2027-08-20', '2027-08-23'),
  session(4101, 'Adult Reg: Family Camp 1', 'family_adult', '2027-05-28', '2027-05-31', 4001),
  session(7001, 'B*Mitzvah Year 1 East Bay', 'bmitzvah', '2026-09-10', '2027-05-01'),
  session(7002, 'B*Mitzvah Year 2 East Bay', 'bmitzvah', '2026-09-11', '2027-05-01'),
  session(1002, 'Session 2', 'main', '2026-06-14', '2026-06-26', null, 2026),
]
const rates = (family_rate_standard: number, family_rate_infant: number) => ({
  family_rate_standard,
  family_rate_infant,
})
const facts = (prices: FactsPrice[] = [], locked = false) => {
  // The server names the weekend whose fee an Adult Reg pays.
  const adultReg = factsPrice(4101, null, { inherits_from: 4001 })
  backend.facts[2027] = { application_deadline: null, locked, prices: [adultReg, ...prices] }
}
const rowOf = (key: string) =>
  within(document.querySelector<HTMLElement>(`[data-row="${key}"]`) ?? document.createElement('i'))
const sent = () =>
  pricePuts().map((p) => p.map((r) => [r.cm_id, r.price ?? r.family_rate_standard ?? null]))

beforeEach(() => {
  vi.mocked(toast.error).mockReset()
  vi.mocked(toast.success).mockReset()
  resetBackend()
  backend.sessions = SESSIONS
  facts()
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')))
})

describe('fees by length', () => {
  it('fills the same length in the same section, says from where, counts them and saves them', async () => {
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Fee'), '4000')
    expect(box('Session 2a Fee')).toHaveValue('4,000')
    expect(box('Session 2a Fee')).toHaveClass('text-primary')
    expect(rowOf('session_1003').getByText('filled from Session 2')).toBeInTheDocument()
    expect(box('Session 3 Fee')).toHaveValue('')
    expect(box('Pine and Creek Quest Fee')).toHaveValue('')
    expect(screen.getByText('2 changes not saved')).toBeInTheDocument()
    await user.click(saveButton())
    await waitFor(() =>
      expect(sent()).toEqual([
        [
          [1002, 4000],
          [1003, 4000],
        ],
      ])
    )
    // Saved, it is a fee like any other.
    await waitFor(() => expect(noSaveButton()).toBe(true))
    expect(screen.queryByText(/filled from/)).toBeNull()
    expect(box('Session 2a Fee')).not.toHaveClass('text-primary')
  })

  it('clearing the source clears what it filled', async () => {
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Fee'), '4000')
    await user.clear(box('Session 2 Fee'))
    expect(box('Session 2a Fee')).toHaveValue('')
    expect(noSaveButton()).toBe(true)
  })

  it('fills both Family Camp fees by nights, and says a half-typed pair is short on its own row only', async () => {
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Family Camp 1 Fee'), '500')
    const short = 'Family Camp needs a fee and an infant fee, or neither'
    expect(rowOf('session_4001').getByText(short)).toBeInTheDocument()
    expect(rowOf('session_4002').queryByText(short)).toBeNull()
    await user.type(box('Family Camp 1 Infant fee'), '75')
    expect(box('Family Camp 2 Fee')).toHaveValue('500')
    expect(box('Family Camp 2 Infant fee')).toHaveValue('75')
    expect(saveButton()).toBeEnabled()
  })
})

describe('typing over a filled fee', () => {
  it('changes only that box, and the first one typed in keeps leading the rest', async () => {
    backend.sessions = [
      ...SESSIONS,
      session(1005, 'Session 2b', 'embedded', '2027-06-16', '2027-06-26'),
    ]
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Fee'), '4000')
    await retype(user, 'Session 2a Fee', '3500')
    expect(box('Session 2 Fee')).toHaveValue('4,000')
    expect(box('Session 2b Fee')).toHaveValue('4,000')
    expect(rowOf('session_1003').queryByText(/filled from/)).toBeNull()
    expect(rowOf('session_1005').getByText('filled from Session 2')).toBeInTheDocument()
    await retype(user, 'Session 2 Fee', '4200')
    expect(box('Session 2a Fee')).toHaveValue('3,500')
    expect(box('Session 2b Fee')).toHaveValue('4,200')
  })

  it('says what is wrong with a fee typed over on its own row, beside a fee still filled', async () => {
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Family Camp 1 Fee'), '500')
    await user.type(box('Family Camp 1 Infant fee'), '75')
    await retype(user, 'Family Camp 2 Fee', '450.5')
    expect(rowOf('session_4002').getByText('A fee is whole dollars')).toBeInTheDocument()
  })
})

describe('what staff typed', () => {
  it('outlasts a background refetch', async () => {
    const user = userEvent.setup()
    const { client } = renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Goal'), '120')
    facts([factsPrice(1004, 6000)])
    await client.invalidateQueries()
    await waitFor(() => expect(box('Session 3 Fee')).toHaveValue('6,000'))
    expect(box('Session 2 Goal')).toHaveValue('120')
  })

  it('stays with its own season', async () => {
    const user = userEvent.setup()
    const { showYear } = renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Goal'), '120')
    showYear(2026)
    await screen.findByRole('heading', { name: 'Season 2026' })
    expect(box('Session 2 Goal')).toHaveValue('')
    expect(noSaveButton()).toBe(true)
    showYear(2027)
    expect(await findBox('Session 2 Goal')).toHaveValue('120')
  })

  it('goes with Cancel', async () => {
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Goal'), '120')
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(box('Session 2 Goal')).toHaveValue('')
    expect(noSaveButton()).toBe(true)
  })

  it('survives a save that was already on its way', async () => {
    const answer = fetchWithAuth.getMockImplementation()
    let release: () => void = () => {}
    fetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') await new Promise<void>((resolve) => (release = resolve))
      return (await answer?.(url, init)) as unknown
    })
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Session 3 Fee'), '6000')
    await user.click(saveButton())
    await user.type(box('Session 2 Goal'), '120')
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    release()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(box('Session 2 Goal')).toHaveValue('120')
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
  })
})

describe('a season picked while the save runs', () => {
  const named = (short_name: string) => ({
    cm_id: 1002,
    name: 'Session 2',
    session_type: 'main',
    short_name,
    tiny_name: '2',
    named_as: '',
  })
  beforeEach(() => {
    backend.names = { 2026: [named('Session 2')], 2027: [named('')] }
    backend.facts[2026] = {
      application_deadline: '2026-01-15',
      locked: false,
      prices: [factsPrice(1002, 3900)],
    }
  })
  /** Hold the next fee PUT until the answer is let go. */
  const holdFees = () => {
    const answer = fetchWithAuth.getMockImplementation()
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    fetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/session-prices')) await held
      return (await answer?.(url, init)) as unknown
    })
    return release
  }

  it('gets none of it: every part goes to the season Save was pressed in', async () => {
    const release = holdFees()
    const user = userEvent.setup()
    const { showYear } = renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Fee'), '4000')
    fireEvent.change(screen.getByLabelText(/Aid deadline/), { target: { value: '2027-02-01' } })
    await user.type(box('Session 2 Short name'), 'Second')
    await user.click(saveButton())
    await waitFor(() => expect(putPaths()).toHaveLength(1))
    showYear(2026)
    await screen.findByRole('heading', { name: 'Season 2026' })
    release()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Season 2027 saved'))
    expect(putPaths()).toEqual(['2027/session-prices', '2027/aid-deadline', '2027/session-names'])
    expect(backend.facts[2027]?.application_deadline).toBe('2027-02-01')
    expect(backend.names[2027]?.[0]?.short_name).toBe('Second')
    expect(backend.facts[2026]?.application_deadline).toBe('2026-01-15')
    expect(backend.names[2026]?.[0]?.short_name).toBe('Session 2')
  })

  it('never shows the fees of the season that was saved', async () => {
    const release = holdFees()
    const user = userEvent.setup()
    const { client, showYear } = renderSeasonSetup(2027)
    await user.type(await findBox('Session 2 Fee'), '4000')
    await user.click(saveButton())
    await waitFor(() => expect(putPaths()).toHaveLength(1))
    showYear(2026)
    await waitFor(() => expect(box('Session 2 Fee')).toHaveValue('3,900'))
    // The refresh after the save is slow, so what the save's own answer filled in is what stands.
    const answer = fetchWithAuth.getMockImplementation()
    fetchWithAuth.mockImplementation((url: string, init?: RequestInit) =>
      init?.method === 'PUT' ? (answer?.(url, init) as unknown) : new Promise(() => {})
    )
    release()
    await waitFor(() =>
      expect(client.getQueryState(queryKeys.seasonFacts(2026))?.isInvalidated).toBe(true)
    )
    expect(client.getQueryData(queryKeys.seasonFacts(2026))).toMatchObject({ year: 2026 })
    expect(client.getQueryData(queryKeys.seasonFacts(2027))).toMatchObject({
      prices: expect.arrayContaining([expect.objectContaining({ cm_id: 1002, price: 4000 })]),
    })
    expect(box('Session 2 Fee')).toHaveValue('3,900')
  })
})

describe('a save that is refused partway', () => {
  it('a refused fee stops before anything else is written, and every edit stays', async () => {
    refusePut('/session-prices', 409, 'Round 1 has posted: session prices are locked.')
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Session 3 Fee'), '6000')
    await user.type(box('Session 2 Goal'), '120')
    await user.click(saveButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Season 2027: Fees not saved: Round 1 has posted: session prices are locked.'
      )
    )
    expect(configWrites()).toEqual([])
    expect(screen.getByText('2 changes not saved')).toBeInTheDocument()
  })

  it('says some goals are not saved when the lowered ones were and a raised one is refused', async () => {
    backend.config = [
      configRow('budget', 2027, 'session_1002', { participant_goal: 100 }, 'goal2'),
      configRow('budget', 2027, 'session_1004', { participant_goal: 100 }, 'goal3'),
    ]
    const works = update.getMockImplementation()
    update.mockImplementation((id: string, payload: unknown) =>
      id === 'goal3' ? Promise.reject(new Error('Not allowed.')) : (works?.(id, payload) as unknown)
    )
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await findBox('Session 2 Goal')
    await retype(user, 'Session 2 Goal', '90')
    await retype(user, 'Session 3 Goal', '120')
    await user.click(saveButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Season 2027: Some goals not saved: Not allowed.')
    )
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
  })

  it('says only some goals are saved when a refused Max stops the raised ones', async () => {
    backend.config = [
      configRow('budget', 2027, 'session_1002', { participant_goal: 100 }, 'goal2'),
      configRow('budget', 2027, 'session_1004', { participant_goal: 100 }, 'goal3'),
      configRow('session_availability', 2027, '1002', { capacity_override: 110 }, 'max2'),
    ]
    const works = update.getMockImplementation()
    update.mockImplementation((id: string, payload: unknown) =>
      id === 'max2' ? Promise.reject(new Error('Not allowed.')) : (works?.(id, payload) as unknown)
    )
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await findBox('Session 2 Goal')
    await retype(user, 'Session 2 Goal', '90')
    await retype(user, 'Session 2 Max', '95')
    await retype(user, 'Session 3 Goal', '120')
    await user.click(saveButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Season 2027: Grades not saved: Not allowed. Saved: some goals.'
      )
    )
    expect(screen.getByText('2 changes not saved')).toBeInTheDocument()
  })

  it('says some grades are not saved when the first session took its and the next was refused', async () => {
    backend.config = [
      configRow('session_availability', 2027, '1002', { capacity_override: 110 }, 'max2'),
      configRow('session_availability', 2027, '1004', { capacity_override: 110 }, 'max3'),
    ]
    const works = update.getMockImplementation()
    update.mockImplementation((id: string, payload: unknown) =>
      id === 'max3' ? Promise.reject(new Error('Not allowed.')) : (works?.(id, payload) as unknown)
    )
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await findBox('Session 2 Max')
    await retype(user, 'Session 2 Max', '95')
    await retype(user, 'Session 3 Max', '96')
    await user.click(saveButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Season 2027: Some grades not saved: Not allowed.')
    )
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
  })

  it('says what failed and what is saved, and keeps only the edits that are not', async () => {
    const works = create.getMockImplementation()
    create.mockImplementation((payload: { category: string }) =>
      payload.category === 'budget'
        ? Promise.reject(new Error('Not allowed.'))
        : (works?.(payload) as unknown)
    )
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await user.type(await findBox('Session 3 Fee'), '6000')
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: '2026-10-19' } })
    await user.type(box('Session 2 Goal'), '120')
    await user.click(saveButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Season 2027: Goals not saved: Not allowed. Saved: fees, registration dates.'
      )
    )
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
    expect(box('Session 2 Goal')).toHaveValue('120')
    expect(box('Session 3 Fee')).toHaveValue('6,000')
    expect(screen.getByLabelText('Priority')).toHaveValue('2026-10-19')
  })
})

describe('one box for all the B*Mitzvah sessions', () => {
  it('writes to them all, and shows when their stored fees differ', async () => {
    facts([factsPrice(7001, 900), factsPrice(7002, 950)])
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await findBox(/^B\*Mitzvah Fee$/)
    expect(rowOf('type_bmitzvah').getByText('one fee for all 2 sessions')).toBeInTheDocument()
    expect(rowOf('type_bmitzvah').getByText('fees differ')).toBeInTheDocument()
    await user.clear(box(/^B\*Mitzvah Fee$/))
    await user.type(box(/^B\*Mitzvah Fee$/), '1000')
    await user.click(saveButton())
    await waitFor(() =>
      expect(sent()).toEqual([
        [
          [7001, 1000],
          [7002, 1000],
        ],
      ])
    )
  })
})

describe('a shared fee whose first session is marked cancelled', () => {
  it.each([
    ['B\\*Mitzvah', 'bmitzvah'],
    ['SCIT', 'scit'],
    ['TLI', 'tli'],
  ])(
    '%s: Save writes it to that session too, and the card shows nothing of it',
    async (label, type) => {
      backend.sessions = [
        ...SESSIONS.filter((s) => s.session_type !== 'bmitzvah'),
        {
          ...session(8001, 'Marked One', type, '2027-06-15', '2027-07-03'),
          cancelled_at: MARKED_AT,
        },
        session(8002, 'Running One', type, '2027-06-16', '2027-07-03'),
      ]
      facts([factsPrice(8001, 900), factsPrice(8002, 950)])
      const user = userEvent.setup()
      renderSeasonSetup(2027)
      const fee = await findBox(`${label} Fee`)
      expect(fee).toHaveValue('950')
      expect(screen.queryByText('fees differ')).toBeNull()
      expect(screen.queryByText(/one fee for all/)).toBeNull()
      expect(noSaveButton()).toBe(true)

      await user.clear(fee)
      await user.type(fee, '1000')
      await user.click(saveButton())
      await waitFor(() =>
        expect(sent()).toEqual([
          [
            [8002, 1000],
            [8001, 1000],
          ],
        ])
      )
      expect(document.body.textContent).not.toContain('Marked One')
    }
  )
})

describe('a shared box whose first session has no fee', () => {
  it('shows the fee that exists, marked, and Save gives it to the sessions without one', async () => {
    facts([factsPrice(7002, 950)])
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    expect(await findBox(/^B\*Mitzvah Fee$/)).toHaveValue('950')
    expect(rowOf('type_bmitzvah').getByText('fees differ')).toBeInTheDocument()
    await user.click(saveButton())
    await waitFor(() => expect(sent()).toEqual([[[7001, 950]]]))
    await waitFor(() => expect(screen.queryByText('fees differ')).toBeNull())
  })
})

describe('Adult Reg', () => {
  it("has no box, and its weekend's save writes nothing for it", async () => {
    facts([factsPrice(4001, null, rates(450, 70))])
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await findBox('Family Camp 1 Fee')
    expect(
      screen.getByText("Adult Reg always pays its weekend's fee, so it has no box.")
    ).toBeVisible()
    expect(screen.queryByRole('textbox', { name: /Adult Reg/ })).toBeNull()
    expect(rowOf('session_4001').queryByText(/Adult Reg/)).toBeNull()
    expect(noSaveButton()).toBe(true)
    await retype(user, 'Family Camp 1 Fee', '500')
    await user.click(saveButton())
    await waitFor(() =>
      expect(pricePuts()[0]).toEqual([
        { cm_id: 4001, price: null, family_rate_standard: 500, family_rate_infant: 70 },
        { cm_id: 4002, price: null, family_rate_standard: 500, family_rate_infant: 70 },
      ])
    )
  })

  it('goes unmentioned when no weekend has one', async () => {
    backend.sessions = SESSIONS.filter((s) => s.cm_id !== 4101)
    renderSeasonSetup(2027)
    await findBox('Family Camp 1 Fee')
    expect(screen.queryByText(/Adult Reg/)).toBeNull()
  })
})
