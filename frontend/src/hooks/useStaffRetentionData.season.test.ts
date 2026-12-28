/** The join waits for both reads to be about the same season: last season's rates never stand beside another's staff. */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const retention = {
  data: {
    by_session_bunk: [
      {
        session: 'Session 2',
        bunk: 'B-3',
        base_count: 8,
        returned_count: 6,
        retention_rate: 0.75,
      },
    ],
  },
  isLoading: false,
  isPlaceholderData: false,
  error: null,
  refetch: vi.fn(),
}
vi.mock('./useMetrics', () => ({ useRetentionMetrics: () => retention }))
const staff = new Map([['Session 2|B-3', [{ personId: '2000001', name: 'Pilar Birdsong' }]]])
vi.mock('./useBunkStaff', () => ({
  useBunkStaff: () => ({ data: staff, isLoading: false, error: null, refetch: vi.fn() }),
}))

import { useStaffRetentionData } from './useStaffRetentionData'

describe('useStaffRetentionData when the season changes', () => {
  it.each([
    ['is loading while the rates are still the season before', true],
    ['is ready once they are this season', false],
  ])('%s', (_what, isPlaceholderData) => {
    retention.isPlaceholderData = isPlaceholderData
    const { result } = renderHook(() => useStaffRetentionData(2024, 2025))
    expect(result.current.isLoading).toBe(isPlaceholderData)
  })
})
