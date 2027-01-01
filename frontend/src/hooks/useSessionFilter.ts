/**
 * The Campers list's session filter: one or several picks (#3513), which stand in the address as Analytics' do. The
 * address keeps what was picked when the season changes, and this derives the viewed season's own sessions from it
 * (`counterpartInSeason`), so a change of season follows each session and changing back returns to the very ones picked.
 * A session that season did not run is left out; with none left it shows the whole summer.
 */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { faceOf, severalWords } from '../pages/metrics/scopeLine'
import type { Session } from '../types/app-types'
import {
  ALL_SUMMER_PICK,
  readPick,
  samePick,
  settlePick,
  sortedPick,
  writePick,
  type AnalyticsPick,
} from '../utils/analyticsPick'
import { liveOnly } from '../utils/retired'
import {
  counterpartInSeason,
  resolveSession,
  SUMMER_ADDRESSES,
  type NamedSession,
  type SeasonIndexState,
} from '../utils/sessionForSeason'
import { useSeasonIndex } from './useSeasonIndex'

export interface SessionFilter {
  /** What is picked, in the viewed season's own sessions; as the address has it while waiting. */
  pick: AnalyticsPick
  setPick: (pick: AnalyticsPick) => void
  /** The picks' names while this season's answer to them is still loading, else null. */
  waitingFor: string | null
}

/** What the address asks for, in the viewed season's own sessions. */
function inSeason(
  asked: AnalyticsPick,
  /** The sessions picked on this page, with the season they were picked in. */
  known: readonly NamedSession[],
  {
    year,
    sessions,
    isLoading,
    index,
  }: { year: number; sessions: readonly Session[]; isLoading: boolean; index: SeasonIndexState }
): Pick<SessionFilter, 'pick' | 'waitingFor'> {
  if (asked.sessions.length === 0) return { pick: asked, waitingFor: null }

  const seasons = sessions.map((s) => ({ ...s, year }))
  const found = asked.sessions.map((cmId): NamedSession | 'loading' | undefined => {
    const source = known.find((s) => s.cm_id === cmId)
    if (source && source.year !== year) {
      return index === 'loading'
        ? 'loading'
        : counterpartInSeason(source, year, liveOnly(seasons), index)
    }
    // Picked in this season, or a link's: an id this season lists, else the session another season had under it
    const answer = resolveSession({
      segment: String(cmId),
      year,
      sessions: seasons,
      index,
      book: SUMMER_ADDRESSES,
      shown: null,
    })
    if (answer.status === 'found') return answer.session
    return answer.status === 'loading' ? 'loading' : undefined
  })
  if (isLoading || found.includes('loading')) {
    return { pick: asked, waitingFor: faceOf(severalWords(asked, known).names) }
  }
  const here = found.flatMap((s) => (s && s !== 'loading' ? [s.cm_id] : []))
  const pick = settlePick(sortedPick({ ...asked, sessions: here }), sessions)
  const nothingLeft = pick.sessions.length + pick.groups.length === 0
  return { pick: nothingLeft ? ALL_SUMMER_PICK : pick, waitingFor: null }
}

export function useSessionFilter(
  year: number,
  /** The viewed season's sessions in the filter. */
  sessions: Session[],
  isLoading: boolean
): SessionFilter {
  const { index } = useSeasonIndex()
  const [searchParams, setSearchParams] = useSearchParams()
  // With their season: an id alone can be another session's in another one
  const [chosen, setChosen] = useState<{ pick: AnalyticsPick; sessions: NamedSession[] }>()

  const filter = useMemo(() => {
    const params = new URLSearchParams(searchParams)
    // This list has no lengths
    params.delete('duration')
    const asked = readPick(params, ALL_SUMMER_PICK)
    const known = chosen && samePick(chosen.pick, asked) ? chosen.sessions : []
    return inSeason(asked, known, { year, sessions, isLoading, index })
  }, [searchParams, chosen, year, sessions, isLoading, index])

  const setPick = (next: AnalyticsPick) => {
    setChosen({
      pick: next,
      sessions: sessions
        .filter((s) => next.sessions.includes(s.cm_id))
        .map(({ cm_id, name, session_type, parent_id }) => ({
          year,
          cm_id,
          name,
          session_type,
          parent_id,
        })),
    })
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev)
        writePick(params, next, ALL_SUMMER_PICK)
        return params
      },
      { replace: true }
    )
  }

  return { ...filter, setPick }
}
