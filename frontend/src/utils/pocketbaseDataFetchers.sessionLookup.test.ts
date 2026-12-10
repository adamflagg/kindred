/**
 * #3198 fix 5: the board resolves its session once (boardYearSessions), so reading a session's
 * campers must not look the session up again. The caller already holds the session record.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const collectionNames: string[] = []
const mockGetFullList = vi.fn()
const mockGetList = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => {
      collectionNames.push(name)
      return { getFullList: mockGetFullList, getList: mockGetList }
    },
  },
}))

import { fetchCampersForSession } from './pocketbaseDataFetchers'

beforeEach(() => {
  collectionNames.length = 0
  mockGetFullList.mockReset()
  mockGetList.mockReset()
  mockGetList.mockResolvedValue({ items: [{ id: 'sess1', cm_id: 1000001 }] })
  mockGetFullList.mockImplementation(() => Promise.resolve([]))
  // The attendee read comes first; give it one populated row so the lookup path runs.
  mockGetFullList.mockImplementationOnce(() =>
    Promise.resolve([
      {
        id: 'att1',
        person_id: 2000001,
        session: 'sess1',
        year: 2025,
        expand: {
          person: {
            id: 'p1',
            cm_id: 2000001,
            first_name: 'Emma',
            last_name: 'Johnson',
            year: 2025,
          },
          session: { id: 'sess1', cm_id: 1000001 },
        },
      },
    ])
  )
})

describe('fetchCampersForSession', () => {
  it('does not look the session up again', async () => {
    await fetchCampersForSession('sess1', 2025)
    expect(collectionNames).not.toContain('camp_sessions')
    expect(mockGetList).not.toHaveBeenCalled()
  })
})
