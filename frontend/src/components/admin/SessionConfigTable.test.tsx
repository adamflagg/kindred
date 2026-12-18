import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SessionConfigTable } from './SessionConfigTable'
import { queryKeys } from '../../utils/queryKeys'

// Mock pocketbase client
const { mockGetFullList, mockUpdate, mockCreate, mockCollection } = vi.hoisted(() => ({
  mockGetFullList: vi.fn(),
  mockUpdate: vi.fn(),
  mockCreate: vi.fn(),
  mockCollection: vi.fn(),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: mockCollection, authStore: { token: '' } },
}))

// Mock useCurrentYear
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026 }),
}))

// Prices read and write through the season-facts endpoint (fetchWithAuth), which also says which sessions are not
// running this year (`not_running`), so the screen reads no aid rules of its own.
const { mockFetchWithAuth } = vi.hoisted(() => ({ mockFetchWithAuth: vi.fn() }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status < 400, status, json: () => Promise.resolve(body) }) as Response

interface PriceRow {
  cm_id: number
  price: number | null
  family_rate_standard: number | null
  family_rate_infant: number | null
  not_running: boolean
  placeholder: boolean
  cancelled: boolean
  inherits_from?: number | null
}
const priceRow = (
  cm_id: number,
  price: number | null = null,
  extra: { not_running?: boolean; placeholder?: boolean } = {}
): PriceRow => ({
  cm_id,
  price,
  family_rate_standard: null,
  family_rate_infant: null,
  not_running: extra.not_running ?? false,
  placeholder: extra.placeholder ?? false,
  cancelled: false,
})

/** Serve GET /api/season-facts/2026; a PUT answers with the same facts. */
function serveFacts(facts: { locked: boolean; prices: PriceRow[] }) {
  mockFetchWithAuth.mockImplementation(() =>
    Promise.resolve(jsonResponse(200, { year: 2026, application_deadline: null, ...facts }))
  )
}

const putCalls = () =>
  mockFetchWithAuth.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')

// Mock useAuth (needed by useAdminSessions auth guard)
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: '1' }, isLoading: false }),
}))

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = createTestQueryClient()
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

// Sample session data
const mockSessions = [
  {
    cm_id: 1001,
    name: 'Starter Camp',
    session_type: 'main',
    start_date: '2026-06-10',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 1002,
    name: 'Session 2',
    session_type: 'main',
    start_date: '2026-06-15',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 1003,
    name: 'Session 2a',
    session_type: 'embedded',
    start_date: '2026-06-15',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 2001,
    name: 'AG Session 2',
    session_type: 'ag',
    start_date: '2026-06-15',
    year: 2026,
    parent_id: 1002,
  },
  {
    cm_id: 3001,
    name: 'Quest Adventure',
    session_type: 'quest',
    start_date: '2026-07-01',
    year: 2026,
    parent_id: null,
  },
  // Every running session is listed; this one is a Family Camp weekend.
  {
    cm_id: 4001,
    name: 'Family Weekend',
    session_type: 'family',
    start_date: '2026-09-11',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 1004,
    name: 'Session 4',
    session_type: 'main',
    start_date: '2026-07-20',
    year: 2026,
    parent_id: null,
    retired_at: '2026-11-03 02:00:00.000Z',
  },
]

// Sample existing grade eligibility config records
const mockGradeConfigRecords = [
  {
    id: 'cfg1',
    category: 'session_availability',
    subcategory: '2026',
    config_key: '1001',
    value: {
      min_grade: 2,
      max_grade: 6,
      capacity_override: null,
    },
  },
]

// Sample existing budget config records
const mockBudgetConfigRecords = [
  {
    id: 'budget1',
    category: 'budget',
    subcategory: '2026',
    config_key: 'session_1001',
    value: { participant_goal: 150 },
  },
  {
    id: 'budget2',
    category: 'budget',
    subcategory: '2026',
    config_key: 'session_1002',
    value: { participant_goal: 200 },
  },
]

describe('SessionConfigTable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    serveFacts({ locked: false, prices: [priceRow(1001, 3500), priceRow(1002, 7000)] })
    mockCollection.mockReturnValue({
      getFullList: mockGetFullList,
      update: mockUpdate,
      create: mockCreate,
    })
  })

  it('renders loading state initially', () => {
    mockGetFullList.mockReturnValue(new Promise(() => {}))
    renderWithProviders(<SessionConfigTable />)
    expect(screen.getByText(/loading/i)).toBeInTheDocument()
  })

  it('renders all column headers in a single table', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions) // sessions
      .mockResolvedValueOnce(mockGradeConfigRecords) // grade config
      .mockResolvedValueOnce([]) // threshold
      .mockResolvedValueOnce(mockBudgetConfigRecords) // budget config

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Session')).toBeInTheDocument()
      expect(screen.getByText('Min Grade')).toBeInTheDocument()
      expect(screen.getByText('Max Grade')).toBeInTheDocument()
      expect(screen.getByText('Cap. Override')).toBeInTheDocument()
      expect(screen.getByText('Participant Goal')).toBeInTheDocument()
      expect(screen.getByText('Fee')).toBeInTheDocument()
    })
  })

  it('renders session rows after data loads', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
      expect(screen.getByText('Session 2')).toBeInTheDocument()
      expect(screen.getByText('Session 2a')).toBeInTheDocument()
    })
  })

  it('renders AG sessions in the Summer section', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('AG Session 2')).toBeInTheDocument()
    })
    // Owner, round 5: "AG should go with summer camp not its own thing".
    expect(screen.queryByText(/ag sessions/i)).toBeNull()
    expect(
      screen.getByText('Summer').compareDocumentPosition(screen.getByText('AG Session 2')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('renders quest sessions in a separate section', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Quest Adventure')).toBeInTheDocument()
    })
    expect(screen.getByText(/quests/i)).toBeInTheDocument()
  })

  it('populates grade selects from existing config', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    const selects = screen.getAllByRole('combobox')
    const hasValue2 = selects.some((s) => (s as HTMLSelectElement).value === '2')
    const hasValue6 = selects.some((s) => (s as HTMLSelectElement).value === '6')
    expect(hasValue2).toBe(true)
    expect(hasValue6).toBe(true)
  })

  it('populates budget inputs from existing config', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    const inputs = screen.getAllByRole('spinbutton')
    const hasValue150 = inputs.some((input) => (input as HTMLInputElement).value === '150')
    const hasValue3500 = inputs.some((input) => (input as HTMLInputElement).value === '3500')
    expect(hasValue150).toBe(true)
    expect(hasValue3500).toBe(true)
  })

  it('renders threshold input', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([
        {
          id: 'thr1',
          category: 'session_availability',
          subcategory: '2026',
          config_key: 'limited_threshold',
          value: 80,
        },
      ])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText(/limited.*threshold/i)).toBeInTheDocument()
    })
  })

  it('shows save button only when grade changes are made', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    expect(screen.queryByText(/save/i)).not.toBeInTheDocument()

    const selects = screen.getAllByRole('combobox')
    await user.selectOptions(selects[0]!, '3')

    expect(screen.getByText(/save/i)).toBeInTheDocument()
  })

  it('shows save button only when budget changes are made', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    expect(screen.queryByText(/save/i)).not.toBeInTheDocument()

    // Change a budget input
    // inputs[0] = threshold, inputs[1] = capacity_override, inputs[2] = participant_goal
    const inputs = screen.getAllByRole('spinbutton')
    await user.clear(inputs[2]!)
    await user.type(inputs[2]!, '175')

    expect(screen.getByText(/save/i)).toBeInTheDocument()
  })

  it('saves both grade and budget config on button click', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Change a grade value
    const selects = screen.getAllByRole('combobox')
    await user.selectOptions(selects[0]!, '3')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      const totalCalls = mockUpdate.mock.calls.length + mockCreate.mock.calls.length
      expect(totalCalls).toBeGreaterThan(0)
    })
  })

  it('saves budget config with correct category and key format', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])

    mockCreate.mockResolvedValue({})

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // In combined table: inputs[0] = threshold, then each row has
    // capacity_override, participant_goal, price.
    // So participant_goal for first row is inputs[2]
    const inputs = screen.getAllByRole('spinbutton')
    await user.type(inputs[2]!, '100')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    // Wait for the budget create specifically (grade creates fire first)
    await waitFor(() => {
      const budgetCreate = mockCreate.mock.calls.find(
        (call) => (call[0] as Record<string, unknown>)['category'] === 'budget'
      )
      expect(budgetCreate).toBeDefined()
      expect((budgetCreate![0] as Record<string, unknown>)['config_key']).toMatch(/^session_/)
    })
  })

  it('saves grade config with correct category and key format', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])

    mockCreate.mockResolvedValue({})

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Change a grade value
    const selects = screen.getAllByRole('combobox')
    await user.selectOptions(selects[0]!, '3')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalled()
    })

    // Find the grade config create call
    const gradeCreate = mockCreate.mock.calls.find(
      (call) => (call[0] as Record<string, unknown>)['category'] === 'session_availability'
    )
    expect(gradeCreate).toBeDefined()
  })

  it('uses update for existing grade config records', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords) // cfg1 for session 1001
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    const selects = screen.getAllByRole('combobox')
    await user.selectOptions(selects[0]!, '3')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      const updateCalls = mockUpdate.mock.calls
      const configUpdate = updateCalls.find((call) => call[0] === 'cfg1')
      expect(configUpdate).toBeDefined()
    })
  })

  it('uses update for existing budget config records', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords) // budget1 for session_1001

    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Change budget value for first session
    // inputs[0] = threshold, inputs[1] = capacity_override, inputs[2] = participant_goal
    const inputs = screen.getAllByRole('spinbutton')
    await user.clear(inputs[2]!)
    await user.type(inputs[2]!, '175')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      const updateCalls = mockUpdate.mock.calls
      const budgetUpdate = updateCalls.find((call) => call[0] === 'budget1')
      expect(budgetUpdate).toBeDefined()
    })
  })

  it('a goal save keeps every other key the budget row holds (the old fee waits for the carry)', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          ...mockBudgetConfigRecords[0],
          value: { participant_goal: 150, session_fee: 4100, note: 'kept' },
        },
        mockBudgetConfigRecords[1],
      ])
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    renderWithProviders(<SessionConfigTable />)
    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    const inputs = screen.getAllByRole('spinbutton')
    await user.clear(inputs[2]!)
    await user.type(inputs[2]!, '175')
    await user.click(screen.getByText(/save/i))

    await waitFor(() => {
      const budgetUpdate = mockUpdate.mock.calls.find((call) => call[0] === 'budget1')
      expect(budgetUpdate).toBeDefined()
      expect((budgetUpdate![1] as { value: unknown }).value).toEqual({
        participant_goal: 175,
        session_fee: 4100,
        note: 'kept',
      })
    })
  })

  it('renders header and description', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText(/session config/i)).toBeInTheDocument()
    })
  })

  it('resets threshold to default when no threshold record exists', async () => {
    const queryClient = createTestQueryClient()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([
        {
          id: 'thr1',
          category: 'session_availability',
          subcategory: '2026',
          config_key: 'limited_threshold',
          value: 65,
        },
      ])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )

    await waitFor(() => {
      const thresholdInput = screen.getByLabelText<HTMLInputElement>(/limited.*threshold/i)
      expect(thresholdInput.value).toBe('65')
    })

    // Simulate year change with no threshold
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    await queryClient.invalidateQueries()

    rerender(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )

    await waitFor(() => {
      const thresholdInput = screen.getByLabelText<HTMLInputElement>(/limited.*threshold/i)
      expect(thresholdInput.value).toBe('80')
    })
  })

  it('grade selects have options for grades 2-12 with ordinal labels', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    const selects = screen.getAllByRole('combobox')
    const firstSelect = selects[0] as HTMLSelectElement
    const options = Array.from(firstSelect.options)

    // First option is the empty "unset" option
    expect(options[0]!.value).toBe('')
    // Grades 2-12 should follow
    expect(options).toHaveLength(12) // 1 empty + 11 grades (2-12)
    expect(options[1]!.value).toBe('2')
    expect(options[1]!.textContent).toBe('2nd')
    expect(options[11]!.value).toBe('12')
    expect(options[11]!.textContent).toBe('12th')
  })

  it('inputs start empty by default when no config exists', async () => {
    serveFacts({ locked: false, prices: [priceRow(1001), priceRow(1002)] }) // no price entered
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce([]) // no grade config
      .mockResolvedValueOnce([]) // no threshold
      .mockResolvedValueOnce([]) // no budget config

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // All number inputs (except threshold which defaults to 80) should be empty
    const inputs = screen.getAllByRole('spinbutton')
    for (let i = 1; i < inputs.length; i++) {
      expect((inputs[i] as HTMLInputElement).value).toBe('')
    }
  })

  it('calls create (not update) for threshold when no record exists', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([]) // no threshold
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({ id: 'new-thr-1' })

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    const thresholdInput = screen.getByLabelText(/limited.*threshold/i)
    await user.clear(thresholdInput)
    await user.type(thresholdInput, '90')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      const createCalls = mockCreate.mock.calls
      const thresholdCreate = createCalls.find(
        (call) => (call[0] as Record<string, unknown>)['config_key'] === 'limited_threshold'
      )
      expect(thresholdCreate).toBeDefined()
    })
  })

  it('calls update (not create) for threshold when record exists', async () => {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([
        {
          id: 'thr1',
          category: 'session_availability',
          subcategory: '2026',
          config_key: 'limited_threshold',
          value: 80,
        },
      ])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    const thresholdInput = screen.getByLabelText(/limited.*threshold/i)
    await user.clear(thresholdInput)
    await user.type(thresholdInput, '90')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      const updateCalls = mockUpdate.mock.calls
      const thresholdUpdate = updateCalls.find((call) => call[0] === 'thr1')
      expect(thresholdUpdate).toBeDefined()
      expect((thresholdUpdate![1] as Record<string, unknown>)['config_key']).toBe(
        'limited_threshold'
      )
      expect((thresholdUpdate![1] as Record<string, unknown>)['value']).toBe(90)
    })

    // Verify create was NOT called for the threshold
    const thresholdCreate = mockCreate.mock.calls.find(
      (call) => (call[0] as Record<string, unknown>)['config_key'] === 'limited_threshold'
    )
    expect(thresholdCreate).toBeUndefined()
  })

  it('looks up grade configId from query data at save time, not stale row state', async () => {
    const user = userEvent.setup()
    const queryClient = createTestQueryClient()

    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords) // cfg1 for session 1001
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Make a change to trigger save button
    const selects = screen.getAllByRole('combobox')
    await user.selectOptions(selects[0]!, '3')

    // Simulate config records refetch with a NEW record ID (as if record was recreated)
    const updatedGradeConfigRecords = [
      {
        id: 'cfg1-recreated',
        category: 'session_availability',
        subcategory: '2026',
        config_key: '1001',
        value: { min_grade: 2, max_grade: 6, capacity_override: null },
      },
    ]
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(updatedGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)

    await queryClient.invalidateQueries()
    rerender(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Re-make the change (rows were rebuilt from fresh data)
    const selectsAfter = screen.getAllByRole('combobox')
    await user.selectOptions(selectsAfter[0]!, '4')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      // Should use the NEW record ID 'cfg1-recreated' from fresh query data
      const updateCalls = mockUpdate.mock.calls
      const freshUpdate = updateCalls.find((call) => call[0] === 'cfg1-recreated')
      expect(freshUpdate).toBeDefined()
      expect((freshUpdate![1] as Record<string, unknown>)['config_key']).toBe('1001')
    })

    // Verify the stale ID was NOT used
    const staleUpdate = mockUpdate.mock.calls.find((call) => call[0] === 'cfg1')
    expect(staleUpdate).toBeUndefined()
  })

  it('looks up budget configId from query data at save time, not stale row state', async () => {
    const user = userEvent.setup()
    const queryClient = createTestQueryClient()

    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords) // budget1 for session_1001

    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Make a change
    // inputs[0] = threshold, inputs[1] = capacity_override, inputs[2] = participant_goal
    const inputs = screen.getAllByRole('spinbutton')
    await user.clear(inputs[2]!)
    await user.type(inputs[2]!, '175')

    // Simulate budget records refetch with a NEW record ID
    const updatedBudgetConfigRecords = [
      {
        id: 'budget1-recreated',
        category: 'budget',
        subcategory: '2026',
        config_key: 'session_1001',
        value: { participant_goal: 150 },
      },
      mockBudgetConfigRecords[1],
    ]
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(updatedBudgetConfigRecords)

    await queryClient.invalidateQueries()
    rerender(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Re-make the change (rows were rebuilt from fresh data)
    const inputsAfter = screen.getAllByRole('spinbutton')
    await user.clear(inputsAfter[2]!)
    await user.type(inputsAfter[2]!, '180')

    const saveButton = screen.getByText(/save/i)
    await user.click(saveButton)

    await waitFor(() => {
      // Should use the NEW record ID 'budget1-recreated' from fresh query data
      const updateCalls = mockUpdate.mock.calls
      const freshUpdate = updateCalls.find((call) => call[0] === 'budget1-recreated')
      expect(freshUpdate).toBeDefined()
      expect((freshUpdate![1] as Record<string, unknown>)['config_key']).toBe('session_1001')
    })

    // Verify the stale ID was NOT used
    const staleUpdate = mockUpdate.mock.calls.find((call) => call[0] === 'budget1')
    expect(staleUpdate).toBeUndefined()
  })

  it('invalidates forecast + availability queries on save so config edits propagate', async () => {
    const user = userEvent.setup()
    const queryClient = createTestQueryClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    render(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByText('Starter Camp')).toBeInTheDocument())

    const selects = screen.getAllByRole('combobox')
    await user.selectOptions(selects[0]!, '3')
    await user.click(screen.getByText(/save/i))

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey)
      // Exact root keys, not substrings — must match queryKeys.forecastRoot() /
      // sessionAvailabilityRoot() so invalidation can't silently drift.
      expect(keys).toContainEqual(['metrics', 'forecast'])
      expect(keys).toContainEqual(['session-availability'])
      // Analytics › Today reads the same goals and beds (#3207 PR 8)
      expect(keys).toContainEqual(['metrics', 'today'])
    })
  })

  // Forecast responses are also held in the API's 2 h server-side metrics_cache,
  // so a client-side invalidation alone refetches the stale cached body. The
  // server cache must be cleared, and cleared BEFORE the forecast refetch fires.
  async function saveOneGradeEdit(queryClient: QueryClient) {
    const user = userEvent.setup()
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    render(
      <QueryClientProvider client={queryClient}>
        <SessionConfigTable />
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByText('Starter Camp')).toBeInTheDocument())

    const selects = screen.getAllByRole('combobox')
    await user.selectOptions(selects[0]!, '3')
    await user.click(screen.getByText(/save/i))
  }

  const forecastInvalidated = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.some(
      (c) => JSON.stringify((c[0] as { queryKey?: unknown }).queryKey) === '["metrics","forecast"]'
    )

  it('clears the server metrics cache before refetching forecast on save', async () => {
    const queryClient = createTestQueryClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    let releaseServerInvalidate: () => void = () => {}
    vi.mocked(globalThis.fetch).mockImplementation((input) => {
      if (String(input) === '/api/metrics/cache/invalidate') {
        return new Promise<Response>((resolve) => {
          releaseServerInvalidate = () => resolve(new Response('{"cleared":1}'))
        })
      }
      return Promise.resolve(new Response('{}'))
    })

    await saveOneGradeEdit(queryClient)

    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/metrics/cache/invalidate',
        expect.objectContaining({ method: 'POST' })
      )
    )
    // Server cache still clearing — a forecast refetch now would read stale data.
    expect(forecastInvalidated(invalidateSpy)).toBe(false)

    releaseServerInvalidate()
    await waitFor(() => expect(forecastInvalidated(invalidateSpy)).toBe(true))
  })

  it('still invalidates client queries when the server cache clear fails', async () => {
    const queryClient = createTestQueryClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    vi.mocked(globalThis.fetch).mockImplementation((input) =>
      String(input) === '/api/metrics/cache/invalidate'
        ? Promise.reject(new Error('network down'))
        : Promise.resolve(new Response('{}'))
    )

    await saveOneGradeEdit(queryClient)

    await waitFor(() => expect(forecastInvalidated(invalidateSpy)).toBe(true))
  })

  describe('accessibility: aria-labels on form controls', () => {
    beforeEach(() => {
      mockGetFullList
        .mockResolvedValueOnce(mockSessions)
        .mockResolvedValueOnce(mockGradeConfigRecords)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(mockBudgetConfigRecords)
    })

    it('column headers have id attributes', async () => {
      renderWithProviders(<SessionConfigTable />)

      await waitFor(() => {
        expect(screen.getByText('Starter Camp')).toBeInTheDocument()
      })

      expect(document.getElementById('col-min-grade')).toHaveTextContent('Min Grade')
      expect(document.getElementById('col-max-grade')).toHaveTextContent('Max Grade')
      expect(document.getElementById('col-cap-override')).toHaveTextContent('Cap. Override')
      expect(document.getElementById('col-participant-goal')).toHaveTextContent('Participant Goal')
      expect(document.getElementById('col-fee')).toHaveTextContent('Fee')
      expect(document.getElementById('col-family-fee')).toHaveTextContent('Fee')
      expect(document.getElementById('col-family-infant-fee')).toHaveTextContent('Infant fee')
    })

    it('session name cells are row headers holding the id the inputs are labelled by', async () => {
      renderWithProviders(<SessionConfigTable />)

      await waitFor(() => {
        expect(screen.getByText('Starter Camp')).toBeInTheDocument()
      })

      const rowHeaders = screen.getAllByRole('rowheader')
      expect(rowHeaders.length).toBeGreaterThanOrEqual(5) // all 5 sessions

      // Check that each session name cell has an id
      const tasteHeader = rowHeaders.find((h) => h.textContent === 'Starter Camp')
      expect(tasteHeader).toBeDefined()
      expect(tasteHeader!.querySelector('#session-1001')).toHaveTextContent('Starter Camp')
    })

    it('selects have aria-labelledby referencing row and column headers', async () => {
      renderWithProviders(<SessionConfigTable />)

      await waitFor(() => {
        expect(screen.getByText('Starter Camp')).toBeInTheDocument()
      })

      const selects = screen.getAllByRole('combobox')
      // First two selects belong to first session (Starter Camp, cm_id=1001)
      expect(selects[0]).toHaveAttribute('aria-labelledby', 'session-1001 col-min-grade')
      expect(selects[1]).toHaveAttribute('aria-labelledby', 'session-1001 col-max-grade')
    })

    it('number inputs have aria-labelledby referencing row and column headers', async () => {
      renderWithProviders(<SessionConfigTable />)

      await waitFor(() => {
        expect(screen.getByText('Starter Camp')).toBeInTheDocument()
      })

      const inputs = screen.getAllByRole('spinbutton')
      // inputs[0] = threshold (has its own label), then per row: cap override, participant goal, price
      // First row (Starter Camp, cm_id=1001): inputs[1], inputs[2], inputs[3]
      expect(inputs[1]).toHaveAttribute('aria-labelledby', 'session-1001 col-cap-override')
      expect(inputs[2]).toHaveAttribute('aria-labelledby', 'session-1001 col-participant-goal')
      expect(inputs[3]).toHaveAttribute('aria-labelledby', 'session-1001 col-fee')
    })
  })

  it('renders error state when a query fails', async () => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockRejectedValueOnce(new Error('Network error')) // grade config fails
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])

    renderWithProviders(<SessionConfigTable />)

    await waitFor(() => {
      expect(screen.getByText(/failed to load/i)).toBeInTheDocument()
    })
  })
})

// ── Prices (#3048): they live on camp_sessions and save through the season-facts endpoint ────────

describe('SessionConfigTable prices', () => {
  const loadTable = (client = createTestQueryClient()) => {
    mockGetFullList
      .mockResolvedValueOnce(mockSessions)
      .mockResolvedValueOnce(mockGradeConfigRecords)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockBudgetConfigRecords)
    render(
      <QueryClientProvider client={client}>
        <SessionConfigTable />
      </QueryClientProvider>
    )
    return client
  }

  beforeEach(() => {
    vi.clearAllMocks()
    serveFacts({ locked: false, prices: [priceRow(1001, 3500), priceRow(1002, 7000)] })
    mockCollection.mockReturnValue({
      getFullList: mockGetFullList,
      update: mockUpdate,
      create: mockCreate,
    })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})
  })

  it('edits a session price and saves it', async () => {
    const user = userEvent.setup()
    const client = loadTable()
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries')
    const price = await screen.findByRole('spinbutton', { name: /^Starter Camp Fee$/ })
    await waitFor(() => expect(price).toHaveValue(3500))

    await user.clear(price)
    await user.type(price, '3600')
    await user.click(screen.getByText(/save config/i))

    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const [url, init] = putCalls()[0] as [string, RequestInit]
    expect(url).toBe('/api/season-facts/2026/session-prices')
    // Only the changed row travels, in one PUT; the blank family rates stay null.
    expect(JSON.parse(init.body as string)).toEqual({
      prices: [{ cm_id: 1001, price: 3600, family_rate_standard: null, family_rate_infant: null }],
    })
    // The writer refreshes every read of a price: the screen's facts, the forecast and Today.
    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey)
      expect(keys).toContainEqual(queryKeys.seasonFacts(2026))
      expect(keys).toContainEqual(queryKeys.forecastRoot())
      expect(keys).toContainEqual(queryKeys.todayRoot())
    })
    // The old fee is never written back into the budget config.
    for (const [, body] of mockUpdate.mock.calls) {
      expect(JSON.stringify(body)).not.toContain('session_fee')
    }
  })

  it('blank price input saves as null', async () => {
    const user = userEvent.setup()
    loadTable()
    const price = await screen.findByRole('spinbutton', { name: /^Session 2 Fee$/ })
    await waitFor(() => expect(price).toHaveValue(7000))
    await user.clear(price)
    await user.click(screen.getByText(/save config/i))

    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: PriceRow[]
    }
    expect(body.prices).toEqual([
      { cm_id: 1002, price: null, family_rate_standard: null, family_rate_infant: null },
    ])
  })

  it('family camp rows show both rates and refuse one alone', async () => {
    const user = userEvent.setup()
    serveFacts({
      locked: false,
      prices: [priceRow(1001, 3500), priceRow(4001)],
    })
    loadTable()
    const standard = await screen.findByRole('spinbutton', { name: /^Family Weekend Fee$/ })
    const infant = screen.getByRole('spinbutton', { name: /^Family Weekend Infant fee$/ })
    // A Family Camp row has the two rates and no single price.
    expect(screen.queryByRole('spinbutton', { name: /Family Weekend.*Price/ })).toBeNull()
    // An ordinary row has one price and no rates.
    expect(screen.queryByRole('spinbutton', { name: /Starter Camp.*Infant fee/i })).toBeNull()

    await user.type(standard, '450')
    expect(screen.getByText(/needs a fee and an infant fee, or neither/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save config/i })).toBeDisabled()
    expect(putCalls()).toHaveLength(0)

    await user.type(infant, '120')
    expect(screen.queryByText(/needs a fee and an infant fee, or neither/i)).toBeNull()
    await user.click(screen.getByRole('button', { name: /save config/i }))

    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: PriceRow[]
    }
    expect(body.prices).toEqual([
      { cm_id: 4001, price: null, family_rate_standard: 450, family_rate_infant: 120 },
    ])
  })

  it('refuses a negative price before saving', async () => {
    const user = userEvent.setup()
    loadTable()
    const price = await screen.findByRole('spinbutton', { name: /^Starter Camp Fee$/ })
    await waitFor(() => expect(price).toHaveValue(3500))
    await user.clear(price)
    await user.type(price, '-5')
    expect(screen.getByText(/more than 0/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save config/i })).toBeDisabled()
  })

  it('a price of 0 reads as blank: no price, and the save goes ahead (blank = 0 ruling)', async () => {
    const user = userEvent.setup()
    loadTable()
    const price = await screen.findByRole('spinbutton', { name: /^Starter Camp Fee$/ })
    await waitFor(() => expect(price).toHaveValue(3500))
    await user.clear(price)
    await user.type(price, '0')
    expect(screen.queryByText(/more than 0/i)).toBeNull()
    const save = screen.getByRole('button', { name: /save config/i })
    expect(save).toBeEnabled()
    await user.click(save)
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: PriceRow[]
    }
    expect(body.prices).toEqual([
      { cm_id: 1001, price: null, family_rate_standard: null, family_rate_infant: null },
    ])
  })

  it('a locked season shows fees already set read-only', async () => {
    const user = userEvent.setup()
    serveFacts({ locked: true, prices: [priceRow(1001, 3500), priceRow(1002, 7000)] })
    loadTable()
    const price = await screen.findByRole('spinbutton', { name: /^Starter Camp Fee$/ })
    await waitFor(() => expect(price).toHaveValue(3500))
    expect(price).toBeDisabled()
    expect(screen.getByText(/fees already set are read-only/i)).toBeInTheDocument()

    // The registration figures never lock: a goal still edits and saves.
    const goal = screen.getByRole('spinbutton', { name: /Starter Camp.*Participant Goal/ })
    expect(goal).toBeEnabled()
    await user.clear(goal)
    await user.type(goal, '175')
    await user.click(screen.getByText(/save config/i))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled())
    expect(putCalls()).toHaveLength(0)
  })

  it('lists a retired session nowhere and a holder nowhere', async () => {
    serveFacts({
      locked: false,
      prices: [priceRow(1001, 3500), priceRow(4001, null, { placeholder: true })],
    })
    loadTable()
    await screen.findByText('Starter Camp')
    expect(screen.queryByText('Family Weekend')).toBeNull()
    expect(screen.queryByText('Session 4')).toBeNull()
  })

  it('lists a running family session with its fee inputs and no grades or goal', async () => {
    loadTable()
    await screen.findByText('Family Weekend')
    expect(screen.queryByRole('combobox', { name: /Family Weekend/ })).toBeNull()
    expect(
      screen.queryByRole('spinbutton', { name: /Family Weekend.*Participant Goal/ })
    ).toBeNull()
    expect(screen.getByRole('spinbutton', { name: /^Family Weekend Fee$/ })).toBeInTheDocument()
  })

  // ── An AG session's fee is its parent's (owner, 2026-12-18): read-only, shown from the parent, never saved ──

  /** The facts as the server serves them: the AG row (2001, under Session 2) carries Session 2's fee and names it. */
  const agFacts = () =>
    serveFacts({
      locked: false,
      prices: [
        priceRow(1001, 3500),
        priceRow(1002, 7000),
        { ...priceRow(2001, 7000), inherits_from: 1002 },
      ],
    })

  it("shows an AG row's fee read-only, from its parent, with a note naming the parent", async () => {
    agFacts()
    loadTable()
    const agFee = await screen.findByRole('spinbutton', { name: /^AG Session 2 Fee$/ })
    await waitFor(() => expect(agFee).toHaveValue(7000))
    expect(agFee).toBeDisabled()
    expect(screen.getByText(/fee from Session 2/i)).toBeInTheDocument()
    // Its grades, cap and goal still edit.
    expect(screen.getByRole('combobox', { name: /AG Session 2.*Min Grade/ })).toBeEnabled()
    expect(screen.getByRole('spinbutton', { name: /AG Session 2.*Participant Goal/ })).toBeEnabled()
  })

  it("follows the parent's fee as it is typed", async () => {
    const user = userEvent.setup()
    agFacts()
    loadTable()
    const parentFee = await screen.findByRole('spinbutton', { name: /^Session 2 Fee$/ })
    await waitFor(() => expect(parentFee).toHaveValue(7000))
    await user.clear(parentFee)
    await user.type(parentFee, '7400')
    expect(screen.getByRole('spinbutton', { name: /^AG Session 2 Fee$/ })).toHaveValue(7400)
  })

  it('a save never writes an AG fee', async () => {
    const user = userEvent.setup()
    agFacts()
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})
    loadTable()
    const parentFee = await screen.findByRole('spinbutton', { name: /^Session 2 Fee$/ })
    await waitFor(() => expect(parentFee).toHaveValue(7000))
    await user.clear(parentFee)
    await user.type(parentFee, '7400')
    const agGoal = screen.getByRole('spinbutton', { name: /AG Session 2.*Participant Goal/ })
    await user.type(agGoal, '12')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: PriceRow[]
    }
    expect(body.prices.map((p) => p.cm_id)).toEqual([1002])
    // The AG goal still saves.
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ config_key: 'session_2001', value: { participant_goal: 12 } })
      )
    )
  })

  it('an AG row whose stored fee differs from its parent still saves nothing for it', async () => {
    // A fee stored on the AG row before the ruling is never read: the server serves the parent's.
    agFacts()
    loadTable()
    await screen.findByRole('spinbutton', { name: /^AG Session 2 Fee$/ })
    expect(screen.queryByRole('button', { name: /save config/i })).toBeNull()
  })

  it("a save refreshes Import from last year's cached config, so Apply never creates a duplicate", async () => {
    const user = userEvent.setup()
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})
    const client = createTestQueryClient()
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries')
    loadTable(client)
    const goal = await screen.findByRole('spinbutton', { name: /Starter Camp.*Participant Goal/ })
    await user.clear(goal)
    await user.type(goal, '175')
    await user.click(screen.getByRole('button', { name: /save config/i }))
    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey)
      expect(keys).toContainEqual(queryKeys.populateConfigRoot())
    })
  })
})
