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

/** A camp_sessions row as Manage › Registration reads it. */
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
 * Every session Manage > Registration lists: all session types, live (not retired), and not hidden (`hidden`: the
 * cm_ids the season-facts read marks `placeholder`, the holders; undefined removes none). A not-running or cancelled
 * session is listed, read-only, by the card (owner: "hide retired, read only cancelled").
 * Each carries its `section` (utils/sessionTypePredicates `registrationSection`).
 *
 * The read is the year's whole `camp_sessions` and the shaping is a `select`, so the key stays one per year.
 */
export function useAdminSessions(year: number, hidden?: ReadonlySet<number>) {
  const { isLoading } = useAuth()

  const select = useCallback(
    (all: AdminSession[]): AdminSessionWithSection[] => {
      // The window is a fact about the season, so every main bounds it, retired or not. Only then is a session
      // CampMinder no longer returns hidden: the card offers sessions to configure (PERSON-RETIRE, OD-08 "the
      // mix"; utils/retired.ts).
      const summerWindow = getSummerWindow(all)
      const listed = liveOnly(all).filter((s) => !hidden?.has(s.cm_id))
      return sortSessionsByDate(
        listed.map((s) => ({ ...s, section: registrationSection(s, summerWindow) }))
      )
    },
    [hidden]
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
