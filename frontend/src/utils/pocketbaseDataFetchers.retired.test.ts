/**
 * NG-02: an attendee row the sync retired (retired_at set) reads exactly as a deleted one did, so the
 * roster read behind the All Campers view and the board never returns it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockGetFullList = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: mockGetFullList }) },
}))

import { fetchAttendeesWithPersons } from './pocketbaseDataFetchers'

beforeEach(() => {
  mockGetFullList.mockReset()
  mockGetFullList.mockResolvedValue([])
})

describe('fetchAttendeesWithPersons', () => {
  it('skips retired attendee rows', async () => {
    await fetchAttendeesWithPersons(['s1', 's2'], 2025)
    const arg = mockGetFullList.mock.calls[0]?.[0] as { filter: string }
    expect(arg.filter).toContain('&& retired_at = ""')
    expect(arg.filter).toContain('(session = "s1" || session = "s2")')
  })
})
