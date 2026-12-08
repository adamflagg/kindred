import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createWrapper } from '../test/testUtils'

const mockGetFullList = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: mockGetFullList }) },
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))

import { useAdminSessions } from './useAdminSessions'

beforeEach(() => {
  mockGetFullList.mockReset()
  mockGetFullList.mockResolvedValue([])
})

// PERSON-RETIRE (OD-08 "the mix"): the Admin session table is where staff choose which sessions to configure, so
// a session CampMinder no longer returns is hidden at the read.
describe('useAdminSessions retired sessions', () => {
  it('reads the year without a retired_at clause, so the summer window sees every main', async () => {
    const { result } = renderHook(() => useAdminSessions(2026), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const callArg = mockGetFullList.mock.calls[0]?.[0] as { filter?: string } | undefined
    expect(callArg?.filter).toContain('year = 2026')
    expect(callArg?.filter).not.toContain('retired_at')
  })

  it('hides a retired session, and a retired main still bounds the summer window for a live teen program', async () => {
    mockGetFullList.mockResolvedValue([
      {
        id: 'a',
        cm_id: 1000101,
        name: 'Session 2',
        session_type: 'main',
        start_date: '2026-06-15',
        end_date: '2026-07-01',
        retired_at: '',
      },
      {
        id: 'b',
        cm_id: 1000102,
        name: 'Session 4',
        session_type: 'main',
        start_date: '2026-07-20',
        end_date: '2026-08-14',
        retired_at: '2026-11-03 02:00:00.000Z',
      },
      {
        id: 'c',
        cm_id: 1000103,
        name: 'TLI',
        session_type: 'tli',
        start_date: '2026-08-03',
        end_date: '2026-08-12',
        retired_at: '',
      },
    ])
    const { result } = renderHook(() => useAdminSessions(2026), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.map((s) => s.cm_id)).toEqual([1000101, 1000103])
  })
})
