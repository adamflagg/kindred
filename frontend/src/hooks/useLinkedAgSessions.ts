/**
 * The all-gender groups of a main session.
 *
 * AG bunks live in sessions of their own whose `parent_id` points at the main
 * session's `cm_id` (see docs/architecture/session-types.md); a session can have
 * one group per grade range. This mirrors the bunk board's `getAgSessions` /
 * `shouldShowAgArea` gate: every group that has bunk_plans is offered.
 */
import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { queryKeys } from '../utils/queryKeys'
import { useYear } from './useCurrentYear'
import type { Session } from '../types/app-types'
import type { BunkPlansResponse } from '../types/pocketbase-types'
import { RUNNING_FILTER } from '../utils/cancelled'

/** `data`: the groups' CampMinder ids, in order; empty when there is none with a cabin. */
export function useLinkedAgSessions(mainSessionCmId: number) {
  const year = useYear()

  return useQuery({
    queryKey: queryKeys.linkedAgSession(mainSessionCmId, year),
    queryFn: async (): Promise<number[]> => {
      const sessions = await pb
        .collection<Session>('camp_sessions')
        .getFullList({ filter: `year = ${year} && ${RUNNING_FILTER}` })
      const groups = sessions.filter(
        (s) => s.session_type === 'ag' && s.parent_id === mainSessionCmId
      )
      if (groups.length === 0) return []
      const plans = await pb.collection<BunkPlansResponse>('bunk_plans').getFullList({
        filter: `year = ${year} && (${groups.map((s) => `session = "${s.id}"`).join(' || ')})`,
      })
      const planned = new Set(plans.map((plan) => plan.session))
      return groups
        .filter((s) => planned.has(s.id))
        .map((s) => s.cm_id)
        .sort((a, b) => a - b)
    },
  })
}
