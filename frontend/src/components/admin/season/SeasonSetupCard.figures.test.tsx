/** Grades, caps, goals and fees (carried over from SessionConfigTable). */
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import toast from 'react-hot-toast'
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
  create,
  factsPrice,
  getFullList,
  pricePuts,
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

const session = (
  cm_id: number,
  name: string,
  session_type: string,
  start_date: string,
  extra: Record<string, unknown> = {}
) => ({
  cm_id,
  name,
  session_type,
  start_date,
  end_date: '',
  year: 2026,
  parent_id: null,
  ...extra,
})
const SESSIONS = [
  session(1001, 'Starter Camp', 'main', '2026-06-10'),
  session(1002, 'Session 2', 'main', '2026-06-15'),
  session(1003, 'Session 2a', 'embedded', '2026-06-15'),
  session(2001, 'AG Session 2', 'ag', '2026-06-15', { parent_id: 1002 }),
  session(3001, 'Quest Adventure', 'quest', '2026-07-01'),
  session(4001, 'Family Weekend', 'family', '2026-09-11'),
  session(1004, 'Session 4', 'main', '2026-07-20', { retired_at: '2026-11-03 02:00:00.000Z' }),
]
const GRADES = configRow(
  'session_availability',
  2026,
  '1001',
  { min_grade: 2, max_grade: 6, capacity_override: null },
  'cfg1'
)
const GOALS = [
  configRow('budget', 2026, 'session_1001', { participant_goal: 150 }, 'budget1'),
  configRow('budget', 2026, 'session_1002', { participant_goal: 200 }, 'budget2'),
]
const THRESHOLD = configRow('session_availability', 2026, 'limited_threshold', 90, 'thr1')
const facts = (prices: FactsPrice[], locked = false) => {
  backend.facts[2026] = { application_deadline: null, locked, prices }
}
const invalidatedKeys = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((c) => (c[0] as { queryKey?: unknown }).queryKey)
const writeOf = (category: string, key: string) =>
  configWrites().find((w) => w['category'] === category && w['config_key'] === key)

beforeEach(() => {
  vi.mocked(toast.error).mockReset()
  vi.mocked(toast.success).mockReset()
  resetBackend()
  backend.sessions = SESSIONS
  backend.config = [GRADES, ...GOALS]
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')))
})

describe('SeasonSetupCard: grades, caps and goals', () => {
  it('names every column, a goal over both halves', async () => {
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    for (const head of ['Session', 'Grades', 'Max'])
      expect(screen.getByText(head)).toBeInTheDocument()
    // Summer's, and since kindred#3696 Family Camp's
    expect(screen.getAllByText('Goal')).toHaveLength(2)
  })

  // Adam, 2026-12-23: a heading sits centered over its boxes, so it is as wide as they are and hugs the same edge.
  it('centers each heading over its boxes', async () => {
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    const width = (el: Element) => /(?:^| )(w-\S+)/.exec(el.className)?.[1]
    for (const [head, name] of [
      ['Max', 'Starter Camp Max'],
      ['Goal', 'Starter Camp Goal'],
      ['Fee', 'Starter Camp Fee'],
      ['Infant fee', 'Family Weekend Infant fee'],
    ] as const) {
      const heading = screen.getAllByText(head)[0] as HTMLElement
      expect(heading).toHaveClass('justify-center', 'justify-self-end')
      expect(width(heading)).toBe(width(box(name)))
    }
    expect(screen.getByText('Grades')).toHaveClass('text-center')
    expect(screen.getByText('Session')).not.toHaveClass('text-center')
  })

  it('lists the sessions, AG among the summer ones and quests under their own heading', async () => {
    renderSeasonSetup()
    for (const name of ['Starter Camp', 'Session 2', 'Session 2a', 'AG 2', 'Quests'])
      expect(await screen.findByText(name)).toBeInTheDocument()
    expect(screen.getByText('Quest Adventure')).toBeInTheDocument()
  })

  it('shows the stored grades and goals', async () => {
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    expect(gradePicker('Starter Camp Min Grade')).toHaveTextContent('2nd')
    expect(gradePicker('Starter Camp Max Grade')).toHaveTextContent('6th')
    expect(box('Starter Camp Goal')).toHaveValue('150')
    expect(box('Session 2 Goal')).toHaveValue('200')
  })

  it('offers grades 2 to 12, and none', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    await user.click(gradePicker('Session 2 Min Grade'))
    const options = screen.getAllByRole('option').map((o) => o.textContent.replace('✓', '').trim())
    expect(options).toHaveLength(12)
    expect(options[1]).toBe('2nd')
    expect(options.at(-1)).toBe('12th')
  })

  it('boxes start empty when nothing is set', async () => {
    backend.config = []
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    for (const column of ['Max', 'Goal', 'Fee'])
      expect(box(`Starter Camp ${column}`)).toHaveValue('')
    expect(gradePicker('Starter Camp Min Grade')).not.toHaveTextContent(/\d/)
  })

  it('shows Save only once a grade changes', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    expect(noSaveButton()).toBe(true)
    await pickGrade(user, 'Starter Camp Min Grade', '3rd')
    expect(saveButton()).toBeEnabled()
  })

  it('shows Save only once a goal changes, and not when it is typed back', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    await retype(user, 'Starter Camp Goal', '175')
    expect(saveButton()).toBeEnabled()
    await retype(user, 'Starter Camp Goal', '150')
    expect(noSaveButton()).toBe(true)
  })

  it('updates the grade and goal records a session has, and writes no other row', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    await pickGrade(user, 'Starter Camp Min Grade', '3rd')
    await retype(user, 'Starter Camp Goal', '175')
    await user.click(saveButton())
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    expect(update).toHaveBeenCalledWith('cfg1', {
      category: 'session_availability',
      subcategory: '2026',
      config_key: '1001',
      value: { min_grade: 3, max_grade: 6, capacity_override: null },
    })
    expect(update).toHaveBeenCalledWith('budget1', {
      category: 'budget',
      subcategory: '2026',
      config_key: 'session_1001',
      value: { participant_goal: 175 },
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('creates the records a session has none of', async () => {
    backend.config = []
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    await pickGrade(user, 'Starter Camp Min Grade', '3rd')
    await user.type(box('Starter Camp Max'), '110')
    await user.type(box('Starter Camp Goal'), '100')
    await user.click(saveButton())
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2))
    expect(writeOf('session_availability', '1001')?.['value']).toEqual({
      min_grade: 3,
      max_grade: null,
      capacity_override: 110,
    })
    expect(writeOf('budget', 'session_1001')?.['value']).toEqual({ participant_goal: 100 })
  })

  it('refuses a Max below the goal in place, and saves once it is not (#2942)', async () => {
    backend.config = [
      configRow('budget', 2026, 'session_1001', { participant_goal: 100 }, 'b1'),
      configRow('session_availability', 2026, '1001', { capacity_override: 110 }, 'm1'),
    ]
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    await retype(user, 'Starter Camp Max', '90')
    expect(screen.getByText("Max can't be below the goal")).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    await retype(user, 'Starter Camp Goal', '80')
    expect(screen.queryByText("Max can't be below the goal")).toBeNull()
    await user.click(saveButton())
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    // The goal comes down first: a Max of 90 under the stored goal of 100 is what the server refuses
    expect(update.mock.calls.map((c) => c[0])).toEqual(['b1', 'm1'])
  })

  it('a goal save keeps every other key the row holds (the old fee waits for the carry)', async () => {
    backend.config = [
      configRow('budget', 2026, 'session_1001', { participant_goal: 150, session_fee: 9 }, 'b1'),
    ]
    const user = userEvent.setup()
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    await retype(user, 'Starter Camp Goal', '175')
    await user.click(saveButton())
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        'b1',
        expect.objectContaining({ value: { participant_goal: 175, session_fee: 9 } })
      )
    )
  })

  describe('Limited at', () => {
    it('shows the stored value, and 80 when none was ever saved', async () => {
      backend.config = [THRESHOLD]
      renderSeasonSetup()
      expect(await findBox('Limited at')).toHaveValue('90')
    })

    it('is 80 when no record exists, and its first save creates one', async () => {
      const user = userEvent.setup()
      renderSeasonSetup()
      expect(await findBox('Limited at')).toHaveValue('80')
      await retype(user, 'Limited at', '85')
      await user.click(saveButton())
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
      expect(create).toHaveBeenCalledWith({
        category: 'session_availability',
        subcategory: '2026',
        config_key: 'limited_threshold',
        value: 85,
      })
    })

    it('updates the record it has', async () => {
      backend.config = [THRESHOLD]
      const user = userEvent.setup()
      renderSeasonSetup()
      await findBox('Limited at')
      await retype(user, 'Limited at', '85')
      await user.click(saveButton())
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith('thr1', expect.objectContaining({ value: 85 }))
      )
      expect(create).not.toHaveBeenCalled()
    })

    it('refuses more than 100', async () => {
      const user = userEvent.setup()
      renderSeasonSetup()
      await findBox('Limited at')
      await retype(user, 'Limited at', '120')
      expect(saveButton()).toBeDisabled()
      expect(screen.getByText(/percent, up to 100/)).toBeInTheDocument()
    })
  })

  it.each([
    ['grade', 'session_availability', '1001', 'cfg1'],
    ['goal', 'budget', 'session_1001', 'budget1'],
  ])(
    'a refetch keeps the typed %s, and the save goes to the record there is by then',
    async (what, category, key, staleId) => {
      const user = userEvent.setup()
      const { client } = renderSeasonSetup()
      await screen.findByText('Starter Camp')
      if (what === 'grade') await pickGrade(user, 'Starter Camp Min Grade', '4th')
      else await retype(user, 'Starter Camp Goal', '180')
      // The record was deleted and made again since the page loaded.
      backend.config = backend.config.map((c) =>
        c['id'] === staleId ? { ...c, id: 'recreated' } : c
      )
      await client.invalidateQueries()
      if (what === 'grade') expect(gradePicker('Starter Camp Min Grade')).toHaveTextContent('4th')
      else expect(box('Starter Camp Goal')).toHaveValue('180')
      await user.click(saveButton())
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
      expect(update).toHaveBeenCalledWith(
        'recreated',
        expect.objectContaining({ category, config_key: key })
      )
    }
  )

  it('a save refreshes every page that reads a Max, and the Copy panel', async () => {
    const user = userEvent.setup()
    const { client } = renderSeasonSetup()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await screen.findByText('Starter Camp')
    await pickGrade(user, 'Starter Camp Min Grade', '3rd')
    await user.click(saveButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    // Exact root keys, so the invalidation cannot drift from the readers.
    for (const key of [
      ['metrics', 'forecast'],
      ['metrics', 'today'],
      ['metrics', 'registration'], // Overview's Session Details
      ['metrics', 'session-availability'],
      queryKeys.populateConfigRoot(),
    ])
      expect(invalidatedKeys(spy)).toContainEqual(key)
  })

  it('clears the server metrics cache before it refetches the forecast', async () => {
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
    const user = userEvent.setup()
    const { client } = renderSeasonSetup()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await screen.findByText('Starter Camp')
    await pickGrade(user, 'Starter Camp Min Grade', '3rd')
    await user.click(saveButton())
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/metrics/cache/invalidate',
        expect.objectContaining({ method: 'POST' })
      )
    )
    expect(invalidatedKeys(spy)).not.toContainEqual(['metrics', 'forecast'])
    release()
    await waitFor(() => expect(invalidatedKeys(spy)).toContainEqual(['metrics', 'forecast']))
  })

  it('still refreshes when the server cache clear fails', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValue(new Error('network down'))
    const user = userEvent.setup()
    const { client } = renderSeasonSetup()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await screen.findByText('Starter Camp')
    await pickGrade(user, 'Starter Camp Min Grade', '3rd')
    await user.click(saveButton())
    await waitFor(() => expect(invalidatedKeys(spy)).toContainEqual(['metrics', 'forecast']))
  })

  it('says when a read fails, and tries again', async () => {
    const works = getFullList.getMockImplementation()
    getFullList.mockImplementation((collection: string, o: { filter: string }) =>
      o.filter.includes('budget')
        ? Promise.reject(new Error('Network error'))
        : (works?.(collection, o) as unknown)
    )
    const user = userEvent.setup()
    renderSeasonSetup()
    expect(await screen.findByText(/failed to load/i)).toBeInTheDocument()
    getFullList.mockImplementation(works as (...args: unknown[]) => unknown)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Starter Camp')).toBeInTheDocument()
  })

  it('says when a later refresh fails, and keeps the card and what was typed', async () => {
    const works = getFullList.getMockImplementation()
    const user = userEvent.setup()
    const { client } = renderSeasonSetup()
    await user.type(await findBox('Starter Camp Goal'), '7')
    const typed = box('Starter Camp Goal').value
    const line = /The last refresh failed, so this may be out of date/
    expect(screen.queryByText(line)).toBeNull()
    getFullList.mockImplementation(() => Promise.reject(new Error('Network error')))
    await client.invalidateQueries()
    expect(await screen.findByText(line)).toBeInTheDocument()
    expect(box('Starter Camp Goal')).toHaveValue(typed)
    getFullList.mockImplementation(works as (...args: unknown[]) => unknown)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(line)).toBeNull())
    expect(box('Starter Camp Goal')).toHaveValue(typed)
  })
})

// Fees live on camp_sessions and save through the season-facts endpoint (#3048).
describe('SeasonSetupCard: fees', () => {
  const NO_RATES = { family_rate_standard: null, family_rate_infant: null }
  beforeEach(() => {
    facts([factsPrice(1001, 3500), factsPrice(1002, 7000)])
  })

  it('saves an edited fee, alone, in one PUT', async () => {
    const user = userEvent.setup()
    const { client } = renderSeasonSetup()
    const spy = vi.spyOn(client, 'invalidateQueries')
    expect(await findBox('Starter Camp Fee')).toHaveValue('3,500')
    await retype(user, 'Starter Camp Fee', '3600')
    await user.click(saveButton())
    await waitFor(() => expect(pricePuts()).toEqual([[{ cm_id: 1001, price: 3600, ...NO_RATES }]]))
    // The writer refreshes every read of a fee: the season's facts, the forecast and Today.
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    for (const key of [
      queryKeys.seasonFactsPrefix(),
      queryKeys.forecastRoot(),
      queryKeys.todayRoot(),
    ])
      expect(invalidatedKeys(spy)).toContainEqual(key)
    expect(configWrites()).toEqual([])
    expect(box('Starter Camp Fee')).toHaveValue('3,600')
    expect(noSaveButton()).toBe(true)
  })

  it('a blank fee saves as null', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await user.clear(await findBox('Session 2 Fee'))
    await user.click(saveButton())
    await waitFor(() => expect(pricePuts()).toEqual([[{ cm_id: 1002, price: null, ...NO_RATES }]]))
  })

  it('a Family Camp row has a fee and an infant fee, and refuses one alone', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    const fee = await findBox('Family Weekend Fee')
    expect(screen.queryByRole('textbox', { name: /Starter Camp Infant fee/ })).toBeNull()
    await user.type(fee, '450')
    expect(screen.getAllByText(/needs a fee and an infant fee, or neither/i)[0]).toBeVisible()
    expect(saveButton()).toBeDisabled()
    await user.type(box('Family Weekend Infant fee'), '120')
    expect(screen.queryByText(/needs a fee and an infant fee, or neither/i)).toBeNull()
    await user.click(saveButton())
    await waitFor(() =>
      expect(pricePuts()).toEqual([
        [{ cm_id: 4001, price: null, family_rate_standard: 450, family_rate_infant: 120 }],
      ])
    )
  })

  it('refuses a negative fee before saving', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('Starter Camp Fee')
    await retype(user, 'Starter Camp Fee', '-5')
    expect(screen.getAllByText(/more than 0/i)[0]).toBeVisible()
    expect(saveButton()).toBeDisabled()
  })

  it('a fee of 0 reads as blank, and the save goes ahead (blank = 0 ruling)', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await findBox('Starter Camp Fee')
    await retype(user, 'Starter Camp Fee', '0')
    expect(screen.queryByText(/more than 0/i)).toBeNull()
    await user.click(saveButton())
    await waitFor(() => expect(pricePuts()).toEqual([[{ cm_id: 1001, price: null, ...NO_RATES }]]))
  })

  it('a locked season shows fees already set read-only, and its goals still save', async () => {
    facts([factsPrice(1001, 3500), factsPrice(1002, 7000)], true)
    const user = userEvent.setup()
    renderSeasonSetup()
    expect(await findBox('Starter Camp Fee')).toBeDisabled()
    expect(box('Starter Camp Fee')).toHaveValue('3,500')
    expect(screen.getByText(/fees already set are read-only/i)).toBeInTheDocument()
    await retype(user, 'Starter Camp Goal', '175')
    await user.click(saveButton())
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(pricePuts()).toEqual([])
  })

  it('lists a retired session nowhere and a holder nowhere', async () => {
    facts([factsPrice(1001, 3500), factsPrice(4001, null, { placeholder: true })])
    renderSeasonSetup()
    await screen.findByText('Starter Camp')
    expect(screen.queryByText('Family Weekend')).toBeNull()
    expect(screen.queryByText('Session 4')).toBeNull()
  })

  it('a Family Camp session has no grades or cap', async () => {
    renderSeasonSetup()
    await findBox('Family Weekend Fee')
    expect(screen.queryByRole('button', { name: /Family Weekend.*Grade/ })).toBeNull()
    expect(screen.queryByRole('textbox', { name: /Family Weekend Max/ })).toBeNull()
  })

  // An AG session's fee is its parent's (owner, 2026-12-18): never typed, never saved.
  describe('an AG session', () => {
    beforeEach(() => {
      facts([
        factsPrice(1001, 3500),
        factsPrice(1002, 7000),
        factsPrice(2001, 7000, { inherits_from: 1002 }),
      ])
    })

    it('has no fee box and names its parent; its grades and goal still edit', async () => {
      renderSeasonSetup()
      expect(await screen.findByText('as Session 2')).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'AG 2 Fee' })).toBeNull()
      expect(gradePicker('AG 2 Min Grade')).toBeEnabled()
      expect(box('AG 2 Goal')).toBeEnabled()
    })

    it('a save never writes its fee, and still writes its goal', async () => {
      const user = userEvent.setup()
      renderSeasonSetup()
      await findBox('Session 2 Fee')
      await retype(user, 'Session 2 Fee', '7400')
      await user.type(box('AG 2 Goal'), '12')
      await user.click(saveButton())
      await waitFor(() => expect(pricePuts()[0]?.map((p) => p.cm_id)).toEqual([1002]))
      await waitFor(() =>
        expect(writeOf('budget', 'session_2001')?.['value']).toEqual({ participant_goal: 12 })
      )
    })

    it('a fee stored on it that differs from its parent offers no save', async () => {
      facts([factsPrice(1002, 7000), factsPrice(2001, 6500, { inherits_from: 1002 })])
      renderSeasonSetup()
      await screen.findByText('as Session 2')
      expect(noSaveButton()).toBe(true)
    })
  })
})
