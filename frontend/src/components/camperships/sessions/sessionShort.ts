import {
  namerBy,
  sessionName,
  sessionNameLadder,
  type SessionNameForm,
  type SessionNamer,
  type TypedSessionName,
} from '../../../utils/sessionName'

/**
 * A session's name in a one-line cell (design-language §14, ruled 10-09): the tiny form for Family
 * Camp (FC1, WFC, RSC), "SCIT" for an SCIT session (owner 2026-10-10), the short form for everything
 * else (Session 2, AG 2 (7-8), a Quest whole). The full name always goes in the cell's title.
 * `sessionType` is the record's `camp_sessions.session_type`, never guessed from the name (#2790).
 */
export function aidSessionName(name: string, sessionType: string, year: number): string {
  if (name === '') return ''
  return sessionType === 'scit' ? SCIT : sessionName(name, cellForm(sessionType), year)
}

const cellForm = (sessionType: string): SessionNameForm =>
  sessionType === 'family' ? 'tiny' : 'short'

/** `aidSessionName` and the longer names after it, for a list where two sessions must read apart (`namesApart`). */
export function aidSessionLadder(session: TypedSessionName, year: number): string[] {
  const names = sessionNameLadder(session, cellForm(session.session_type), year)
  return session.session_type === 'scit' ? [SCIT, ...names] : names
}

/**
 * Counselor and Specialist In-Training, two CampMinder sessions of type scit, read as ONE "SCIT" in
 * Camperships (owner 2026-10-10, "approved to combine SCIT"), the full name on hover. Camperships
 * only: the app-wide #2790 vocabulary (CIT / SIT) is untouched.
 */
export const SCIT = 'SCIT'

/** The Camperships session cell's SHORT form (SessionNameCell; ux3 statistics-12): `sessionName`'s, except "SCIT". */
export function aidCellShortName(name: string, sessionType: string, year: number): string {
  return sessionType === 'scit' ? SCIT : sessionName(name, 'short', year)
}

/**
 * A session's Camperships TINY form (Requests' Session cell, ruled 10-09): #2790's tiny, except that
 * SCIT is "SCIT".
 */
export function aidTinyName(name: string, sessionType: string, year: number): string {
  return sessionType === 'scit' ? SCIT : sessionName(name, 'tiny', year)
}

/**
 * The season's Camperships names, two that would print the same each a step longer (owner, 2026-12-23, #2790). `season`
 * is EVERY session of the season (`useAidSessionRecords`), not the ones a list holds: else a session reads short on
 * that list and longer on every other page. Both in-training sessions stay the one "SCIT".
 */
const aidNamer =
  (ladder: (session: TypedSessionName, year: number) => string[]) =>
  (season: readonly TypedSessionName[], year: number): SessionNamer =>
    namerBy(season, (s) => (s.session_type === 'scit' ? [SCIT] : ladder(s, year)))

/** `aidTinyName` by the season. */
export const aidTinyNamer = aidNamer((s, year) => sessionNameLadder(s, 'tiny', year))
/** `aidSessionName` by the season. */
export const aidSessionNamer = aidNamer(aidSessionLadder)
/** `aidCellShortName` by the season. */
export const aidCellShortNamer = aidNamer((s, year) => sessionNameLadder(s, 'short', year))
