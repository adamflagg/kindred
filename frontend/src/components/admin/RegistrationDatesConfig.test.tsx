/**
 * Tests for RegistrationDatesConfig component
 * TDD: These tests define the expected behavior for the registration dates config UI
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { RegistrationDatesConfig } from './RegistrationDatesConfig'
import { KIT_BTN, KIT_DATE_FIELD } from '../../kit/tokens'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'

// Mock PocketBase
const mockGetFullList = vi.fn()
const mockCreate = vi.fn()
const mockUpdate = vi.fn()

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    collection: () => ({
      getFullList: mockGetFullList,
      create: mockCreate,
      update: mockUpdate,
    }),
    autoCancellation: vi.fn(),
  },
}))

// The aid deadline reads and writes through the season-facts endpoint (fetchWithAuth)
const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status < 400, status, json: () => Promise.resolve(body) }) as Response

/** Serve GET /api/season-facts/{year}; a PUT answers `putResponse`. */
function serveFacts(
  facts: { application_deadline: string | null; locked: boolean },
  putResponse?: Response
) {
  mockFetchWithAuth.mockImplementation((_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT')
      return Promise.resolve(putResponse ?? jsonResponse(200, { year: 2026, ...facts }))
    return Promise.resolve(jsonResponse(200, { year: 2026, ...facts }))
  })
}

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

let lastClient: QueryClient
const createWrapper = (year = 2026) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  lastClient = queryClient

  const mockYearContext: CurrentYearContextType = {
    currentYear: year,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025, 2024],
    isTransitioning: false,
    isYearReady: true,
  }

  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <CurrentYearContext value={mockYearContext}>{children}</CurrentYearContext>
    </QueryClientProvider>
  )
}

// Helper to build config records matching PocketBase shape
const makeConfigRecord = (year: number, key: string, value: string, id = `rec_${year}_${key}`) => ({
  id,
  category: 'registration',
  subcategory: String(year),
  config_key: key,
  value: value,
  metadata: {
    business_category: 'registration',
    component_type: 'date',
    friendly_name: key.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()),
    source: 'default_config',
  },
  description: `Registration date for ${key}`,
  created: '2026-01-01T00:00:00Z',
  updated: '2026-01-01T00:00:00Z',
})

describe('RegistrationDatesConfig', () => {
  beforeEach(() => {
    mockGetFullList.mockReset()
    mockCreate.mockReset()
    mockUpdate.mockReset()
    mockFetchWithAuth.mockReset()
    vi.mocked(toast.error).mockReset()
    serveFacts({ application_deadline: null, locked: false })
  })

  it('renders date inputs for three registration phases', async () => {
    mockGetFullList.mockResolvedValue([])

    render(<RegistrationDatesConfig />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByLabelText(/priority/i)).toBeInTheDocument()
      expect(screen.getByLabelText(/early/i)).toBeInTheDocument()
      expect(screen.getByLabelText(/open/i)).toBeInTheDocument()
    })
  })

  it('draws all four date fields and both saves with the kit look', async () => {
    mockGetFullList.mockResolvedValue([])
    render(<RegistrationDatesConfig />, { wrapper: createWrapper() })

    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(/priority/i), '2025-11-10')
    await waitFor(() => expect(screen.getByLabelText(/aid application deadline/i)).toBeEnabled())
    await user.type(screen.getByLabelText(/aid application deadline/i), '2026-02-01')

    for (const label of [/priority/i, /early/i, /open/i, /aid application deadline/i]) {
      expect(screen.getByLabelText(label)).toHaveClass(...KIT_DATE_FIELD.split(' '))
    }
    expect(screen.getByRole('button', { name: 'Save Dates' }).className).toBe(KIT_BTN)
    expect(screen.getByRole('button', { name: 'Save deadline' }).className).toBe(KIT_BTN)
  })

  it('loads existing dates from config API for selected year', async () => {
    mockGetFullList.mockResolvedValue([
      makeConfigRecord(2026, 'priority_reg_date', '2025-11-10'),
      makeConfigRecord(2026, 'early_reg_date', '2025-11-13'),
      makeConfigRecord(2026, 'open_reg_date', '2025-11-20'),
    ])

    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

    await waitFor(() => {
      expect(screen.getByLabelText(/priority/i)).toHaveValue('2025-11-10')
      expect(screen.getByLabelText(/early/i)).toHaveValue('2025-11-13')
      expect(screen.getByLabelText(/open/i)).toHaveValue('2025-11-20')
    })
  })

  it('saves new dates via config API (creates records)', async () => {
    mockGetFullList.mockResolvedValue([])
    mockCreate.mockResolvedValue({ id: 'new_rec' })

    const user = userEvent.setup()
    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

    // Wait for loading to finish
    await waitFor(() => {
      expect(screen.getByLabelText(/priority/i)).toBeInTheDocument()
    })

    // Fill in dates
    await user.clear(screen.getByLabelText(/priority/i))
    await user.type(screen.getByLabelText(/priority/i), '2025-11-10')

    // Click save
    const saveButton = screen.getByRole('button', { name: /save/i })
    await user.click(saveButton)

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalled()
    })
  })

  it('updates existing dates via config API', async () => {
    mockGetFullList.mockResolvedValue([
      makeConfigRecord(2026, 'priority_reg_date', '2025-11-10', 'existing_1'),
      makeConfigRecord(2026, 'early_reg_date', '2025-11-13', 'existing_2'),
      makeConfigRecord(2026, 'open_reg_date', '2025-11-20', 'existing_3'),
    ])
    mockUpdate.mockResolvedValue({ id: 'existing_1' })

    const user = userEvent.setup()
    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

    await waitFor(() => {
      expect(screen.getByLabelText(/priority/i)).toHaveValue('2025-11-10')
    })

    // Change a date
    await user.clear(screen.getByLabelText(/priority/i))
    await user.type(screen.getByLabelText(/priority/i), '2025-11-09')

    // Click save
    const saveButton = screen.getByRole('button', { name: /save/i })
    await user.click(saveButton)

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith(
        'existing_1',
        expect.objectContaining({
          value: '2025-11-09',
        })
      )
    })
  })

  it('handles empty state (no dates set for year)', async () => {
    mockGetFullList.mockResolvedValue([])

    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2024) })

    await waitFor(() => {
      // All date inputs should be empty
      expect(screen.getByLabelText(/priority/i)).toHaveValue('')
      expect(screen.getByLabelText(/early/i)).toHaveValue('')
      expect(screen.getByLabelText(/open/i)).toHaveValue('')
    })
  })

  it('shows loading state while fetching', () => {
    // Never resolve the promise to keep loading state
    mockGetFullList.mockReturnValue(new Promise(() => {}))

    render(<RegistrationDatesConfig />, { wrapper: createWrapper() })

    expect(screen.getByText(/loading/i)).toBeInTheDocument()
  })

  it('shows the current year in the heading', async () => {
    mockGetFullList.mockResolvedValue([])

    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

    await waitFor(() => {
      expect(screen.getByText(/2026/)).toBeInTheDocument()
    })
  })

  it('invalidates server-side metrics cache after saving dates', async () => {
    const mockFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
    mockGetFullList.mockResolvedValue([
      makeConfigRecord(2026, 'priority_reg_date', '2025-11-10', 'existing_1'),
      makeConfigRecord(2026, 'early_reg_date', '2025-11-13', 'existing_2'),
      makeConfigRecord(2026, 'open_reg_date', '2025-11-20', 'existing_3'),
    ])
    mockUpdate.mockResolvedValue({ id: 'existing_1' })

    const user = userEvent.setup()
    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

    await waitFor(() => {
      expect(screen.getByLabelText(/priority/i)).toHaveValue('2025-11-10')
    })

    // Change a date and save
    await user.clear(screen.getByLabelText(/priority/i))
    await user.type(screen.getByLabelText(/priority/i), '2025-11-09')

    const saveButton = screen.getByRole('button', { name: /save/i })
    await user.click(saveButton)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/metrics/cache/invalidate',
        expect.objectContaining({ method: 'POST' })
      )
    })

    mockFetch.mockRestore()
  })

  it("a date save refreshes Import from last year's cached copy, so Apply never adds the date twice", async () => {
    const mockFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
    mockGetFullList.mockResolvedValue([])
    mockCreate.mockResolvedValue({ id: 'new_1' })
    const user = userEvent.setup()
    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })
    const spy = vi.spyOn(lastClient, 'invalidateQueries')

    await user.type(await screen.findByLabelText(/priority/i), '2025-11-09')
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey))
      expect(keys).toContain(JSON.stringify(['populate-config']))
    })
    mockFetch.mockRestore()
  })

  it('waits for the server cache clear before reporting the save', async () => {
    vi.mocked(toast.success).mockClear()
    let releaseClear: (r: Response) => void = () => {}
    const mockFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockReturnValue(new Promise<Response>((resolve) => (releaseClear = resolve)))
    mockGetFullList.mockResolvedValue([
      makeConfigRecord(2026, 'priority_reg_date', '2025-11-10', 'existing_1'),
      makeConfigRecord(2026, 'early_reg_date', '2025-11-13', 'existing_2'),
      makeConfigRecord(2026, 'open_reg_date', '2025-11-20', 'existing_3'),
    ])
    mockUpdate.mockResolvedValue({ id: 'existing_1' })

    const user = userEvent.setup()
    render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })
    await waitFor(() => {
      expect(screen.getByLabelText(/priority/i)).toHaveValue('2025-11-10')
    })
    await user.clear(screen.getByLabelText(/priority/i))
    await user.type(screen.getByLabelText(/priority/i), '2025-11-09')
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
    releaseClear(new Response('{}'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Registration dates saved'))

    mockFetch.mockRestore()
  })
  describe('the aid application deadline (#3236)', () => {
    it('shows the aid deadline and saves it', async () => {
      mockGetFullList.mockResolvedValue([])
      serveFacts({ application_deadline: '2026-12-01', locked: false })
      const user = userEvent.setup()
      render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

      const field = await screen.findByLabelText('Aid application deadline')
      await waitFor(() => expect(field).toHaveValue('2026-12-01'))
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/season-facts/2026')

      fireEvent.change(field, { target: { value: '2026-12-15' } })
      await user.click(screen.getByRole('button', { name: 'Save deadline' }))

      await waitFor(() => {
        expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/season-facts/2026/aid-deadline', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ application_deadline: '2026-12-15' }),
        })
      })
      // The three registration dates are untouched by a deadline save.
      expect(mockCreate).not.toHaveBeenCalled()
      expect(mockUpdate).not.toHaveBeenCalled()
    })

    it('a locked season shows the deadline read-only', async () => {
      mockGetFullList.mockResolvedValue([])
      serveFacts({ application_deadline: '2026-12-01', locked: true })
      render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

      expect(await screen.findByText('Locked: Round 1 has posted')).toBeInTheDocument()
      const field = screen.getByLabelText('Aid application deadline')
      expect(field).toBeDisabled()
      expect(field).toHaveValue('2026-12-01')
      expect(screen.queryByRole('button', { name: 'Save deadline' })).toBeNull()
      // The phase dates never lock.
      expect(screen.getByLabelText(/priority/i)).not.toBeDisabled()
    })

    it("shows the server's message when the save is refused", async () => {
      mockGetFullList.mockResolvedValue([])
      serveFacts(
        { application_deadline: '2026-12-01', locked: false },
        jsonResponse(409, { detail: 'Round 1 has posted: the deadline is locked.' })
      )
      const user = userEvent.setup()
      render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

      const field = await screen.findByLabelText('Aid application deadline')
      await waitFor(() => expect(field).toHaveValue('2026-12-01'))
      fireEvent.change(field, { target: { value: '2026-12-20' } })
      await user.click(screen.getByRole('button', { name: 'Save deadline' }))

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith('Round 1 has posted: the deadline is locked.')
      )
    })

    it('offers no save when the field is emptied while a deadline is saved', async () => {
      mockGetFullList.mockResolvedValue([])
      serveFacts({ application_deadline: '2026-12-01', locked: false })
      render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

      const field = await screen.findByLabelText('Aid application deadline')
      await waitFor(() => expect(field).toHaveValue('2026-12-01'))
      fireEvent.change(field, { target: { value: '' } })

      expect(screen.queryByRole('button', { name: 'Save deadline' })).toBeNull()
      const puts = mockFetchWithAuth.mock.calls.filter(
        (c) => (c[1] as RequestInit | undefined)?.method === 'PUT'
      )
      expect(puts).toHaveLength(0)
    })

    it('saves a first deadline typed into an empty field', async () => {
      mockGetFullList.mockResolvedValue([])
      serveFacts({ application_deadline: null, locked: false })
      const user = userEvent.setup()
      render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })

      const field = await screen.findByLabelText('Aid application deadline')
      await waitFor(() => expect(field).toBeEnabled())
      fireEvent.change(field, { target: { value: '2026-12-15' } })
      await user.click(screen.getByRole('button', { name: 'Save deadline' }))

      await waitFor(() =>
        expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/season-facts/2026/aid-deadline', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ application_deadline: '2026-12-15' }),
        })
      )
    })

    it('a save refreshes every read of the deadline', async () => {
      mockGetFullList.mockResolvedValue([])
      serveFacts({ application_deadline: null, locked: false })
      const user = userEvent.setup()
      render(<RegistrationDatesConfig />, { wrapper: createWrapper(2026) })
      const spy = vi.spyOn(lastClient, 'invalidateQueries')

      const field = await screen.findByLabelText('Aid application deadline')
      fireEvent.change(field, { target: { value: '2026-12-15' } })
      await user.click(screen.getByRole('button', { name: 'Save deadline' }))

      await waitFor(() => expect(spy).toHaveBeenCalled())
      const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey))
      expect(keys).toContain(JSON.stringify(['season-facts', 2026]))
      // the approved rules (milestones section), the what-ifs, and the reports' received-through default
      expect(keys).toContain(JSON.stringify(['financial-aid', 'rules']))
      expect(keys).toContain(JSON.stringify(['financial-aid', 'scenarios']))
      expect(keys).toContain(JSON.stringify(['financial-aid', 'reports']))
    })
  })
})
