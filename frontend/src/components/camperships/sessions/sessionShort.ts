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
  return sessionType === 'scit' ? SCIT : sessionName(name, sessionType, cellForm(sessionType), year)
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
 * only: the app-wide #2790 vocabulary (CIT / SIT, sessionName.pins.test.ts) is untouched.
 */
export const SCIT = 'SCIT'

/** The unnumbered weekends the Camperships cell shortens a longer name to (the final mocks' NAMED_WEEKENDS). */
const NAMED_WEEKENDS = ['Winter Family Camp', 'Ready, Set, Camp'] as const

/**
 * The Camperships session cell's SHORT form (SessionNameCell; ux3 statistics-12): `sessionName`'s
 * short form, except that an SCIT session (or the shared SCIT row) is "SCIT", and that a family name
 * ENDING in a named weekend ("JFAM Winter Family Camp") is that weekend, as the final mock's sessForm
 * draws it, so it fits a one-line cell. Camperships only (coordinator 10-10): the app-wide `short`
 * drops the words in front of a weekend only for the names in `weekendNames.ts`.
 */
export function aidCellShortName(name: string, sessionType: string, year: number): string {
  if (sessionType === 'scit') return SCIT
  const short = sessionName(name, sessionType, 'short', year)
  // Both must end in it: a name staff gave that says something else stands.
  const named =
    sessionType === 'family'
      ? NAMED_WEEKENDS.find((weekend) => name.endsWith(weekend) && short.endsWith(weekend))
      : undefined
  return named ?? short
}

/**
 * A session's Camperships TINY form (Requests' Session cell, ruled 10-09): #2790's tiny, except that
 * SCIT is "SCIT".
 */
export function aidTinyName(name: string, sessionType: string, year: number): string {
  return sessionType === 'scit' ? SCIT : sessionName(name, sessionType, 'tiny', year)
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
export const aidCellShortNamer = aidNamer((s, year) => [
  aidCellShortName(s.name, s.session_type, year),
  ...sessionNameLadder(s, 'short', year),
])
