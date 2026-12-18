import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { sortSessionsByDate } from '../utils/sessionUtils'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { useAuth } from '../contexts/AuthContext'
import { liveOnly } from '../utils/retired'
import {
  getSummerWindow,
  registrationSection,
  type RegistrationSection,
} from '../utils/sessionTypePredicates'

/** A camp_sessions row as the table reads it. */
export type AdminSession = Record<string, unknown> & {
  cm_id: number
  name: string
  session_type: string
  start_date: string
  end_date: string
  retired_at?: string | null
}

/** An AdminSession with the Manage > Registration section it is listed under. */
export type AdminSessionWithSection = AdminSession & { section: RegistrationSection }

/**
 * Every session Manage > Registration lists: all session types, live (not retired), and not on the season's
 * not-running list (`notRunning`: the cm_ids the season-facts read marks `not_running`; undefined removes none).
 * Each carries its `section` (utils/sessionTypePredicates `registrationSection`).
 *
 * The read is the year's whole `camp_sessions` and the shaping is a `select`, so the key stays one per year.
 */
export function useAdminSessions(year: number, notRunning?: ReadonlySet<number>) {
  const { isLoading } = useAuth()

  const select = useCallback(
    (all: AdminSession[]): AdminSessionWithSection[] => {
      // The window is a fact about the season, so every main bounds it, retired or not. Only then is a session
      // CampMinder no longer returns hidden: the table offers sessions to configure (PERSON-RETIRE, OD-08 "the
      // mix"; utils/retired.ts).
      const summerWindow = getSummerWindow(all)
      const running = liveOnly(all).filter((s) => !notRunning?.has(s.cm_id))
      return sortSessionsByDate(
        running.map((s) => ({ ...s, section: registrationSection(s, summerWindow) }))
      )
    },
    [notRunning]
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
