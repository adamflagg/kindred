import { render, screen, waitFor } from '@testing-library/react'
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
vi.mock('../../lib/pocketbase', () => ({ pb: { collection: mockCollection } }))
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

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

// One main (anchors the summer window) + two scit (CIT/SIT) + one tli, all summer dates.
// TLI start must fall within the main-session window for the window-gate to pass.
const sessions = [
  {
    cm_id: 1001,
    name: 'Session 2',
    session_type: 'main',
    start_date: '2026-06-15',
    end_date: '2026-08-03',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 9236361,
    name: 'Counselor In-Training',
    session_type: 'scit',
    start_date: '2026-06-07',
    end_date: '2026-07-03',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 9236368,
    name: 'Specialist In-Training',
    session_type: 'scit',
    start_date: '2026-06-07',
    end_date: '2026-07-03',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 9274420,
    name: 'Teen Leadership Institute',
    session_type: 'tli',
    start_date: '2026-07-10',
    end_date: '2026-08-02',
    year: 2026,
    parent_id: null,
  },
]
const budget = [
  {
    id: 'b_scit',
    category: 'budget',
    subcategory: '2026',
    config_key: 'type_scit',
    value: { participant_goal: 50 },
  },
]
const gradeConfig = [
  {
    id: 'g_scit',
    category: 'session_availability',
    subcategory: '2026',
    config_key: 'type_scit',
    value: { min_grade: 12, max_grade: 12, capacity_override: null },
  },
]

describe('SessionConfigTable — teen rows', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // CIT and SIT share one price: both sessions carry it.
    const price = (cm_id: number, p: number | null) => ({
      cm_id,
      price: p,
      family_rate_standard: null,
      family_rate_infant: null,
    })
    mockFetchWithAuth.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            year: 2026,
            application_deadline: null,
            locked: false,
            prices: [price(9236361, 1500), price(9236368, 1500), price(9274420, null)],
          }),
      })
    )
    mockCollection.mockReturnValue({
      getFullList: mockGetFullList,
      update: mockUpdate,
      create: mockCreate,
    })
  })

  it('collapses CIT+SIT into one SCIT row and renders a TLI row', async () => {
    mockGetFullList
      .mockResolvedValueOnce(sessions) // useAdminSessions
      .mockResolvedValueOnce([]) // grade config
      .mockResolvedValueOnce([]) // threshold
      .mockResolvedValueOnce(budget) // budget config
    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => expect(screen.getByText('Session 2')).toBeInTheDocument())
    expect(screen.getAllByText(/^SCIT$/)).toHaveLength(1) // not two
    expect(screen.getByText(/^TLI$/)).toBeInTheDocument()
    expect(screen.getByText(/teen programs/i)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByDisplayValue('1500')).toBeInTheDocument()) // SCIT price, one for CIT and SIT
  })

  it('notes on the SCIT row when the CIT and SIT prices differ (a save writes one price to both)', async () => {
    const price = (cm_id: number, p: number | null) => ({
      cm_id,
      price: p,
      family_rate_standard: null,
      family_rate_infant: null,
    })
    mockFetchWithAuth.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            year: 2026,
            application_deadline: null,
            locked: false,
            prices: [price(9236361, 1500), price(9236368, 1600), price(9274420, null)],
          }),
      })
    )
    mockGetFullList
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(budget)
    renderWithProviders(<SessionConfigTable />)

    expect(await screen.findByText(/fees differ/i)).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: /SCIT/ })).toHaveTextContent(/fees differ/i)
  })

  describe('a teen row whose member prices differ', () => {
    const mockPrices = (citPrice: number | null, sitPrice: number | null, locked: boolean) => {
      const price = (cm_id: number, p: number | null) => ({
        cm_id,
        price: p,
        family_rate_standard: null,
        family_rate_infant: null,
      })
      mockFetchWithAuth.mockImplementation(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              year: 2026,
              application_deadline: null,
              locked,
              prices: [price(9236361, citPrice), price(9236368, sitPrice), price(9274420, null)],
            }),
        })
      )
      mockGetFullList
        .mockResolvedValueOnce(sessions)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(budget)
    }
    const priceGets = () =>
      mockFetchWithAuth.mock.calls.filter(
        (c) => (c[1] as RequestInit | undefined)?.method === 'PUT'
      )

    it('enables Save with no edit and writes the shown price to the differing session', async () => {
      const user = userEvent.setup()
      mockPrices(1500, 1600, false)
      renderWithProviders(<SessionConfigTable />)
      await screen.findByText(/fees differ/i)
      const save = await screen.findByText(/save config/i)
      await user.click(save)
      await waitFor(() => {
        const puts = priceGets()
        expect(puts).toHaveLength(1)
        const body = JSON.parse((puts[0]![1] as RequestInit).body as string) as {
          prices: Array<{ cm_id: number; price: number | null }>
        }
        expect(body.prices.map((r) => [r.cm_id, r.price])).toEqual([[9236368, 1500]])
      })
    })

    it('never wipes a stored price when the shown (first) price is blank', async () => {
      const user = userEvent.setup()
      mockPrices(null, 1500, false)
      renderWithProviders(<SessionConfigTable />)
      await screen.findByText(/fees differ/i)
      expect(screen.queryByText(/save config/i)).toBeNull()
      const goal = await screen.findByRole('spinbutton', { name: /SCIT.*Goal/ })
      await user.clear(goal)
      await user.type(goal, '40')
      await user.click(screen.getByText(/save config/i))
      await waitFor(() =>
        expect(mockCreate.mock.calls.length + mockUpdate.mock.calls.length).toBeGreaterThan(0)
      )
      expect(priceGets()).toHaveLength(0)
    })

    it('leaves Save hidden when the members agree and nothing is edited', async () => {
      mockPrices(1500, 1500, false)
      renderWithProviders(<SessionConfigTable />)
      await waitFor(() => expect(screen.getByDisplayValue('1500')).toBeInTheDocument())
      expect(screen.queryByText(/save config/i)).toBeNull()
    })

    // Scan finding on round 5 (owner, scan decision 3: a session with no fee yet takes its first after Round 1):
    // a locked teen row keeps the fee already set, and Save gives that fee to the member that has none.
    it.each([
      ['CIT priced, SIT not', 1500, null, 9236368],
      ['SIT priced, CIT not', null, 1500, 9236361],
    ])(
      'in a locked season gives the set fee to the member with none (%s)',
      async (_label, cit, sit, unpriced) => {
        const user = userEvent.setup()
        mockPrices(cit, sit, true)
        renderWithProviders(<SessionConfigTable />)
        await screen.findByText(/fees differ/i)
        const fee = screen.getByRole('spinbutton', { name: /SCIT.*Fee/ })
        expect(fee).toBeDisabled()
        expect(fee).toHaveValue(1500)
        await user.click(await screen.findByText(/save config/i))
        await waitFor(() => {
          const puts = priceGets()
          expect(puts).toHaveLength(1)
          const body = JSON.parse((puts[0]![1] as RequestInit).body as string) as {
            prices: Array<{ cm_id: number; price: number | null }>
          }
          expect(body.prices.map((r) => [r.cm_id, r.price])).toEqual([[unpriced, 1500]])
        })
      }
    )

    it('does not enable Save or send a price PUT in a locked season', async () => {
      mockPrices(1500, 1600, true)
      renderWithProviders(<SessionConfigTable />)
      await screen.findByText(/fees differ/i)
      expect(screen.queryByText(/save config/i)).toBeNull()
      expect(priceGets()).toHaveLength(0)
    })
  })

  it('shows no note when the CIT and SIT prices agree', async () => {
    mockGetFullList
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(budget)
    renderWithProviders(<SessionConfigTable />)
    await waitFor(() => expect(screen.getByDisplayValue('1500')).toBeInTheDocument())
    expect(screen.queryByText(/fees differ/i)).toBeNull()
  })

  it('shows editable grade selects for teen rows', async () => {
    mockGetFullList
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(budget)
    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => expect(screen.getByText(/^SCIT$/)).toBeInTheDocument())
    // main(2) + SCIT(2) + TLI(2) = 6 grade selects
    const selects = screen.getAllByRole('combobox')
    expect(selects).toHaveLength(6)
  })

  it('saves teen grade under config_key=type_scit in session_availability', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce([]) // no existing grade → create path
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
    mockCreate.mockResolvedValue({})
    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => expect(screen.getByText(/^SCIT$/)).toBeInTheDocument())

    // SCIT min-grade select: aria-labelledby includes 'session-type_scit col-min-grade'
    const selects = screen.getAllByRole('combobox')
    const scitMin = selects.find(
      (s) =>
        s.getAttribute('aria-labelledby')?.includes('session-type_scit') &&
        s.getAttribute('aria-labelledby')?.includes('col-min-grade')
    )
    expect(scitMin).toBeDefined()
    await user.selectOptions(scitMin!, '12')

    await user.click(screen.getByText(/save/i))

    await waitFor(() => {
      const grade = mockCreate.mock.calls.find(
        (c) =>
          (c[0] as Record<string, unknown>)['config_key'] === 'type_scit' &&
          (c[0] as Record<string, unknown>)['category'] === 'session_availability'
      )
      expect(grade).toBeDefined()
      const gradeArg = grade![0] as { value: { min_grade: number } }
      expect(gradeArg.value.min_grade).toBe(12)
    })
  })

  it('populates teen grade selects from type_scit config', async () => {
    mockGetFullList
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce(gradeConfig) // grade config (incl type_scit)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(budget)
    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => expect(screen.getByText(/^SCIT$/)).toBeInTheDocument())
    const selects = screen.getAllByRole('combobox')
    const scitMin = selects.find(
      (s) =>
        s.getAttribute('aria-labelledby')?.includes('session-type_scit') &&
        s.getAttribute('aria-labelledby')?.includes('col-min-grade')
    ) as HTMLSelectElement | undefined
    expect(scitMin).toBeDefined()
    expect((scitMin as HTMLSelectElement).value).toBe('12')
  })

  it('saves one SCIT price onto both the CIT and the SIT session', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(budget)
    renderWithProviders(<SessionConfigTable />)

    const price = await screen.findByRole('spinbutton', { name: /SCIT.*Fee$/ })
    await waitFor(() => expect(price).toHaveValue(1500))
    await user.clear(price)
    await user.type(price, '1600')
    await user.click(screen.getByText(/save config/i))

    await waitFor(() => {
      const put = mockFetchWithAuth.mock.calls.find(
        (c) => (c[1] as RequestInit | undefined)?.method === 'PUT'
      )
      expect(put).toBeDefined()
      const body = JSON.parse((put![1] as RequestInit).body as string) as {
        prices: Array<{ cm_id: number; price: number | null }>
      }
      expect(body.prices.map((r) => [r.cm_id, r.price])).toEqual([
        [9236361, 1600],
        [9236368, 1600],
      ])
    })
  })
})
