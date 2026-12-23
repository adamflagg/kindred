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
  configWrites,
  create,
  factsPrice,
  fetchWithAuth,
  pricePuts,
  refusePut,
  resetBackend,
  type FactsPrice,
} from '../../../test/seasonSetupBackend'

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
  session(3001, 'Rock and River Quest', 'quest', '2027-06-14', '2027-06-26'),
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
  backend.facts[2027] = { application_deadline: null, locked, prices }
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
    expect(box('Rock and River Quest Fee')).toHaveValue('')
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
        'Fees not saved: Round 1 has posted: session prices are locked.'
      )
    )
    expect(configWrites()).toEqual([])
    expect(screen.getByText('2 changes not saved')).toBeInTheDocument()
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
        'Goals not saved: Not allowed. Saved: fees, registration dates.'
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

describe('Adult Reg', () => {
  it("has no box, and takes its weekend's fee with the weekend", async () => {
    facts([factsPrice(4001, null, rates(450, 70)), factsPrice(4101, 450)])
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await findBox('Family Camp 1 Fee')
    expect(
      screen.getByText(
        "Adult Reg always pays its weekend's fee, so it has no box. If a saved one differs, Save corrects it."
      )
    ).toBeVisible()
    expect(screen.queryByRole('textbox', { name: /Adult Reg/ })).toBeNull()
    await retype(user, 'Family Camp 1 Fee', '500')
    await user.click(saveButton())
    await waitFor(() =>
      expect(pricePuts()[0]).toEqual([
        { cm_id: 4001, price: null, family_rate_standard: 500, family_rate_infant: 70 },
        { cm_id: 4101, price: 500, family_rate_standard: null, family_rate_infant: null },
        { cm_id: 4002, price: null, family_rate_standard: 500, family_rate_infant: 70 },
      ])
    )
  })

  it('a stored fee that is not its weekend’s shows on the weekend, and Save alone fixes it', async () => {
    facts([factsPrice(4001, null, rates(450, 70)), factsPrice(4101, 300)])
    const user = userEvent.setup()
    renderSeasonSetup(2027)
    await findBox('Family Camp 1 Fee')
    expect(rowOf('session_4001').getByText('Adult Reg saved as $300')).toBeInTheDocument()
    // Nothing was typed, so there is nothing to cancel and no count of changes.
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(screen.queryByText(/not saved/)).toBeNull()
    await user.click(saveButton())
    await waitFor(() => expect(sent()).toEqual([[[4101, 450]]]))
    await waitFor(() => expect(noSaveButton()).toBe(true))
    expect(screen.queryByText('Adult Reg saved as $300')).toBeNull()
  })

  it('does not promise a correction once Round 1 has posted, when a saved fee stays', async () => {
    facts([factsPrice(4001, null, rates(450, 70)), factsPrice(4101, 300)], true)
    renderSeasonSetup(2027)
    await findBox('Family Camp 1 Fee')
    expect(rowOf('session_4001').getByText('Adult Reg saved as $300')).toBeInTheDocument()
    expect(
      screen.getByText("Adult Reg always pays its weekend's fee, so it has no box.")
    ).toBeVisible()
    expect(screen.queryByText(/Save corrects it/)).toBeNull()
  })
})
