import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { sortSessionsByDate } from '../utils/sessionUtils'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { useAuth } from '../contexts/AuthContext'
import { liveOnly } from '../utils/retired'
import {
  SUMMER_CAMP_TYPES,
  TEEN_PROGRAM_TYPES,
  getSummerWindow,
  isSummerTeenSession,
  isTeenProgram,
} from '../utils/sessionTypePredicates'
import {
  resolveProgram,
  type ProgramShape,
} from '../components/camperships/season/rules/programsCostsModel'

// Camp + quest + teen programs. Teens are window-gated below so off-season
// scit/tli (fall Family-Camp CIT, year-round Teen Interns) never reach the table.
const ADMIN_SESSION_TYPES: readonly string[] = [...SUMMER_CAMP_TYPES, ...TEEN_PROGRAM_TYPES]

/** An approved aid rules `programs` section: key to program. The table reads which sessions a program claims. */
export type AidPrograms = Readonly<Record<string, ProgramShape>>

/** A camp_sessions row as the table reads it. */
export type AdminSession = Record<string, unknown> & {
  cm_id: number
  name: string
  session_type: string
  start_date: string
  end_date: string
  retired_at?: string | null
  /** True for a session the table shows only because an approved aid program claims it: price inputs, no goal. */
  aidOnly?: true
}

/**
 * The sessions Manage › Registration shows: camp, quest and in-window teen sessions (as before), plus every session
 * an approved aid program claims this season (`programs`). The claim follows the server's `resolve_program`: an
 * explicit session id, then a session type, then an AG session's parent; a program closed to aid or priced by typed
 * amounts takes no catalog price (validation.py `_group_sessions`), so it claims none. Claimed sessions outside the
 * table's own list (Family Camp weekends, a session CampMinder no longer returns, an off-season teen session) come
 * back flagged `aidOnly`.
 *
 * The read is the year's whole `camp_sessions` and the shaping is a `select`, so the key stays one per year and the
 * rules (a separate read, gated by its own permission) only change what is picked from it.
 */
export function useAdminSessions(year: number, programs?: AidPrograms) {
  const { isLoading } = useAuth()

  const select = useCallback(
    (all: AdminSession[]): AdminSession[] => {
      const sessions = all.filter((s) => ADMIN_SESSION_TYPES.includes(s.session_type))
      // The window is a fact about the season, so every main bounds it, retired or not. Only then is a session
      // CampMinder no longer returns hidden: the table offers sessions to configure (PERSON-RETIRE, OD-08 "the
      // mix"; utils/retired.ts).
      const summerWindow = getSummerWindow(sessions)
      const gated = liveOnly(sessions).filter(
        (s) =>
          !isTeenProgram(s as { session_type?: string | null }) ||
          isSummerTeenSession(
            s as { session_type?: string | null; start_date?: string; end_date?: string },
            summerWindow
          )
      )
      const onTable = new Set(gated.map((s) => s.cm_id))
      const byCmId = new Map(all.map((s) => [s.cm_id, s]))
      const claimed: AdminSession[] = []
      if (programs !== undefined) {
        const doc = { programs, cost: {}, pools: {} }
        for (const s of all) {
          if (onTable.has(s.cm_id)) continue
          const parent = byCmId.get(Number(s['parent_id'] ?? 0))
          const key = resolveProgram(
            doc,
            s.cm_id,
            s.session_type,
            parent === undefined ? undefined : { cmId: parent.cm_id, type: parent.session_type }
          )
          const program = key === null ? undefined : programs[key]
          if (program === undefined || program.open_to_aid === false) continue
          if (program.cost_source === 'typed') continue
          claimed.push({ ...s, aidOnly: true })
        }
      }
      return sortSessionsByDate([...gated, ...claimed])
    },
    [programs]
  )

  return useQuery({
    queryKey: queryKeys.adminSessions(year),
    queryFn: async () =>
      (await pb.collection('camp_sessions').getFullList({
        filter: `year = ${year}`,
        sort: 'start_date',
      })) as unknown as AdminSession[],
    select,
    enabled: year > 0 && !isLoading,
    ...userDataOptions,
  })
}
