// Kit capture 09c (editor): the session config grid's number fields. Harness is the one in
// tables.session-config.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, it, vi } from 'vitest'

import { SessionConfigTable } from '../../components/admin/SessionConfigTable'
import { expectFixture } from './fixture'
import { captionSites } from './captionSites'
import { CAPTURE_WAIT } from './wait'

const { mockGetFullList, mockUpdate, mockCreate, mockCollection } = vi.hoisted(() => ({
  mockGetFullList: vi.fn(),
  mockUpdate: vi.fn(),
  mockCreate: vi.fn(),
  mockCollection: vi.fn(),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: mockCollection, authStore: { token: '' } },
}))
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

const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status < 400, status, json: () => Promise.resolve(body) }) as Response

const session = (
  cm_id: number,
  name: string,
  session_type: string,
  start_date: string,
  end_date: string,
  extra: Record<string, unknown> = {}
) => ({ cm_id, name, session_type, start_date, end_date, year: 2026, parent_id: null, ...extra })

// One of every type. The two mains bound the summer window (06-10 .. 08-14).
const sessions = [
  session(1001, 'Session 1', 'main', '2026-06-10', '2026-07-01'),
  session(1002, 'Session 2', 'main', '2026-07-20', '2026-08-14'),
  session(3001, 'Quest Adventure', 'quest', '2026-07-02', '2026-07-08'),
  session(2001, 'AG Session 1', 'ag', '2026-06-10', '2026-07-01', { parent_id: 1001 }),
  session(5001, 'Counselor Training', 'scit', '2026-06-12', '2026-07-03'),
  session(5002, 'Fall Teen Interns', 'scit', '2026-11-03', '2026-11-05'),
  session(5003, 'Winter Retreat', 'teen', '2026-12-26', '2026-12-30'),
  session(4001, 'Family Weekend 1', 'family', '2026-09-04', '2026-09-06'),
  session(4002, 'Family Weekend 2', 'family', '2026-09-11', '2026-09-13'),
  session(4003, 'Family Weekend 3', 'family', '2026-09-18', '2026-09-20', {
    retired_at: '2026-11-03 02:00:00.000Z',
  }),
  session(6001, 'Adult Weekend', 'adult', '2026-10-02', '2026-10-04'),
  session(6002, 'Adult Reg', 'family_adult', '2026-09-04', '2026-09-06'),
  session(7001, 'Bar Mitzvah Weekend', 'bmitzvah', '2026-05-01', '2026-05-02'),
  session(7002, 'Hebrew School', 'hebrew', '2026-04-01', '2026-04-02'),
  session(7003, 'Visitor Holder', 'other', '2026-06-01', '2026-08-30'),
  session(4005, 'Family Weekend 5', 'family', '2026-10-09', '2026-10-11'),
]

interface Row {
  cm_id: number
  price: number | null
  family_rate_standard: number | null
  family_rate_infant: number | null
  not_running: boolean
  placeholder: boolean
  cancelled: boolean
}
const row = (cm_id: number, price: number | null = null, extra: Partial<Row> = {}): Row => ({
  cm_id,
  price,
  family_rate_standard: null,
  family_rate_infant: null,
  not_running: false,
  placeholder: false,
  cancelled: false,
  ...extra,
})

function serveFacts(locked = false) {
  mockFetchWithAuth.mockImplementation(() =>
    Promise.resolve(
      jsonResponse(200, {
        year: 2026,
        application_deadline: null,
        locked,
        prices: [
          row(1001, 3500),
          row(4001, null, { family_rate_standard: 440, family_rate_infant: 110 }),
          row(4002, null, { not_running: true }),
          row(4005, null, { family_rate_standard: 400, family_rate_infant: 100, cancelled: true }),
          row(2001, 3000, { not_running: true }),
          row(7003, null, { placeholder: true }),
          row(6001, 300),
          row(7001, 300),
        ],
      })
    )
  )
}
function load() {
  mockGetFullList
    .mockResolvedValueOnce(sessions)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(
    <QueryClientProvider client={qc}>
      <SessionConfigTable />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  serveFacts()
  mockCollection.mockReturnValue({
    getFullList: mockGetFullList,
    update: mockUpdate,
    create: mockCreate,
  })
  mockUpdate.mockResolvedValue({})
  mockCreate.mockResolvedValue({})
})

describe('editor capture: SessionConfigTable', () => {
  it('SessionConfigTable.edit', async () => {
    load()
    await screen.findByText('Adult Weekend', undefined, CAPTURE_WAIT)
    expectFixture('editor', 'session-config-table-edit', captionSites(document.body))
  })
})
