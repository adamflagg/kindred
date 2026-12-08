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
  it('reads only sessions with no retired_at stamp', async () => {
    const { result } = renderHook(() => useAdminSessions(2026), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const callArg = mockGetFullList.mock.calls[0]?.[0] as { filter?: string } | undefined
    expect(callArg?.filter).toContain('year = 2026')
    expect(callArg?.filter).toContain('retired_at = ""')
  })
})
