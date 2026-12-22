/**
 * The Campers list's session filter. It keeps the session the user picked with its season, and derives
 * the filter for the season being viewed (`counterpartInSeason`), so a change of season follows the
 * session and changing back returns to the very one picked. A season with nothing for it shows the
 * whole summer, as Analytics does.
 */
import { useState } from 'react'
import type { Session } from '../types/app-types'
import { FILTER_ALL } from '../utils/allCampersUtils'
import { liveOnly } from '../utils/retired'
import { counterpartInSeason, type NamedSession } from '../utils/sessionForSeason'
import { useSeasonIndex } from './useSeasonIndex'

export interface SessionFilter {
  /** A group value (`FILTER_*`) or a session's PocketBase id in the viewed season; '' while waiting. */
  value: string
  setValue: (value: string) => void
  /** The picked session's name while this season's answer to it is still loading, else null. */
  waitingFor: string | null
}

export function useSessionFilter(
  year: number,
  /** The viewed season's sessions in the filter. */
  sessions: Session[],
  isLoading: boolean
): SessionFilter {
  const { index } = useSeasonIndex()
  const [pick, setPick] = useState<string | NamedSession>(FILTER_ALL)

  const setValue = (value: string) => {
    const session = sessions.find((s) => s.id === value)
    setPick(
      session
        ? {
            year,
            cm_id: session.cm_id,
            name: session.name,
            session_type: session.session_type,
            parent_id: session.parent_id,
          }
        : value
    )
  }

  if (typeof pick === 'string') return { value: pick, setValue, waitingFor: null }
  if (isLoading || (pick.year !== year && index === 'loading')) {
    return { value: '', setValue, waitingFor: pick.name }
  }
  const cmId =
    pick.year === year
      ? pick.cm_id
      : counterpartInSeason(
          pick,
          year,
          liveOnly(sessions).map((s) => ({ ...s, year })),
          index
        )?.cm_id
  const here = sessions.find((s) => s.cm_id === cmId)
  return { value: here?.id ?? FILTER_ALL, setValue, waitingFor: null }
}
