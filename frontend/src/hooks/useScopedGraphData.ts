/**
 * Hook to fetch a scoped social network graph for a session.
 *
 * Wraps `socialGraphService.getSessionSocialGraph` with scope params (units,
 * bunks, cross_scope) so the server returns a subgraph and runs a fresh fcose
 * layout on just the in-scope nodes — that's the real fix for "two distant
 * bunks stay distant when zoomed in." React Query caches per (session, year,
 * scenario, filter) tuple and uses `placeholderData: keepPreviousData` so
 * switching between filters renders the prior subgraph until the new one
 * arrives. Re-selecting a previously-fetched scope is instant.
 *
 * Several sessions (the all-gender groups of one main session) are read side by
 * side and drawn as one graph; when one of them fails, the whole read fails.
 *
 * When `filter` is empty, this hook fetches the unscoped graph — no need to
 * switch hooks based on filter activity at the call site.
 */
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { socialGraphService } from '../services/socialGraph'
import { joinGraphs, type DrawnGraph } from '../components/graph/joinGraphs'
import type { FilterState } from '../components/graph/graphFilter'
import { unitToSlug } from '../components/graph/graphFilter'
import { queryKeys } from '../utils/queryKeys'
import { useYear } from './useCurrentYear'
import { useApiWithAuth } from './useApiWithAuth'
import { useScenario } from './useScenario'

/** Stable signature for the React Query key — sorted so equivalent filters
 *  hit the same cache slot regardless of selection order. */
function filterSignature(filter: FilterState): {
  units: string[]
  bunks: string[]
  cross: boolean
} {
  return {
    units: [...filter.units].map(unitToSlug).sort(),
    bunks: [...filter.bunks].map((b) => b.toLowerCase()).sort(),
    cross: filter.edgeMode === 'cross-scope',
  }
}

export function useScopedGraphData(sessionCmIds: readonly number[], filter: FilterState) {
  const currentYear = useYear()
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  const { currentScenario } = useScenario()
  const scenarioId = currentScenario?.id ?? null

  const sig = filterSignature(filter)
  const isFilterActive = sig.units.length > 0 || sig.bunks.length > 0

  return useQuery<DrawnGraph>({
    // Keyed under the shared `'social-graph'` root so a single
    // `socialGraphPrefix()` invalidation refreshes this hook. Without that
    // prefix-match, request mutations would leave the rendered graph stale
    // (Issue #1040, scan-it Finding #1).
    queryKey: queryKeys.scopedSocialGraph(
      sessionCmIds,
      currentYear,
      scenarioId,
      sig.units.join(','),
      sig.bunks.join(','),
      sig.cross
    ),
    enabled: !isAuthLoading,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const scope = isFilterActive
        ? { units: sig.units, bunks: sig.bunks, crossScope: sig.cross }
        : undefined
      return joinGraphs(
        await Promise.all(
          sessionCmIds.map(async (sessionCmId) => ({
            sessionCmId,
            graph: await socialGraphService.getSessionSocialGraph(
              sessionCmId,
              currentYear,
              fetchWithAuth,
              scenarioId,
              scope
            ),
          }))
        )
      )
    },
  })
}
