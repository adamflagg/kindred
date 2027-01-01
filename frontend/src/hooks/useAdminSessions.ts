import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { sortSessionsByDate } from '../utils/sessionUtils'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { useAuth } from '../contexts/AuthContext'
import { isCancelled } from '../utils/cancelled'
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
  cancelled_at?: string | null
}

/** An AdminSession with the Manage > Registration section it is listed under. */
export type AdminSessionWithSection = AdminSession & { section: RegistrationSection }

/**
 * Every session Manage > Registration lists: all session types, live (not retired), not cancelled, and not hidden
 * (`hidden`: the cm_ids the season-facts read marks `placeholder`, the holders; undefined removes none). A not-running
 * session is listed, read-only, by the card. A cancelled one is only in the card's cancellation mode (owner,
 * 2026-12-31), which has a read of its own.
 * Each carries its `section` (utils/sessionTypePredicates `registrationSection`).
 *
 * The read is the year's whole `camp_sessions` and the shaping is a `select`, so the key stays one per year.
 */
export function useAdminSessions(year: number, hidden?: ReadonlySet<number>) {
  return useSeasonSessions(year, false, hidden)
}

/**
 * The cancelled ones `useAdminSessions` leaves out, from the same read: a fee that one of them shares with sessions on
 * the card is saved to it too. None is ever shown.
 */
export function useCancelledAdminSessions(year: number, hidden?: ReadonlySet<number>) {
  return useSeasonSessions(year, true, hidden)
}

function useSeasonSessions(year: number, cancelled: boolean, hidden?: ReadonlySet<number>) {
  const { isLoading } = useAuth()

  const select = useCallback(
    (all: AdminSession[]): AdminSessionWithSection[] => {
      // The window is a fact about the season, so every main bounds it, retired, cancelled or neither. Only then is a
      // session CampMinder no longer returns hidden: the card offers sessions to configure (PERSON-RETIRE, OD-08 "the
      // mix"; utils/retired.ts).
      const summerWindow = getSummerWindow(all)
      const listed = liveOnly(all).filter(
        (s) => isCancelled(s.cancelled_at) === cancelled && !hidden?.has(s.cm_id)
      )
      return sortSessionsByDate(
        listed.map((s) => ({ ...s, section: registrationSection(s, summerWindow) }))
      )
    },
    [cancelled, hidden]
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
