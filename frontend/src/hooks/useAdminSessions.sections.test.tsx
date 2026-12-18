import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createWrapper } from '../test/testUtils'

const mockGetFullList = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: mockGetFullList }) },
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))

import { useAdminSessions } from './useAdminSessions'

const row = (cm_id: number, session_type: string, start: string, end: string, extra = {}) => ({
  id: `r${cm_id}`,
  cm_id,
  name: `Session ${cm_id}`,
  session_type,
  start_date: start,
  end_date: end,
  retired_at: '',
  ...extra,
})

const YEAR = [
  row(1, 'main', '2026-06-15', '2026-07-01'),
  row(2, 'embedded', '2026-06-15', '2026-07-01'),
  row(15, 'main', '2026-07-20', '2026-08-14'),
  row(3, 'quest', '2026-07-02', '2026-07-08'),
  row(4, 'ag', '2026-07-02', '2026-07-08'),
  row(5, 'scit', '2026-07-10', '2026-07-20'),
  row(6, 'scit', '2026-11-03', '2026-11-05'),
  row(7, 'teen', '2026-12-26', '2026-12-30'),
  row(8, 'family', '2026-09-04', '2026-09-06'),
  row(9, 'adult', '2026-10-02', '2026-10-04'),
  row(10, 'family_adult', '2026-09-04', '2026-09-06'),
  row(11, 'bmitzvah', '2026-05-01', '2026-05-02'),
  row(12, 'other', '2026-04-01', '2026-04-02'),
  row(13, 'family', '2026-09-11', '2026-09-13', { retired_at: '2026-11-03 02:00:00.000Z' }),
  row(14, 'family', '2026-09-18', '2026-09-20'),
]

beforeEach(() => {
  mockGetFullList.mockReset()
  mockGetFullList.mockResolvedValue(YEAR)
})

describe('useAdminSessions lists every running session with its section', () => {
  it('returns every type, each with its section, minus the retired', async () => {
    const { result } = renderHook(() => useAdminSessions(2026), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const bySection = Object.fromEntries(
      (result.current.data ?? []).map((s) => [s.cm_id, s.section])
    )
    expect(bySection).toEqual({
      1: 'summer',
      2: 'summer',
      15: 'summer',
      3: 'quest',
      4: 'summer',
      5: 'teen',
      6: 'downTheMountain',
      7: 'teen',
      8: 'family',
      9: 'adult',
      10: 'adult',
      11: 'downTheMountain',
      12: 'downTheMountain',
      14: 'family',
    })
  })

  it('drops the hidden sessions (the holders)', async () => {
    const { result } = renderHook(() => useAdminSessions(2026, new Set([9, 14])), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const ids = (result.current.data ?? []).map((s) => s.cm_id)
    expect(ids).not.toContain(9)
    expect(ids).not.toContain(14)
    expect(ids).toContain(8)
  })
})
