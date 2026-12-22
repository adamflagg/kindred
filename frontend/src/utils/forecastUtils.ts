import type { ForecastOutsideRow, ForecastResponse, SessionForecast } from '../types/forecast'
import {
  isAgSession,
  isMainOrEmbedded,
  isQuestSession,
  isTeenProgram,
} from './sessionTypePredicates'

/** A session's row, with the all-gender cabins it already counts listed under it. */
export interface ForecastGroup {
  session: SessionForecast
  cabins: SessionForecast[]
}

export interface ForecastSection {
  key: 'camp' | 'quest' | 'teen'
  label: string
  groups: ForecastGroup[]
  /** What the prior totals count beyond the sessions. */
  outside: readonly ForecastOutsideRow[]
  /** The server's: each session, goal and price once, the prior years over their whole scope. */
  total: SessionForecast | null
}

const SECTIONS = [
  {
    key: 'camp',
    label: 'At Camp',
    holds: (s: SessionForecast) => isMainOrEmbedded(s) || isAgSession(s),
  },
  { key: 'quest', label: 'Quests', holds: isQuestSession },
  { key: 'teen', label: 'Teen Programs', holds: isTeenProgram },
] as const

/** The sections that hold any row. A cabin whose session is not listed is a row of its own, after the sessions. */
export function buildForecastSections(
  sessions: readonly SessionForecast[],
  data: Pick<ForecastResponse, 'section_totals' | 'outside_rows'>
): ForecastSection[] {
  return SECTIONS.flatMap(({ key, label, holds }) => {
    const own = sessions.filter(holds)
    const tops = own.filter((s) => s.parent_cm_id == null)
    if (tops.length === 0) return []
    const ordered = [...tops.filter((s) => !isAgSession(s)), ...tops.filter(isAgSession)]
    return [
      {
        key,
        label,
        groups: ordered.map((session) => ({
          session,
          cabins: own.filter((s) => s.parent_cm_id === session.session_cm_id && s !== session),
        })),
        outside: data.outside_rows?.[key] ?? [],
        total: data.section_totals[key] ?? null,
      },
    ]
  })
}
