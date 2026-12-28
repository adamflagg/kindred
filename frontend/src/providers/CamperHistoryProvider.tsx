import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { useAuth } from '../contexts/AuthContext'
import { useYear } from '../hooks/useCurrentYear'
import type { CamperHistory } from '../contexts/CamperHistoryContext'
import { CamperHistoryContext } from '../contexts/CamperHistoryContext'
import { readFailure } from '../utils/failedReads'
import { fetchLastYearHistory } from './camperHistoryRead'

interface CamperHistoryProviderProps {
  sessionCmId: number
  camperPersonIds: number[]
  children: ReactNode
}

export function CamperHistoryProvider({
  sessionCmId,
  camperPersonIds,
  children,
}: CamperHistoryProviderProps) {
  const currentYear = useYear()
  const lastYear = currentYear - 1
  const { user } = useAuth()

  // Batch fetch historical data for all campers in the session
  const { data, isLoading, error, isFetched, refetch } = useQuery<
    Record<number, CamperHistory | null>
  >({
    queryKey: ['batch-camper-history', sessionCmId, camperPersonIds.sort().join(','), lastYear],
    // Last year's bunks, read by id (kindred#3198): see camperHistoryRead.ts.
    queryFn: () => fetchLastYearHistory(pb, camperPersonIds, currentYear),
    enabled: !!user && camperPersonIds.length > 0,
    gcTime: 15 * 60 * 1000, // 15 minutes
  })

  const historyMap = data ?? {}

  const getLastYearHistory = (personCmId: number): CamperHistory | null => {
    if (typeof historyMap !== 'object') {
      console.warn('historyMap is not a valid object:', historyMap)
      return null
    }
    return historyMap[personCmId] ?? null
  }

  const value = {
    getLastYearHistory,
    isLoading,
    error: error,
    historyFailed: readFailure({ data, error, isFetched }),
    retryHistory: () => void refetch(),
  }

  return <CamperHistoryContext value={value}>{children}</CamperHistoryContext>
}
