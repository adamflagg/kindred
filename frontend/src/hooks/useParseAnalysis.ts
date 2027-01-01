/**
 * React Query hooks for debug parse analysis
 */

import { useIsMutating, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { debugService } from '../services/debug'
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

/**
 * Hook to run Phase 1 parsing on selected requests. `isPending` while any run goes on, also one
 * that an earlier visit to the page started.
 */
export function useParsePhase1Only() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  // From the cache, not the mutation: that one knows only the run started last
  const running = useIsMutating({ mutationKey: PARSE_PHASE1 })

  const mutation = useMutation({
    mutationKey: PARSE_PHASE1,
    mutationFn: (request: Phase1OnlyRequest) =>
      debugService.parsePhase1Only(request, fetchWithAuth),
    // After a failure too: what was read before it is saved
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['parse-analysis'] })
      void queryClient.invalidateQueries({ queryKey: ['grouped-requests'] })
      void queryClient.invalidateQueries({
        queryKey: ['parse-result-with-fallback'],
      })
      void queryClient.invalidateQueries({ queryKey: ['parse-results-batch'] })
      void queryClient.invalidateQueries({ queryKey: ['parse-results-batch-dual'] })
    },
  })
  return { ...mutation, isPending: running > 0 }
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
