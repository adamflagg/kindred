/**
 * React Query hooks for debug parse analysis
 */

import { useEffect } from 'react'
import { useIsMutating, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { isRefusal } from '../utils/queryRetry'
import { debugService } from '../services/debug'
import type { QueryClient } from '@tanstack/react-query'
import type {
  GroupedRequestsFilters,
  ScopedClearFilters,
  Phase1OnlyRequest,
} from '../services/debug'

/**
 * Hook to fetch BOTH debug and production parse results for multiple fields.
 * Returns both sources separately for toggle UI instead of using fallback pattern.
 */
export function useParseResultsBatchDual(originalRequestIds: string[]) {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()

  // Create a stable key from sorted IDs to avoid unnecessary refetches
  const idsKey = originalRequestIds.length > 0 ? originalRequestIds.toSorted().join(',') : ''

  return useQuery({
    queryKey: ['parse-results-batch-dual', idsKey],
    queryFn: () => debugService.getParseResultsBatchDual(originalRequestIds, fetchWithAuth),
    enabled: isAuthenticated && originalRequestIds.length > 0,
    ...userDataOptions,
  })
}

const PARSE_PHASE1 = ['parse-phase1-only']
const READ_NOW = ['parse-phase1-read-now']
const ASK_AGAIN_MS = 5_000
const NONE: string[] = []

/**
 * Hook to run Phase 1 parsing on selected requests. `isPending` while any run goes on: one of this page, one that
 * an earlier visit to it started, or one the server still reads after the connection broke (`serverReads`).
 */
export function useParsePhase1Only() {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()
  const queryClient = useQueryClient()

  // Asked on opening the page, after each run, and again and again while the answer can change by itself
  const server = useQuery({
    queryKey: READ_NOW,
    queryFn: () => debugService.answersReadNow(fetchWithAuth),
    enabled: isAuthenticated,
    staleTime: 0,
    // A failed run asks it after the page is gone too, however long that run took
    gcTime: Infinity,
    // Offline it must fail, not wait with the last answer still up
    networkMode: 'always',
    refetchInterval: ({ state }) =>
      (state.error && !isRefusal(state.error)) || state.data?.length ? ASK_AGAIN_MS : false,
  })
  const serverReads = server.data ?? NONE
  // While it asks again after a first failure, the error itself is gone
  const cannotAsk = !server.isSuccess && server.errorUpdateCount > 0

  // From the cache, not the mutation: that one knows only the run started last
  const running = useIsMutating({ mutationKey: PARSE_PHASE1 })

  const mutation = useMutation({
    mutationKey: PARSE_PHASE1,
    mutationFn: (request: Phase1OnlyRequest) =>
      debugService.parsePhase1Only(request, fetchWithAuth),
    // After a failure too: what was read before it is saved
    onSettled: () => {
      refreshResults(queryClient)
      // The run counts as going on until this is known: a broken connection does not stop the server
      return queryClient.refetchQueries({ queryKey: READ_NOW })
    },
  })

  // A run this page did not see end: what it saved shows once the server is done, or can be asked again
  const unseen = running === 0 && (serverReads.length > 0 || cannotAsk)
  useEffect(() => {
    if (!unseen) return
    return () => refreshResults(queryClient)
  }, [unseen, queryClient])

  const mayStillRead = (ids?: string[]) => {
    const state = queryClient.getQueryState<string[]>(READ_NOW)
    const reads = state?.data ?? NONE
    return (
      state?.status !== 'success' || (ids?.some((id) => reads.includes(id)) ?? reads.length > 0)
    )
  }

  return {
    ...mutation,
    isPending: running > 0 || serverReads.length > 0,
    serverReads,
    unseen,
    cannotAsk,
    askServer: () => void server.refetch(),
    /** No answer from the server: none yet, or it can't be reached. */
    unknown: !server.isSuccess,
    /** By its last answer, for a run that took its time: whether the server reads any of these, or can't say. */
    mayStillRead,
    /** The same, asked now: a run somebody else started since the page opened is not in the last answer. */
    askMayStillRead: async (ids?: string[]) => {
      await server.refetch()
      return mayStillRead(ids)
    },
  }
}

function refreshResults(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['parse-analysis'] })
  void queryClient.invalidateQueries({ queryKey: ['grouped-requests'] })
  void queryClient.invalidateQueries({
    queryKey: ['parse-result-with-fallback'],
  })
  void queryClient.invalidateQueries({ queryKey: ['parse-results-batch'] })
  void queryClient.invalidateQueries({ queryKey: ['parse-results-batch-dual'] })
}

/**
 * Hook to clear parse analysis results (with optional scoped filters)
 */
export function useClearParseAnalysis() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (filters?: ScopedClearFilters) =>
      debugService.clearParseAnalysis(fetchWithAuth, filters),
    // After a failure too: a Clear can stop half way
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['parse-analysis'] })
      void queryClient.invalidateQueries({ queryKey: ['original-requests'] })
      void queryClient.invalidateQueries({ queryKey: ['grouped-requests'] })
      void queryClient.invalidateQueries({ queryKey: ['parse-results-batch'] })
      void queryClient.invalidateQueries({ queryKey: ['parse-results-batch-dual'] })
    },
  })
}

/**
 * Hook to clear a single parse analysis result
 */
export function useClearSingleParseAnalysis() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (originalRequestId: string) =>
      debugService.clearSingleParseAnalysis(originalRequestId, fetchWithAuth),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['parse-analysis'] })
      void queryClient.invalidateQueries({ queryKey: ['original-requests'] })
      void queryClient.invalidateQueries({ queryKey: ['grouped-requests'] })
      void queryClient.invalidateQueries({ queryKey: ['parse-results-batch'] })
      void queryClient.invalidateQueries({ queryKey: ['parse-results-batch-dual'] })
    },
  })
}

/**
 * Hook to fetch original requests grouped by camper
 */
export function useGroupedRequests(filters: GroupedRequestsFilters) {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()

  const filterArg =
    filters.session_cm_ids !== undefined || filters.source_field !== undefined
      ? {
          ...(filters.session_cm_ids !== undefined && {
            sessionCmIds: filters.session_cm_ids,
          }),
          ...(filters.source_field !== undefined && {
            sourceField: filters.source_field,
          }),
        }
      : undefined

  return useQuery({
    queryKey: ['grouped-requests', filters.year, filterArg],
    queryFn: () => debugService.listGroupedRequests(filters, fetchWithAuth),
    enabled: isAuthenticated && !!filters.year,
    ...userDataOptions,
  })
}

// ============================================================================
// Prompt Editor Hooks
// ============================================================================

/**
 * Hook to fetch the list of available prompts
 */
export function usePromptsList() {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.prompts(),
    queryFn: () => debugService.listPrompts(fetchWithAuth),
    enabled: isAuthenticated,
    ...userDataOptions,
  })
}

/**
 * Hook to fetch a specific prompt's content
 */
export function usePrompt(name: string | null) {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.prompt(name ?? ''),
    queryFn: () => {
      if (!name) throw new Error('Prompt name is required')
      return debugService.getPrompt(name, fetchWithAuth)
    },
    enabled: isAuthenticated && !!name,
    ...userDataOptions,
  })
}

/**
 * Hook to update a prompt's content
 */
export function useUpdatePrompt() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ name, content }: { name: string; content: string }) =>
      debugService.updatePrompt(name, content, fetchWithAuth),
    onSuccess: (_data, variables) => {
      // Invalidate both the specific prompt and the list
      void queryClient.invalidateQueries({
        queryKey: queryKeys.prompt(variables.name),
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.prompts() })
    },
  })
}
