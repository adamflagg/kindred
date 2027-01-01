/** The short and tiny names on the season card: what is listed, what a box shows, and what the one Save writes. */
import { QueryObserver } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import toast from 'react-hot-toast'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  box,
  findBox,
  noSaveButton,
  renderSeasonSetup,
  saveButton,
} from '../../../test/renderSeasonSetup'
import {
  backend,
  fetchWithAuth,
  namePuts,
  type NamesRow,
  refusePut,
  resetBackend,
} from '../../../test/seasonSetupBackend'
import { queryKeys } from '../../../utils/queryKeys'
import { setSessionNames, type SessionNamesRow } from '../../../utils/sessionNameBook'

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

const YEAR = 2028
const FC1 = 'Family Camp 1: Memorial Day Weekend'
const FC5 = 'Family Camp 5: Grandparents Weekend'

/** A season of sessions, each with the names it has: [CampMinder id, name, type, short, tiny, named as]. */
function season(...rows: Array<[number, string, string, string?, string?, string?]>) {
  backend.sessions = rows.map(([cm_id, name, session_type]) => ({
    id: `s${String(cm_id)}`,
    cm_id,
    year: YEAR,
    name,
    session_type,
    start_date: `${String(YEAR)}-06-20`,
    end_date: `${String(YEAR)}-07-04`,
    parent_id: 0,
  }))
  backend.names[YEAR] = rows.map(
    ([cm_id, name, session_type, short_name = '', tiny_name = '', named_as = '']): NamesRow => ({
      cm_id,
      name,
      session_type,
      short_name,
      tiny_name,
      named_as,
    })
  )
}

const block = async () => {
  const heading = await screen.findByRole('heading', { name: 'Short names' })
  return heading.closest<HTMLElement>('[data-short-names]') ?? document.body
}

describe('SeasonSetupCard: short names', () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockReset()
    vi.mocked(toast.success).mockReset()
    resetBackend()
    setSessionNames([])
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')))
  })

  it('lists only the sessions without a name, and folds the rest', async () => {
    season([1, FC1, 'family', 'Family Camp 1', 'FC1'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    const names = within(await block())
    expect(names.getByText('1 of 2 missing')).toBeInTheDocument()
    expect(box(`${FC5} Short name`)).toHaveValue('')
    expect(screen.queryByRole('textbox', { name: `${FC1} Short name` })).toBeNull()
    await userEvent.click(names.getByRole('button', { name: /The other 1, already typed/ }))
    expect(box(`${FC1} Short name`)).toHaveValue('Family Camp 1')
    expect(box(`${FC1} Tiny`)).toHaveValue('FC1')
    expect(names.getByText('Family Camp')).toBeInTheDocument()
  })

  it('flags no missing name on a past season, and keeps every box', async () => {
    season([1, FC1, 'family', 'Family Camp 1', 'FC1'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR, YEAR + 1)
    const names = within(await block())
    expect(box(`${FC5} Short name`)).toHaveValue('')
    expect(names.queryByText(/missing/)).toBeNull()
    expect(box(`${FC5} Short name`)).not.toBeInvalid()
    await userEvent.type(box(`${FC5} Short name`), 'Family Camp 5')
    await userEvent.click(saveButton())
    expect(await screen.findByText('All 2 typed.')).toBeInTheDocument()
    expect(namePuts()).toEqual([[{ cm_id: 5, short_name: 'Family Camp 5', tiny_name: '' }]])
  })

  it('flags a missing name on the current season, and its empty box', async () => {
    season([1, FC1, 'family', 'Family Camp 1', 'FC1'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR, YEAR)
    expect(within(await block()).getByText('1 of 2 missing')).toBeInTheDocument()
    expect(box(`${FC5} Short name`)).toBeInvalid()
  })

  it('still marks a name that cannot be saved on a past season', async () => {
    season([1, FC1, 'family', 'Family Camp 1', 'FC1'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR, YEAR + 1)
    await userEvent.type(await findBox(`${FC5} Short name`), 'family camp 1')
    expect(box(`${FC5} Short name`)).toBeInvalid()
    expect(saveButton()).toBeDisabled()
  })

  it('is one line when every session has a name', async () => {
    season([1, FC1, 'family', 'Family Camp 1', 'FC1'])
    renderSeasonSetup(YEAR)
    const names = within(await block())
    expect(names.getByText('All 1 typed.')).toBeInTheDocument()
    expect(names.queryByRole('textbox')).toBeNull()
    await userEvent.click(names.getByRole('button', { name: /Change one/ }))
    expect(box(`${FC1} Tiny`)).toHaveValue('FC1')
  })

  it('is not there in a season with no sessions', async () => {
    renderSeasonSetup(YEAR)
    expect(await screen.findByRole('heading', { name: 'Season 2028' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Short names' })).toBeNull()
  })

  it('shows grey examples from a session of the same kind in the empty boxes', async () => {
    season(
      [1, FC1, 'family', 'Family Camp 1', 'FC1'],
      [5, FC5, 'family'],
      [21, 'Hebrew 1', 'hebrew']
    )
    renderSeasonSetup(YEAR)
    expect(await findBox(`${FC5} Short name`)).toHaveAttribute('placeholder', 'like Family Camp 1')
    expect(box(`${FC5} Tiny`)).toHaveAttribute('placeholder', 'like FC1')
    expect(box('Hebrew 1 Short name')).not.toHaveAttribute('placeholder')
  })

  it("takes CampMinder's own name with one click, where it fits", async () => {
    season([2, 'Session 2', 'main'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    const names = within(await block())
    await userEvent.click(names.getByRole('button', { name: 'Use as is' }))
    expect(box('Session 2 Short name')).toHaveValue('Session 2')
    expect(names.queryByRole('button', { name: 'Use as is' })).toBeNull()
  })

  it("takes CampMinder's name for every session it fits at once", async () => {
    season([2, 'Session 2', 'main'], [3, 'Session 3', 'main'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    await userEvent.click(
      await screen.findByRole('button', { name: "Use CampMinder's name for the 2 that fit" })
    )
    await userEvent.click(saveButton())
    await waitFor(() => {
      expect(namePuts()).toEqual([
        [
          { cm_id: 2, short_name: 'Session 2', tiny_name: '' },
          { cm_id: 3, short_name: 'Session 3', tiny_name: '' },
        ],
      ])
    })
  })

  it('saves both names with the one Save, and lists the session no more', async () => {
    season([1, FC1, 'family', 'Family Camp 1', 'FC1'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    await userEvent.type(await findBox(`${FC5} Short name`), 'Family Camp 5')
    await userEvent.type(box(`${FC5} Tiny`), 'FC5')
    expect(screen.getByText('2 changes not saved')).toBeInTheDocument()
    expect(
      screen.getByText('One Save for the dates, grades, goals, fees and short names.')
    ).toBeInTheDocument()
    await userEvent.click(saveButton())
    expect(await screen.findByText('All 2 typed.')).toBeInTheDocument()
    expect(namePuts()).toEqual([[{ cm_id: 5, short_name: 'Family Camp 5', tiny_name: 'FC5' }]])
    expect(toast.success).toHaveBeenCalledWith('Season 2028 saved')
    expect(noSaveButton()).toBe(true)
  })

  it('shows the name on the rows below as it is typed', async () => {
    season([5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    await userEvent.type(await findBox(`${FC5} Short name`), 'Fifth Camp')
    expect(screen.getByRole('textbox', { name: 'Fifth Camp Goal' })).toBeInTheDocument()
  })

  it('draws the rows below with a saved name once every page has it', async () => {
    season([5, FC5, 'family'])
    const { client } = renderSeasonSetup(YEAR)
    // What `SessionNamesGate` keeps for every page: read again before the card's own names are.
    const gate = new QueryObserver(client, {
      queryKey: queryKeys.campSessionGivenNames(),
      queryFn: () => {
        const rows = (backend.names[YEAR] ?? []).map((n): SessionNamesRow => ({
          ...n,
          year: YEAR,
          parent_id: 0,
        }))
        setSessionNames(rows)
        return rows
      },
    })
    const close = gate.subscribe(() => undefined)
    await userEvent.type(await findBox(`${FC5} Short name`), 'Fifth Camp')
    await userEvent.click(saveButton())
    expect(await screen.findByText('All 1 typed.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Fifth Camp Goal' })).toBeInTheDocument()
    close()
  })

  it('waits with Save while a name is too long or taken, and says why beside the box', async () => {
    season([1, FC1, 'family', 'Family Camp 1', 'FC1'], [5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    await userEvent.type(await findBox(`${FC5} Short name`), 'family camp 1')
    expect(box(`${FC5} Short name`)).toBeInvalid()
    expect(screen.getByText('Another session is already "family camp 1".')).toBeInTheDocument()
    expect(
      screen.getByText(`${FC5}: Another session is already "family camp 1".`)
    ).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it('lists a session CampMinder renamed, and keeps its name when told to', async () => {
    season([1, 'Taste of Camp', 'main', 'Taste', '', 'Taste of Camp 1'])
    renderSeasonSetup(YEAR)
    const names = within(await block())
    expect(names.getByText('1 to check')).toBeInTheDocument()
    expect(
      names.getByText('CampMinder called it "Taste of Camp 1" when it got this name.')
    ).toBeInTheDocument()
    await userEvent.click(names.getByRole('button', { name: 'Keep' }))
    expect(names.getByText('Kept')).toBeInTheDocument()
    await userEvent.click(saveButton())
    await waitFor(() => expect(names.queryByText('1 to check')).toBeNull())
    expect(namePuts()).toEqual([[{ cm_id: 1, short_name: 'Taste', tiny_name: '' }]])
  })

  it("keeps what was typed when the server refuses it, in the server's words", async () => {
    season([5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    await userEvent.type(await findBox(`${FC5} Short name`), 'Family Camp 5')
    refusePut('/session-names', 422, 'Session 9: another session is already "Family Camp 5".')
    await userEvent.click(saveButton())
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'Season 2028: Short names not saved: Session 9: another session is already "Family Camp 5".'
      )
    })
    expect(box(`${FC5} Short name`)).toHaveValue('Family Camp 5')
  })

  it('holds no edit for a box typed back to what is stored', async () => {
    season([5, FC5, 'family'])
    const { client } = renderSeasonSetup(YEAR)
    await userEvent.type(await findBox(`${FC5} Short name`), 'x{Backspace}')
    // Somebody else names it meanwhile
    backend.names[YEAR] = (backend.names[YEAR] ?? []).map((n) => ({ ...n, short_name: 'Five' }))
    await client.invalidateQueries({ queryKey: queryKeys.sessionNames(YEAR) })
    await userEvent.click(await screen.findByRole('button', { name: /Change one/ }))
    expect(box(`${FC5} Short name`)).toHaveValue('Five')
  })

  it('forgets what was typed on Cancel', async () => {
    season([5, FC5, 'family'])
    renderSeasonSetup(YEAR)
    await userEvent.type(await findBox(`${FC5} Short name`), 'Five')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(box(`${FC5} Short name`)).toHaveValue('')
    expect(namePuts()).toEqual([])
  })

  it('says so when the names cannot be read', async () => {
    season([5, FC5, 'family'])
    const answer = fetchWithAuth.getMockImplementation()
    fetchWithAuth.mockImplementation((url: string, init?: RequestInit) =>
      url.endsWith('/session-names')
        ? Promise.reject(new Error('down'))
        : (answer?.(url, init) as Promise<Response>)
    )
    renderSeasonSetup(YEAR)
    expect(await screen.findByText(/Failed to load the season: down/)).toBeInTheDocument()
  })
})
