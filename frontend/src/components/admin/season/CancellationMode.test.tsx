/** The cancellation mode: which sessions have a box, what a save writes, and what the page shows after it. */
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import toast from 'react-hot-toast'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { box, findBox, renderSeasonSetup, retype } from '../../../test/renderSeasonSetup'
import {
  MARKED_AT,
  backend,
  configRow,
  factsPrice,
  fetchWithAuth,
  markPuts,
  putPaths,
  refusePut,
  resetBackend,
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
  start: string,
  end: string,
  extra: Record<string, unknown> = {}
) => ({
  ...{ cm_id, name, session_type, start_date: start, end_date: end, year: 2027, parent_id: null },
  ...extra,
})
const nameRow = (cm_id: number, name: string, session_type: string, short_name = '') => ({
  ...{ cm_id, name, session_type, short_name, tiny_name: '', named_as: '' },
})

const button = (name: string) => screen.getByRole('button', { name })
const tick = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}`) })
const line = (name: string) => within(tick(name).closest('label') ?? document.createElement('i'))
async function openMode() {
  const user = userEvent.setup()
  const view = renderSeasonSetup(2027, 2027)
  await user.click(await screen.findByRole('button', { name: 'Cancelled sessions…' }))
  await screen.findAllByRole('checkbox')
  return { user, ...view }
}

beforeEach(() => {
  vi.mocked(toast.error).mockReset()
  vi.mocked(toast.success).mockReset()
  resetBackend()
  backend.sessions = [
    session(1002, 'Session 2', 'main', '2027-06-14', '2027-06-26'),
    session(1003, 'Session 3', 'main', '2027-07-01', '2027-07-20'),
    session(2003, 'AG Session 3', 'ag', '2027-07-01', '2027-07-20', { parent_id: 1003 }),
    session(5001, 'Counselor Training', 'scit', '2027-06-14', '2027-07-03'),
    session(5002, 'Specialist Training', 'scit', '2027-06-15', '2027-07-03'),
    session(4001, 'Family Camp 1: Spring Weekend', 'family', '2027-05-28', '2027-05-31'),
    session(4101, 'Adult Reg 1', 'family_adult', '2027-05-28', '2027-05-31', { parent_id: 4001 }),
    session(4002, 'Family Camp 2', 'family', '2027-08-20', '2027-08-23', {
      cancelled_at: MARKED_AT,
    }),
    session(7001, 'B*Mitzvah Year 1', 'bmitzvah', '2026-09-10', '2027-05-01'),
    session(7002, 'B*Mitzvah Year 2', 'bmitzvah', '2026-09-11', '2027-05-01'),
    session(7003, 'Hebrew 1', 'hebrew', '2026-09-12', '2027-05-01'),
    session(7004, 'Hebrew 2', 'hebrew', '2026-09-13', '2027-05-01'),
    session(7005, 'Staff Kids', 'other', '2027-06-12', '2027-08-09'),
  ]
  backend.facts[2027] = {
    application_deadline: null,
    locked: false,
    prices: [factsPrice(1002, 3000), factsPrice(1003, 4000)],
  }
  backend.config = [configRow('budget', 2027, 'session_1003', { participant_goal: 180 })]
  backend.names[2027] = [
    nameRow(1002, 'Session 2', 'main', 'Session 2'),
    nameRow(1003, 'Session 3', 'main', 'Session 3'),
    nameRow(4002, 'Family Camp 2', 'family'),
  ]
  backend.enrolled = { 1003: 41, 4001: 1 }
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')))
})

describe('outside the mode', () => {
  it('a cancelled session has no row, no mark and nothing that asks for its name', async () => {
    renderSeasonSetup(2027, 2027)
    await findBox('Session 3 Fee')
    expect(screen.queryByText('Family Camp 2')).toBeNull()
    expect(screen.queryByText('Cancelled')).toBeNull()
    expect(screen.queryByText(/missing/)).toBeNull()
    expect(screen.getByText('All 2 typed.')).toBeInTheDocument()
  })

  it('the button is there when every session of the season was cancelled', async () => {
    backend.sessions = backend.sessions.map((s) => ({ ...s, cancelled_at: MARKED_AT }))
    const { user } = await openMode()
    expect(screen.getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(true)
    await user.click(button('Leave'))
    expect(screen.queryByText('No sessions found for 2027.', { exact: false })).toBeNull()
  })
})

describe('the mode', () => {
  it('has one box a session: each SCIT, B*Mitzvah and Hebrew one, and none that goes with another', async () => {
    await openMode()
    const labels = screen.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent ?? '')
    for (const name of [
      'Session 2',
      'Counselor Training',
      'Specialist Training',
      'B*Mitzvah Year 1',
      'B*Mitzvah Year 2',
      'Hebrew 1',
      'Hebrew 2',
      'Staff Kids',
    ])
      expect(labels.filter((l) => l.startsWith(name))).toHaveLength(1)
    expect(labels).toHaveLength(11)
    expect(screen.queryByText(/^AG/)).toBeNull()
    expect(screen.queryByText(/Adult Reg/)).toBeNull()
  })

  it('shows dates, who is still enrolled, and the day at camp a cancelled one was marked', async () => {
    await openMode()
    expect(line('Session 3').getByText('Jul 1–20')).toBeInTheDocument()
    expect(line('Session 3').getByText('41')).toBeInTheDocument()
    expect(tick('Session 3')).not.toBeChecked()
    expect(tick('Family Camp 2')).toBeChecked()
    expect(line('Family Camp 2').getByText(/^Cancelled Mar 5/)).toBeInTheDocument()
    // It runs over the new year, so it names the year it ends in.
    expect(line('Hebrew 1').getByText('Sep 12 – May 1, 2027')).toBeInTheDocument()
  })

  it('lets nothing else be edited', async () => {
    await openMode()
    expect(screen.queryAllByRole('textbox').filter((b) => !b.hasAttribute('disabled'))).toEqual([])
    for (const date of document.querySelectorAll('input[type=date]')) expect(date).toBeDisabled()
    expect(screen.queryByText('Short names')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Copy from/ })).toBeNull()
    expect(button('Save')).toBeDisabled()
  })

  it('does not open over something typed and not saved', async () => {
    const user = userEvent.setup()
    renderSeasonSetup(2027, 2027)
    await user.type(await findBox('Session 2 Goal'), '90')
    await user.click(button('Cancelled sessions…'))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(toast.error).toHaveBeenCalledWith('Save or cancel what you typed first.')
    await user.click(button('Cancel'))
    await user.click(button('Cancelled sessions…'))
    expect(await screen.findAllByRole('checkbox')).toHaveLength(11)
  })

  it('leaving changes nothing, and forgets the ticks', async () => {
    const { user } = await openMode()
    await user.click(tick('Session 3'))
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
    expect(line('Session 3').getByText('41 still enrolled')).toBeInTheDocument()
    await user.click(button('Leave without saving'))
    expect(await findBox('Session 3 Goal')).toHaveValue('180')
    expect(putPaths()).toEqual([])
    await user.click(button('Cancelled sessions…'))
    expect(tick('Session 3')).not.toBeChecked()
  })

  it('a tick put back is no change', async () => {
    const { user } = await openMode()
    await user.click(tick('Session 2'))
    expect(line('Session 2').getByText('nobody enrolled')).toBeInTheDocument()
    await user.click(tick('Session 2'))
    await user.click(tick('Family Camp 2'))
    expect(line('Family Camp 2').getByText('comes back')).toBeInTheDocument()
    await user.click(tick('Family Camp 2'))
    expect(button('Save')).toBeDisabled()
    expect(screen.queryByText(/not saved/)).toBeNull()
  })

  it('says who is still enrolled in what was just ticked', async () => {
    const { user } = await openMode()
    await user.click(tick('Session 3'))
    await user.click(tick('Family Camp 1'))
    expect(
      screen.getByText(/Session 3: 41 people are still enrolled\. .*: 1 person is still enrolled\./)
    ).toBeInTheDocument()
  })

  it('belongs to its season: another one shows its own page', async () => {
    const { user, showYear } = await openMode()
    await user.click(tick('Session 3'))
    showYear(2026)
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull())
    showYear(2027)
    expect(await screen.findByText('1 change not saved')).toBeInTheDocument()
  })

  it('keeps its ticks while the mode is opened in another season too', async () => {
    const { user, showYear } = await openMode()
    await user.click(tick('Session 3'))
    showYear(2026)
    await user.click(await screen.findByRole('button', { name: 'Cancelled sessions…' }))
    expect(button('Leave')).toBeInTheDocument()
    showYear(2027)
    expect(await screen.findByText('1 change not saved')).toBeInTheDocument()
  })

  it('says so when its list could not be read again, and asks again', async () => {
    const { user, client } = await openMode()
    const answer = fetchWithAuth.getMockImplementation()
    fetchWithAuth.mockImplementation(() => Promise.resolve(new Response('{}', { status: 502 })))
    await client.invalidateQueries({ queryKey: ['cancelled-sessions'] })
    expect(await screen.findAllByText(/The last refresh failed/)).toHaveLength(1)
    expect(tick('Session 3')).not.toBeChecked()
    if (answer) fetchWithAuth.mockImplementation(answer)
    await user.click(button('Try again'))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })

  it('has one such line when the card could not be read again either', async () => {
    const { client } = await openMode()
    fetchWithAuth.mockImplementation(() => Promise.resolve(new Response('{}', { status: 502 })))
    await client.invalidateQueries()
    await screen.findAllByText(/The last refresh failed/)
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(screen.getAllByText(/The last refresh failed/)).toHaveLength(1)
  })
})

describe('Save', () => {
  it('sends only what changed, and the page follows: the row goes, and comes back as it was', async () => {
    const { user } = await openMode()
    await user.click(tick('Session 3'))
    await user.click(tick('Family Camp 2'))
    await user.click(button('Save'))
    expect(await findBox('Family Camp 2 Fee')).toBeInTheDocument()
    expect(markPuts()).toEqual([
      [
        [1003, true],
        [4002, false],
      ],
    ])
    expect(toast.success).toHaveBeenCalledWith('Saved. 2 sessions changed')
    expect(screen.queryByRole('textbox', { name: 'Session 3 Goal' })).toBeNull()
    expect(document.querySelector('[data-row=session_2003]')).toBeNull()

    await user.click(button('Cancelled sessions…'))
    await waitFor(() => expect(tick('Session 3')).toBeChecked())
    await user.click(tick('Session 3'))
    await user.click(button('Save'))
    expect(await findBox('Session 3 Goal')).toHaveValue('180')
    expect(box('Session 3 Fee')).toHaveValue('4,000')
    expect(document.querySelector('[data-row=session_2003]')).not.toBeNull()
  })

  it('a session whose mark comes off holds the fee its program got meanwhile', async () => {
    const marked = { cancelled_at: MARKED_AT }
    backend.sessions = backend.sessions.map((s) => (s['cm_id'] === 7001 ? { ...s, ...marked } : s))
    backend.facts[2027]?.prices.push(factsPrice(7001, 900), factsPrice(7002, 900))
    const user = userEvent.setup()
    renderSeasonSetup(2027, 2027)
    await findBox('B\\*Mitzvah Fee')
    await retype(user, 'B\\*Mitzvah Fee', '1000')
    await user.click(button('Save'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))

    await user.click(button('Cancelled sessions…'))
    await waitFor(() => expect(tick('B\\*Mitzvah Year 1')).toBeChecked())
    await user.click(tick('B\\*Mitzvah Year 1'))
    await user.click(button('Save'))
    expect(await screen.findByText('one fee for all 2 sessions')).toBeInTheDocument()
    expect(box('B\\*Mitzvah Fee')).toHaveValue('1,000')
    expect(screen.queryByText('fees differ')).toBeNull()
  })

  it('leaves no read in this browser as it was: lists, figures, weekends and aid', async () => {
    const { user, client } = await openMode()
    const held = [
      ['sessions', 2027],
      ['metrics', 'forecast', 2027],
      ['weekend-sessions', 2027],
      ['financial-aid', 'grid', 2027],
      ['anything a later page reads'],
    ]
    for (const key of held) client.setQueryData(key, 'old')
    await user.click(tick('Session 2'))
    await user.click(button('Save'))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(held.filter((key) => client.getQueryState(key)?.isInvalidated !== true)).toEqual([])
  })

  it('that ends late leaves the ticks made since alone', async () => {
    const { user } = await openMode()
    const answer = fetchWithAuth.getMockImplementation()
    let finish = () => {}
    const held = new Promise<void>((resolve) => {
      finish = resolve
    })
    fetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') await held
      return (await answer?.(url, init)) as unknown
    })
    await user.click(tick('Session 3'))
    await user.click(button('Save'))
    await user.click(button('Leave'))
    await user.click(await screen.findByRole('button', { name: 'Cancelled sessions…' }))
    await user.click(tick('Session 2'))
    finish()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved. 1 session changed'))
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
    expect(tick('Session 2')).toBeChecked()
  })

  it("a refused one says why in the server's words and keeps the ticks", async () => {
    const { user } = await openMode()
    refusePut('/cancelled-sessions', 422, "Session 1003 can't be marked in 2027.")
    await user.click(tick('Session 3'))
    await user.click(button('Save'))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Session 1003 can't be marked in 2027.")
    )
    expect(tick('Session 3')).toBeChecked()
    expect(screen.getByText('1 change not saved')).toBeInTheDocument()
  })
})
