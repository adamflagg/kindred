/**
 * useStaffCorrectionCount: how many staff-corrected bunk requests a forced rebuild would
 * delete and re-read, for the chosen year, session and source fields.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'

const mockGetList = vi.fn()
const mockGetFullList = vi.fn()
const mockCollection = vi.fn((_name: string) => ({
  getList: mockGetList,
  getFullList: mockGetFullList,
}))

vi.mock('../lib/pocketbase', () => ({
  pb: { collection: (name: string) => mockCollection(name) },
}))

import {
  resolveRunSessionIds,
  staffCorrectionFilter,
  useStaffCorrectionCount,
} from './useStaffCorrectionCount'

beforeEach(() => {
  mockGetFullList.mockReset()
  mockGetFullList.mockResolvedValue([
    { cm_id: 1, session_type: 'main', parent_id: null },
    { cm_id: 11, session_type: 'ag', parent_id: 1 },
  ])
  mockGetList.mockReset()
  mockCollection.mockClear()
})

const SESSIONS = [
  { cm_id: 1, session_type: 'main', parent_id: null },
  { cm_id: 11, session_type: 'ag', parent_id: 1 },
  { cm_id: 2, session_type: 'main', parent_id: null },
  { cm_id: 3, session_type: 'embedded', parent_id: null },
  { cm_id: 90, session_type: 'family', parent_id: null },
]

describe('resolveRunSessionIds', () => {
  it('All Sessions is every bunking session, never Family Camp', () => {
    expect(resolveRunSessionIds('all', SESSIONS).sort((a, b) => a - b)).toEqual([1, 2, 3, 11])
  })
  it('a main session takes its AG children', () => {
    expect(resolveRunSessionIds('1', SESSIONS).sort((a, b) => a - b)).toEqual([1, 11])
  })
  it('an AG session takes its parent', () => {
    expect(resolveRunSessionIds('11', SESSIONS).sort((a, b) => a - b)).toEqual([1, 11])
  })
  it('an embedded session stands alone', () => {
    expect(resolveRunSessionIds('3', SESSIONS)).toEqual([3])
  })
})

describe('staffCorrectionFilter', () => {
  const allFields =
    '(source_field = "bunk_request_form" || source_field = "staff_not_bunk_with" || source_field = "bunking_notes" || source_field = "internal_notes" || source_field = "socialize_with")'

  it('counts staff-touched rows of the year in the sessions, over the five processed fields', () => {
    expect(staffCorrectionFilter(2026, [1, 11], [])).toBe(
      `year = 2026 && staff_touched = true && ${allFields} && (session_id = 1 || session_id = 11)`
    )
  })

  it('narrows to the chosen source fields, as the run itself does', () => {
    expect(staffCorrectionFilter(2026, [1], ['bunking_notes', 'internal_notes'])).toBe(
      'year = 2026 && staff_touched = true && (source_field = "bunking_notes" || source_field = "internal_notes") && (session_id = 1)'
    )
  })

  it('never matches a hand-made request (source_field manual)', () => {
    expect(staffCorrectionFilter(2026, [1], [])).not.toContain('manual')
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
      filter: staffCorrectionFilter(2026, [1, 11], []),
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
