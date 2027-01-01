import { createContext } from 'react'
import type { BunkRequest } from '../types/app-types'
import type { CamperSatisfaction } from '../types/satisfaction'
import type { ReadFailure } from '../utils/failedReads'

/**
 * The only `bunk_requests` columns the board's provider reads, and the `fields:` it asks
 * PocketBase for. Rows are typed from this list, so a reader that touches any other column
 * fails `tsc`: a column a reader needs goes in here, never behind a cast.
 *
 * - `requester_id`: `hasRequests` (BunkCard, FloatingUnassignedBadge).
 */
export const BOARD_BUNK_REQUEST_FIELDS = ['requester_id'] as const

export type BoardBunkRequest = Pick<BunkRequest, (typeof BOARD_BUNK_REQUEST_FIELDS)[number]>

export interface BunkRequestContextValue {
  // What the marks below are judged on: this session's cabins in this scenario, or in CampMinder (null)
  sessionCmId: number
  scenarioId: string | null
  // All requests for the session
  allRequests: BoardBunkRequest[]
  // Lookup if a camper has any requests
  hasRequests: (personCmId: number) => boolean
  // Get all requests for a specific camper
  getRequestsForCamper: (personCmId: number) => BoardBunkRequest[]
  // Get satisfied request info for a camper (fetched from /api/satisfaction)
  getSatisfiedRequestInfo: (personCmId: number) => CamperSatisfaction
  // The answers above may be older than the board: they are being read again, or that read failed
  satisfactionBehind: boolean
  // The read behind getSatisfiedRequestInfo failed, so every camper answers as if nothing is wrong (BoardMarksFailed)
  marksFailed: ReadFailure | null
  retryMarks: () => void
  // Loading state
  isLoading: boolean
  error: Error | null
}

export const BunkRequestContext = createContext<BunkRequestContextValue | undefined>(undefined)
