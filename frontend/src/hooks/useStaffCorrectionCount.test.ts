/**
 * useStaffCorrectionCount: how many staff-corrected bunk requests a forced rebuild would
 * delete and re-read, for the chosen year, session and source fields.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'

const mockGetList = vi.fn()
const mockCollection = vi.fn((_name: string) => ({ getList: mockGetList }))

vi.mock('../lib/pocketbase', () => ({
  pb: { collection: (name: string) => mockCollection(name) },
}))

import { staffCorrectionFilter, useStaffCorrectionCount } from './useStaffCorrectionCount'

beforeEach(() => {
  mockGetList.mockReset()
  mockCollection.mockClear()
})

describe('staffCorrectionFilter', () => {
  it('counts staff-touched rows of the one year', () => {
    expect(staffCorrectionFilter(2026, 'all', [])).toBe('year = 2026 && staff_touched = true')
  })

  it('narrows to the chosen session by its cm_id', () => {
    expect(staffCorrectionFilter(2026, '1000003', [])).toBe(
      'year = 2026 && staff_touched = true && session_id = 1000003'
    )
  })

  it('narrows to the chosen source fields, as the run itself does', () => {
    expect(staffCorrectionFilter(2026, 'all', ['bunking_notes', 'internal_notes'])).toBe(
      'year = 2026 && staff_touched = true && (source_field = "bunking_notes" || source_field = "internal_notes")'
    )
  })

  it('drops a session value that is not a numeric cm_id rather than build a bad filter', () => {
    expect(staffCorrectionFilter(2026, '1 || 1=1', [])).toBe('year = 2026 && staff_touched = true')
  })
})

describe('useStaffCorrectionCount', () => {
  it('reads the total from a one-row page of bunk_requests', async () => {
    mockGetList.mockResolvedValue({ totalItems: 12, items: [] })
    const { result } = renderHook(() => useStaffCorrectionCount(true, 2026, 'all', []), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.count).toBe(12))
    expect(mockCollection).toHaveBeenCalledWith('bunk_requests')
    expect(mockGetList).toHaveBeenCalledWith(1, 1, {
      fields: 'id',
      filter: 'year = 2026 && staff_touched = true',
      skipTotal: false,
    })
  })

  it('reports zero as zero, not as unknown', async () => {
    mockGetList.mockResolvedValue({ totalItems: 0, items: [] })
    const { result } = renderHook(() => useStaffCorrectionCount(true, 2026, 'all', []), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.count).toBe(0))
  })

  it('shows no number while loading', () => {
    mockGetList.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useStaffCorrectionCount(true, 2026, 'all', []), {
      wrapper: createWrapper(),
    })
    expect(result.current.count).toBeUndefined()
    expect(result.current.isError).toBe(false)
  })

  it('shows no number and flags the error when the count fails', async () => {
    mockGetList.mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useStaffCorrectionCount(true, 2026, 'all', []), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.count).toBeUndefined()
  })

  it('does not query while disabled', () => {
    renderHook(() => useStaffCorrectionCount(false, 2026, 'all', []), { wrapper: createWrapper() })
    expect(mockGetList).not.toHaveBeenCalled()
  })
})
