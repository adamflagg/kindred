import { createContext } from 'react'
import type { ReadFailure } from '../utils/failedReads'

export interface CamperHistory {
  year: number
  sessionName: string
  sessionType: string
  bunkName: string
  startDate?: string
  endDate?: string
}

interface CamperHistoryContextValue {
  // Get last year's history for a specific camper
  getLastYearHistory: (personCmId: number) => CamperHistory | null
  // Loading state
  isLoading: boolean
  error: Error | null
  // The read failed, so every camper answers as if they were not here last year (BoardMarksFailed)
  historyFailed: ReadFailure | null
  retryHistory: () => void
}

export const CamperHistoryContext = createContext<CamperHistoryContextValue | undefined>(undefined)
