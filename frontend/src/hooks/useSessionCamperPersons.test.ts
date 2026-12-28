/**
 * useSessionCamperPersons carries each person's session start (owner ruling
 * 2026-09-24): the request-target picker shows a prior year's age at the
 * session's start, and this hook is the only place the picker learns it.
 *
 * Fictional data throughout.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

import { createWrapper } from '../test/testUtils'
import { useSessionCamperPersons } from './useSessionCamperPersons'

const mockGetFullList = vi.fn()

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ getFullList: mockGetFullList }),
  },
}))

beforeEach(() => {
  mockGetFullList.mockReset()
})

describe('useSessionCamperPersons', () => {
  it("returns each person with the session's start date", async () => {
    mockGetFullList.mockResolvedValue([
      {
        id: 'a1',
        expand: {
          person: { id: 'p1', cm_id: 1000001, first_name: 'Olivia', last_name: 'Chen' },
          session: { id: 's1', cm_id: 201, start_date: '2025-07-06 07:00:00.000Z' },
        },
      },
    ])

    const { result } = renderHook(() => useSessionCamperPersons(201, 2025), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    const call = mockGetFullList.mock.calls[0]?.[0] as { expand?: string } | undefined
    expect(call?.expand?.split(',')).toEqual(expect.arrayContaining(['person', 'session']))
    expect(result.current.data).toEqual([
      expect.objectContaining({
        cm_id: 1000001,
        first_name: 'Olivia',
        session_start_date: '2025-07-06 07:00:00.000Z',
      }),
    ])
  })

  it("reads the session's all-gender campers with its own, and says whose session each is", async () => {
    mockGetFullList.mockResolvedValue([
      {
        id: 'a2',
        expand: {
          person: { id: 'p2', cm_id: 1000002, first_name: 'Shiloh', last_name: 'Achterberg' },
          session: { id: 's2', cm_id: 1000003, start_date: '2026-07-06 07:00:00.000Z' },
        },
      },
    ])
    const { result } = renderHook(() => useSessionCamperPersons(201, 2026), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const call = mockGetFullList.mock.calls[0]?.[0] as { filter?: string } | undefined
    expect(call?.filter).toContain(
      '(session.cm_id = 201 || (session.parent_id = 201 && session.session_type = "ag")) && year = 2026'
    )
    expect(result.current.data).toEqual([
      expect.objectContaining({ cm_id: 1000002, session_cm_id: 1000003 }),
    ])
  })

  it('lists a camper who is in both once, in the session asked for', async () => {
    const enrolled = (cm_id: number) => ({
      expand: { person: { id: 'p3', cm_id: 1000003 }, session: { cm_id } },
    })
    mockGetFullList.mockResolvedValue([enrolled(1000009), enrolled(201)])
    const { result } = renderHook(() => useSessionCamperPersons(201, 2026), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 'p3', cm_id: 1000003, session_cm_id: 201 }])
  })

  it('skips retired attendee rows (NG-02): a retired camper is not offered as a request target', async () => {
    mockGetFullList.mockResolvedValue([])
    const { result } = renderHook(() => useSessionCamperPersons(201, 2025), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const call = mockGetFullList.mock.calls[0]?.[0] as { filter?: string } | undefined
    expect(call?.filter).toContain('retired_at = ""')
  })

  it('drops an attendee with no person', async () => {
    mockGetFullList.mockResolvedValue([{ id: 'a1', expand: {} }])
    const { result } = renderHook(() => useSessionCamperPersons(201, 2025), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([])
  })
})
