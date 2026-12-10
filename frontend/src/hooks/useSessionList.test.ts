/**
 * Contract tests for useSessionList hook.
 *
 * Pins:
 * - Queries the `camp_sessions` collection (not `sessions` — there is no
 *   `sessions` collection in the schema).
 * - Filters by `year` so cross-year session IDs do not contaminate the dropdown.
 * - Filters by `session_type` against SUMMER_CAMP_TYPES so family-camp sessions
 *   (TLI, teen, etc.) don't leak into solver views.
 *
 * TDD: Tests written BEFORE implementation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

import { createWrapper } from '../test/testUtils'
import { useSessionList } from './useSessionList'

const mockGetFullList = vi.fn()
const mockCollection = vi.fn((_name: string) => ({ getFullList: mockGetFullList }))

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => mockCollection(name),
  },
}))

vi.mock('./useCurrentYear', () => ({
  useYear: () => 2026,
}))

const mockFetchWithAuth = vi.fn()
vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetchWithAuth }),
}))

function countsResponse(counts: Record<string, number>) {
  return { ok: true, status: 200, json: async () => ({ counts }) } as Response
}

beforeEach(() => {
  mockGetFullList.mockReset()
  mockCollection.mockClear()
  // Several tests swap the implementation; restore it so order never matters.
  mockCollection.mockImplementation((_name: string) => ({ getFullList: mockGetFullList }))
  mockGetFullList.mockResolvedValue([])
  mockFetchWithAuth.mockReset()
  mockFetchWithAuth.mockResolvedValue(countsResponse({}))
})

describe('useSessionList', () => {
  it('queries the camp_sessions collection (not the non-existent sessions collection)', async () => {
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockCollection).toHaveBeenCalledWith('camp_sessions')
  })

  it('filters and sorts to mirror the bunking board (main+embedded, start_date then cm_id)', async () => {
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    const callArg = mockGetFullList.mock.calls[0]?.[0] as
      { filter?: string; sort?: string } | undefined
    expect(callArg?.filter).toBeDefined()
    expect(callArg?.filter).toContain('year = 2026')
    expect(callArg?.filter).toContain('session_type = "main"')
    expect(callArg?.filter).toContain('session_type = "embedded"')
    // Family-camp / quest / AG / etc. must NOT leak in.
    expect(callArg?.filter).not.toContain('session_type = "ag"')
    expect(callArg?.filter).not.toContain('session_type = "family"')
    expect(callArg?.filter).not.toContain('session_type = "quest"')
    // Sort matches SessionList.tsx so the dropdown order matches the bunking nav.
    expect(callArg?.sort).toBe('start_date,cm_id')
  })

  it('returns mapped session items reading the actual PB schema field "name" (not "session_name")', async () => {
    // The camp_sessions PB collection has field `name`, not `session_name`. The
    // previous implementation read `r.session_name` and got undefined, so the
    // session dropdown rendered as " — 2026 (0)" with no actual name visible.
    const sessionsGetFullList = vi.fn().mockResolvedValue([
      {
        id: 'rec1',
        cm_id: 1000002,
        name: 'Session 2',
        year: 2026,
      },
    ])
    const attendeesGetFullList = vi.fn().mockResolvedValue([])
    mockCollection.mockImplementation((name: string) => ({
      getFullList: name === 'camp_sessions' ? sessionsGetFullList : attendeesGetFullList,
    }))
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([
      {
        id: 'rec1',
        cm_id: 1000002,
        name: 'Session 2',
        year: 2026,
        attendee_count: 0,
        retired_at: '',
      },
    ])
  })

  it('assigns 0 attendee_count to sessions with no matching attendees', async () => {
    const sessionsGetFullList = vi
      .fn()
      .mockResolvedValue([{ id: 'sess1', cm_id: 1000001, name: 'Session 1', year: 2026 }])
    const attendeesGetFullList = vi.fn().mockResolvedValue([])
    mockCollection.mockImplementation((name: string) => ({
      getFullList: name === 'camp_sessions' ? sessionsGetFullList : attendeesGetFullList,
    }))
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.[0]?.attendee_count).toBe(0)
  })

  // PERSON-RETIRE (OD-08 "the mix"): this list is also Pre-validate's cm_id -> name lookup, so it keeps a session
  // CampMinder no longer returns and carries its stamp. The pickers that draw it hide a retired one (scan on #3431).
  it('keeps a retired session and carries its retired_at', async () => {
    const sessionsGetFullList = vi.fn().mockResolvedValue([
      { id: 's1', cm_id: 1000001, name: 'Session 1', year: 2026, retired_at: '' },
      {
        id: 's2',
        cm_id: 1000002,
        name: 'Session 2',
        year: 2026,
        retired_at: '2026-11-30 00:00:00.000Z',
      },
    ])
    mockCollection.mockImplementation((name: string) => ({
      getFullList: name === 'camp_sessions' ? sessionsGetFullList : vi.fn().mockResolvedValue([]),
    }))
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const callArg = sessionsGetFullList.mock.calls[0]?.[0] as { filter?: string } | undefined
    expect(callArg?.filter).not.toContain('retired_at')
    expect(result.current.data?.map((s) => [s.cm_id, s.retired_at])).toEqual([
      [1000001, ''],
      [1000002, '2026-11-30 00:00:00.000Z'],
    ])
  })

  // #3198 fix 5: the counts come from one server-side GROUP BY
  // (pocketbase/enrolledcounts), whose Go test pins the definition this hook used to
  // filter with: year, status_id = 2, retired_at = "".
  it('reads enrollment counts from the aggregate route, not the attendees collection', async () => {
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1)
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      '/api/custom/attendees/enrolled-counts?year=2026'
    )
    expect(mockCollection).not.toHaveBeenCalledWith('attendees')
  })

  it('maps the aggregate counts onto sessions by record id', async () => {
    const sessionsGetFullList = vi.fn().mockResolvedValue([
      { id: 'sess1', cm_id: 1000001, name: 'Session 1', year: 2026 },
      { id: 'sess2', cm_id: 1000002, name: 'Session 2', year: 2026 },
      { id: 'sess3', cm_id: 1000003, name: 'Session 3', year: 2026 },
    ])
    mockCollection.mockImplementation(() => ({ getFullList: sessionsGetFullList }))
    mockFetchWithAuth.mockResolvedValue(countsResponse({ sess1: 2, sess2: 1, other: 7 }))
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.map((s) => [s.id, s.attendee_count])).toEqual([
      ['sess1', 2],
      ['sess2', 1],
      ['sess3', 0],
    ])
  })

  it('fails the query when the counts read fails, as the attendees read did', async () => {
    mockFetchWithAuth.mockResolvedValue({ ok: false, status: 500 } as Response)
    const { result } = renderHook(() => useSessionList(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })
})
