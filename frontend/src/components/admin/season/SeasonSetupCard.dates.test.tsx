/** The season line: the three registration dates and the aid deadline (carried over from RegistrationDatesConfig). */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import toast from 'react-hot-toast'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { KIT_BTN, KIT_DATE, KIT_FIELD_LABEL } from '../../../kit/tokens'
import { noSaveButton, renderSeasonSetup, saveButton } from '../../../test/renderSeasonSetup'
import {
  backend,
  configRow,
  create,
  fetchWithAuth,
  getFullList,
  refusePut,
  resetBackend,
  update,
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

const date = (label: string) => screen.findByLabelText<HTMLInputElement>(label)
const setDate = async (label: string, value: string) => {
  fireEvent.change(await date(label), { target: { value } })
}
const invalidated = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey?: unknown }).queryKey))
const DATES = [
  configRow('registration', 2026, 'priority_reg_date', '2025-11-10', 'existing_1'),
  configRow('registration', 2026, 'early_reg_date', '2025-11-13', 'existing_2'),
  configRow('registration', 2026, 'open_reg_date', '2025-11-20', 'existing_3'),
]
const deadlineIs = (application_deadline: string | null, locked = false) => {
  backend.facts[2026] = { application_deadline, locked, prices: [] }
}

describe('SeasonSetupCard: the season line', () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockReset()
    vi.mocked(toast.success).mockReset()
    resetBackend()
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')))
  })

  it('renders date inputs for three registration phases', async () => {
    renderSeasonSetup()
    for (const label of ['Priority', 'Early', 'Open']) expect(await date(label)).toBeInTheDocument()
  })

  it('draws all four dates and the one Save with the kit look', async () => {
    renderSeasonSetup()
    await setDate('Priority', '2025-11-10')
    await setDate('Aid deadline', '2026-02-01')
    for (const label of ['Priority', 'Early', 'Open', 'Aid deadline'])
      expect(await date(label)).toHaveClass(...KIT_DATE.split(' '))
    expect(saveButton().className).toBe(KIT_BTN)
  })

  it('names each box with the dark field label; "% full" stays a quiet unit', async () => {
    renderSeasonSetup()
    await date('Priority')
    for (const words of ['Priority', 'Early', 'Open', 'Aid deadline', 'Limited at'])
      expect(screen.getByText(words)).toHaveClass(...KIT_FIELD_LABEL.split(' '))
    expect(screen.getByText('% full')).toHaveClass('text-muted-foreground')
  })

  it('loads the dates stored for the selected year', async () => {
    backend.config = [...DATES]
    renderSeasonSetup()
    expect(await date('Priority')).toHaveValue('2025-11-10')
    expect(await date('Early')).toHaveValue('2025-11-13')
    expect(await date('Open')).toHaveValue('2025-11-20')
  })

  it('creates a record for a first date, with the shape its readers know', async () => {
    const user = userEvent.setup()
    renderSeasonSetup()
    await setDate('Priority', '2025-11-10')
    await user.click(saveButton())
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create).toHaveBeenCalledWith({
      category: 'registration',
      subcategory: '2026',
      config_key: 'priority_reg_date',
      value: '2025-11-10',
      metadata: {
        business_category: 'registration',
        component_type: 'date',
        friendly_name: 'Priority Registration',
        source: 'default_config',
      },
      description: 'When priority/alumni registration opens',
    })
  })

  it('updates the record a changed date has, and leaves the other dates alone', async () => {
    backend.config = [...DATES]
    const user = userEvent.setup()
    renderSeasonSetup()
    await setDate('Priority', '2025-11-09')
    await user.click(saveButton())
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        'existing_1',
        expect.objectContaining({ value: '2025-11-09' })
      )
    )
    expect(update).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
  })

  it('shows empty boxes for a year with no dates', async () => {
    renderSeasonSetup(2024)
    for (const label of ['Priority', 'Early', 'Open']) expect(await date(label)).toHaveValue('')
  })

  it('shows the loading state while fetching', () => {
    getFullList.mockReturnValue(new Promise(() => {}))
    renderSeasonSetup()
    expect(screen.getByText(/loading/i)).toBeInTheDocument()
  })

  it('shows the year in the heading', async () => {
    renderSeasonSetup()
    expect(await screen.findByRole('heading', { name: 'Season 2026' })).toBeInTheDocument()
  })

  it('clears the server metrics cache after a date save, and refreshes every metrics read', async () => {
    const user = userEvent.setup()
    const { client } = renderSeasonSetup()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await setDate('Priority', '2025-11-09')
    await user.click(saveButton())
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/metrics/cache/invalidate',
        expect.objectContaining({ method: 'POST' })
      )
    )
    await waitFor(() => expect(invalidated(spy)).toContain('["metrics"]'))
  })

  it("a date save refreshes Copy's own cached read, so a Copy never adds the date twice", async () => {
    const user = userEvent.setup()
    const { client } = renderSeasonSetup()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await setDate('Priority', '2025-11-09')
    await user.click(saveButton())
    await waitFor(() => expect(invalidated(spy)).toContain('["populate-config"]'))
  })

  it('waits for the server cache to clear before reporting the save', async () => {
    let releaseClear: (r: Response) => void = () => {}
    vi.mocked(globalThis.fetch).mockReturnValue(
      new Promise<Response>((resolve) => (releaseClear = resolve))
    )
    const user = userEvent.setup()
    renderSeasonSetup()
    await setDate('Priority', '2025-11-09')
    await user.click(saveButton())
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
    releaseClear(new Response('{}'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Season 2026 saved'))
  })

  it('an emptied date offers no save, and comes back when staff leave the box', async () => {
    backend.config = [...DATES]
    renderSeasonSetup()
    await setDate('Priority', '')
    expect(await date('Priority')).toHaveValue('')
    expect(noSaveButton()).toBe(true)
    fireEvent.blur(await date('Priority'))
    expect(await date('Priority')).toHaveValue('2025-11-10')
  })

  describe('the aid application deadline (#3236)', () => {
    const deadlinePut = (value: string) => [
      '/api/season-facts/2026/aid-deadline',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ application_deadline: value }),
      },
    ]

    it('shows the aid deadline and saves it, leaving the registration dates alone', async () => {
      deadlineIs('2026-12-01')
      const user = userEvent.setup()
      renderSeasonSetup()
      expect(await date('Aid deadline')).toHaveValue('2026-12-01')
      expect(fetchWithAuth).toHaveBeenCalledWith('/api/season-facts/2026')
      await setDate('Aid deadline', '2026-12-15')
      await user.click(saveButton())
      await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith(...deadlinePut('2026-12-15')))
      expect(create).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    })

    it('a locked season shows the deadline read-only', async () => {
      deadlineIs('2026-12-01', true)
      renderSeasonSetup()
      const field = await date('Aid deadline')
      expect(screen.getByText(/Round 1 has posted/)).toBeInTheDocument()
      expect(field).toBeDisabled()
      expect(field).toHaveValue('2026-12-01')
      expect(noSaveButton()).toBe(true)
      // The phase dates never lock.
      expect(await date('Priority')).toBeEnabled()
    })

    it("shows the server's message when the save is refused, and keeps the edit", async () => {
      deadlineIs('2026-12-01')
      refusePut('/aid-deadline', 409, 'Round 1 has posted: the deadline is locked.')
      const user = userEvent.setup()
      renderSeasonSetup()
      await setDate('Aid deadline', '2026-12-20')
      await user.click(saveButton())
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Season 2026: Aid deadline not saved: Round 1 has posted: the deadline is locked.'
        )
      )
      expect(await date('Aid deadline')).toHaveValue('2026-12-20')
    })

    it('offers no save when the field is emptied while a deadline is saved', async () => {
      deadlineIs('2026-12-01')
      renderSeasonSetup()
      await setDate('Aid deadline', '')
      expect(noSaveButton()).toBe(true)
    })

    it('saves a first deadline typed into an empty field', async () => {
      const user = userEvent.setup()
      renderSeasonSetup()
      await setDate('Aid deadline', '2026-12-15')
      await user.click(saveButton())
      await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith(...deadlinePut('2026-12-15')))
    })

    it('a save refreshes every read of the deadline', async () => {
      const user = userEvent.setup()
      const { client } = renderSeasonSetup()
      const spy = vi.spyOn(client, 'invalidateQueries')
      await setDate('Aid deadline', '2026-12-15')
      await user.click(saveButton())
      await waitFor(() => expect(toast.success).toHaveBeenCalled())
      // The approved rules (milestones section), the what-ifs, and the reports' received-through default.
      expect(invalidated(spy)).toEqual(
        expect.arrayContaining([
          '["season-facts"]',
          '["financial-aid","rules"]',
          '["financial-aid","scenarios"]',
          '["financial-aid","reports"]',
        ])
      )
    })
  })
})
