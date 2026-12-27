import { expect, it } from 'vitest'
import { liveRequestsFilter } from './pendingRequests'

it('asks for the sessions, the season, and no request merged into another, in PocketBase syntax', () => {
  expect(liveRequestsFilter([1000001, 1000002], 2025)).toBe(
    '(session_id = 1000001 || session_id = 1000002) && year = 2025 && (merged_into = "" || merged_into = null)'
  )
})
