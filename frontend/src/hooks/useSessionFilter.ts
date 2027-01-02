/**
 * The Campers list's session filter: one or several picks (#3513), which stand in the address as Analytics' do. A change
 * of season follows each picked session (`counterpartInSeason`) and the address with it; what was picked is kept with its
 * season, so changing back returns to the very ones picked. A session that season did not run is left out; with none left
 * the list shows the whole summer.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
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
  /** Reads the other seasons' sessions again, where that failed and a pick could not be looked up, else null. */
  retryLookup: (() => void) | null
}

/** The picks with the season they were made in: an id alone can be another session's in another season. */
interface Made {
  groups: AnalyticsPick['groups']
  sessions: readonly NamedSession[]
  /** How the address reads now: this season's answer to them, and until it is written what stood there before. */
  addresses: readonly AnalyticsPick[]
}

interface Season {
  year: number
  sessions: readonly Session[]
  isLoading: boolean
  index: SeasonIndexState
}

const isHere = (s: NamedSession | 'loading' | undefined): s is NamedSession =>
  s !== undefined && s !== 'loading'

/** The viewed season's own sessions for what was picked (`made`), or for a link nothing is known of yet. */
function inSeason(asked: AnalyticsPick, made: Made | undefined, season: Season) {
  const { year, index } = season
  const sessions = season.sessions.map((s) => ({ ...s, year }))
  const found = made
    ? made.sessions.map((source): NamedSession | 'loading' | undefined => {
        if (source.year === year) return sessions.find((s) => s.cm_id === source.cm_id)
        if (index === 'loading') return 'loading'
        return counterpartInSeason(source, year, liveOnly(sessions), index)
      })
    : asked.sessions.map((cmId): NamedSession | 'loading' | undefined => {
        // An id this season lists, else the session another season had under it
        const answer = resolveSession({
          segment: String(cmId),
          year,
          sessions,
          index,
          book: SUMMER_ADDRESSES,
          shown: null,
        })
        if (answer.status === 'found') return answer.session
        return answer.status === 'loading' ? 'loading' : undefined
      })
  if (found.length > 0 && (season.isLoading || found.includes('loading'))) {
    const names = severalWords(asked, made?.sessions ?? []).names
    return { pick: asked, here: [], waitingFor: faceOf(names), lookupFailed: false }
  }
  const here = found.filter(isHere)
  const pick = settlePick(
    sortedPick({
      groups: made?.groups ?? asked.groups,
      sessions: here.map((s) => s.cm_id),
      lengths: [],
    }),
    sessions
  )
  const nothingLeft = pick.sessions.length + pick.groups.length === 0
  return {
    pick: nothingLeft ? ALL_SUMMER_PICK : pick,
    here,
    waitingFor: null,
    lookupFailed: index === 'failed' && found.includes(undefined),
  }
}

export function useSessionFilter(
  year: number,
  /** The viewed season's sessions in the filter. */
  sessions: Session[],
  /** They are not read yet, or could not be. */
  unread: boolean
): SessionFilter {
  const { index, retry } = useSeasonIndex()
  // Season 0: which one it is isn't known yet
  const isLoading = unread || year === 0
  const [searchParams, setSearchParams] = useSearchParams()
  const [made, setMade] = useState<Made>()

  const asked = useMemo(() => {
    const params = new URLSearchParams(searchParams)
    // This list has no lengths
    params.delete('duration')
    return readPick(params, ALL_SUMMER_PICK)
  }, [searchParams])
  // Another address than these picks have now is a new pick: a plain link to the page shows the whole summer
  const own = made?.addresses.some((a) => samePick(a, asked)) ? made : undefined
  const { pick, here, waitingFor, lookupFailed } = useMemo(
    () => inSeason(asked, own, { year, sessions, isLoading, index }),
    [asked, own, year, sessions, isLoading, index]
  )
  // Without the other seasons' sessions a missing one proves nothing: the address, and what it asks for, stay
  const settled = waitingFor === null && !isLoading && (index !== 'failed' || samePick(pick, asked))

  const addresses = samePick(pick, asked) ? [pick] : [asked, pick]
  if (settled && own === undefined) {
    setMade({
      groups: pick.groups,
      sessions: here
        .filter((s) => pick.sessions.includes(s.cm_id))
        .map(({ cm_id, name, session_type, parent_id }) => ({
          year,
          cm_id,
          name,
          session_type,
          parent_id,
        })),
      addresses,
    })
  } else if (
    settled &&
    own &&
    (own.addresses.length !== addresses.length ||
      !addresses.every((a) => own.addresses.some((b) => samePick(a, b))))
  ) {
    setMade({ ...own, addresses })
  }

  const write = useCallback(
    (next: AnalyticsPick) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          writePick(params, next, ALL_SUMMER_PICK)
          return params
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )
  // The address follows the season, so a link to the page opens what it shows
  const follow = settled && !samePick(pick, asked)
  useEffect(() => {
    if (follow) write(pick)
  }, [follow, pick, write])

  const setPick = (next: AnalyticsPick) => {
    // A new pick, also where its ids are ones the last picks had in another season
    setMade(undefined)
    write(next)
  }

  return { pick, setPick, waitingFor, retryLookup: lookupFailed ? retry : null }
}
