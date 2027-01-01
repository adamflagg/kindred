import { useQuery } from '@tanstack/react-query'
import { pb } from '../../lib/pocketbase'
import { RUNNING_FILTER } from '../../utils/cancelled'
import { queryKeys } from '../../utils/queryKeys'
import { MARKS_FRESHNESS } from '../useSessionSatisfaction'

interface ScenarioCabin {
  sessionCmId: number
  bunkCmId: number | null
  bunkName: string | null
}

interface DraftRow {
  expand?: { session?: { cm_id?: number }; bunk?: { cm_id?: number; name?: string } }
}

/**
 * Where a scenario has one camper, one row per session. For a camper panel whose caller does not know the cabin; the
 * board does, and passes it. As fresh as the Met and Unmet marks shown beside it, so the two stay one answer.
 */
export function useScenarioCabins(
  personCmId: number | null,
  year: number,
  scenarioId: string | null
) {
  return useQuery({
    queryKey: queryKeys.scenarioCabins(scenarioId, personCmId, year),
    queryFn: async (): Promise<ScenarioCabin[]> => {
      const rows = await pb.collection('bunk_assignments_draft').getFullList<DraftRow>({
        filter: pb.filter(
          `scenario = {:scenario} && person.cm_id = {:person} && year = {:year} && session.${RUNNING_FILTER}`,
          { scenario: scenarioId, person: personCmId, year }
        ),
        expand: 'session,bunk',
      })
      return rows.map(({ expand }) => ({
        sessionCmId: expand?.session?.cm_id ?? 0,
        bunkCmId: expand?.bunk?.cm_id ?? null,
        bunkName: expand?.bunk?.name ?? null,
      }))
    },
    enabled: scenarioId !== null && personCmId !== null,
    ...MARKS_FRESHNESS,
  })
}
