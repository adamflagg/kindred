/**
 * Which session of the season being viewed an address, or a change of season, opens.
 *
 * An address holds a session's NAME (`/summer/session/taste-1`, `/weekend/fc5`), and names change
 * between seasons. The session lineage (`sessionLineage.ts`) says which session is "the same one".
 *
 * Changing the season on a page that shows a session (a flip):
 *   F1. the session's own lineage, even when another session here has the same name;
 *   F2. an all-gender cabin has no lineage: the same id that season;
 *   F3. no lineage answer, but that very name exists here (seasons before 2022 are not all linked);
 *   then `parentCounterpart` (a part or a cabin opens its parent's session);
 *   F4. otherwise nothing: the page says so by name.
 * Opening an address:
 *   L1. a name used in the season being viewed always wins, and needs no lineage map;
 *   L2, L3. an id, or a name another season used: from the nearest season that used it (the later
 *       one on a tie) whose own lineage runs here, else whose parent's does;
 *   L4. otherwise nothing, named after the nearest season that used it.
 *
 * Several parts of one program (`sameSessionIn`) open the first by start date.
 */
import { resolveWeekendRef, weekendRef, weekendSlug } from '../components/weekend/weekendNames'
import { isCancelled } from './cancelled'
import { isRetired } from './retired'
import { sameSessionIn, type SessionLineageMap } from './sessionLineage'
import {
  findSessionByUrlSegment,
  isKnownSessionUrl,
  isNumericSessionId,
  sessionAnswersTo,
  sessionNameToUrl,
} from './sessionUtils'

/** A session with the season it is filed under. `parent_id` is a CampMinder id; 0 or blank is none. */
export interface NamedSession {
  year: number
  cm_id: number
  name: string
  session_type: string
  parent_id?: number | null | undefined
  /** Set when CampMinder no longer returns it. The page's own list holds these; the index does not. */
  retired_at?: string | null | undefined
  /** Set when camp never ran it. No page lists these; the index does, for the parts of one that did run. */
  cancelled_at?: string | null | undefined
}

/** Every season's sessions, with the lineage that links them. */
export interface SeasonIndex {
  lineages: SessionLineageMap
  sessions: readonly NamedSession[]
}

export type SeasonIndexState = SeasonIndex | 'loading' | 'failed'

export function seasonIndex(
  lineages: SessionLineageMap,
  sessions: readonly NamedSession[]
): SeasonIndex {
  return { lineages, sessions }
}

/** The last session a page really showed, and the address it was at. */
export interface ShownSession {
  segment: string
  session: NamedSession
  /**
   * The session the user went to themselves. A flip can show another one for it (3a's parent), and
   * the next flip starts from the choice, so going back returns to 3a.
   */
  chosen: NamedSession
}

export type SessionResolution =
  | { status: 'found'; session: NamedSession }
  /** The answer needs the lineage map, which is still loading. */
  | { status: 'loading' }
  /** The answer needs the lineage map, which did not load. */
  | { status: 'failed' }
  /** A session of another season with nothing here. */
  | { status: 'none'; from: NamedSession }
  /** No season used this address, or this page does not list the session it names. */
  | { status: 'unknown' }

/** How one board writes and reads its session addresses. */
export interface AddressBook {
  /** The session of one season's list that `segment` names. */
  read: (sessions: readonly NamedSession[], segment: string) => NamedSession | undefined
  /** Whether `session` was at `segment` in its own season. */
  answers: (session: NamedSession, segment: string) => boolean
  /** The address the page should show instead of `segment`, or null when it is right already. */
  rewrite: (
    segment: string,
    session: NamedSession,
    sessions: readonly NamedSession[]
  ) => string | null
}

const WEEKEND_TYPES: ReadonlySet<string> = new Set(['family', 'adult'])
const PART_TYPES: ReadonlySet<string> = new Set(['embedded', 'ag'])

export const SUMMER_ADDRESSES: AddressBook = {
  read: (sessions, segment) => findSessionByUrlSegment(sessions, segment) ?? undefined,
  answers: (session, segment) => {
    if (WEEKEND_TYPES.has(session.session_type)) return false
    return isNumericSessionId(segment) && !isKnownSessionUrl(segment)
      ? session.cm_id === Number(segment)
      : sessionAnswersTo(session.name, segment)
  },
  rewrite: (segment, session) => {
    const address = sessionNameToUrl(session.name)
    return address === segment ? null : address
  },
}

/**
 * Summer pages beside the board (Compare, the post-check popout): the board's addresses, but one that
 * already opens the session stays, as links to these pages have always worked.
 */
export const SUMMER_PAGE_ADDRESSES: AddressBook = {
  ...SUMMER_ADDRESSES,
  rewrite: (segment, session, sessions) =>
    SUMMER_ADDRESSES.read(sessions, segment)?.cm_id === session.cm_id
      ? null
      : SUMMER_ADDRESSES.rewrite(segment, session, sessions),
}

const addressable = (session: NamedSession) => ({
  session_cm_id: session.cm_id,
  name: session.name,
})

const readWeekend: AddressBook['read'] = (sessions, segment) => {
  const cmId = resolveWeekendRef(sessions.map(addressable), segment)?.session_cm_id
  return cmId === undefined ? undefined : sessions.find((s) => s.cm_id === cmId)
}

export const WEEKEND_ADDRESSES: AddressBook = {
  read: readWeekend,
  answers: (session, segment) => {
    if (!WEEKEND_TYPES.has(session.session_type)) return false
    return isNumericSessionId(segment)
      ? session.cm_id === Number(segment)
      : weekendSlug(session.name) === segment.toLowerCase()
  },
  // An id that opens the weekend stays: initials two weekends share have no other address.
  rewrite: (segment, session, sessions) =>
    readWeekend(sessions, segment)?.cm_id === session.cm_id
      ? null
      : weekendRef(addressable(session), sessions.map(addressable)),
}

/** What the season being viewed offers, and the index of every season. */
interface Target {
  year: number
  sessions: readonly NamedSession[]
  index: SeasonIndex
}

/** CampMinder's empty second copy of a session, or one that only holds a place. */
const isCopy = (role: string | undefined) => role === 'placeholder' || role === 'duplicate'

const listed = (target: Target, cmId: number) => target.sessions.find((s) => s.cm_id === cmId)

/** Every id that is `source`'s own lineage in the target season (F1, F2), listed by the page or not. */
function ownIds(source: NamedSession, { index, year }: Target): number[] {
  if (source.session_type !== 'ag') {
    // A lineage's season is not always the year a session is filed under (a retreat held in January),
    // and an id can be another session's in the viewed year: only one filed here can open here.
    const entry = (season: number, cmId: number) =>
      index.lineages.byRef.get(`${String(season)}:${String(cmId)}`)
    const own = entry(source.year, source.cm_id)
    const key = own?.key
    // A copy the page leaves out: the session of its lineage that ran that very season.
    if (own && source.year === year && isCopy(own.role)) {
      return (index.lineages.byKey.get(own.key) ?? [])
        .filter((e) => e.year === year && !isCopy(e.role))
        .map((e) => e.cm_id)
    }
    return sameSessionIn(index.lineages, source.year, source.cm_id, year).filter(
      (cmId) => entry(year, cmId)?.key === key
    )
  }
  return index.sessions
    .filter(
      (s) =>
        s.year === year &&
        s.cm_id === source.cm_id &&
        s.session_type === 'ag' &&
        !isCancelled(s.cancelled_at)
    )
    .map((s) => s.cm_id)
}

function ownCounterpart(source: NamedSession, target: Target): NamedSession | undefined {
  for (const cmId of ownIds(source, target)) {
    const session = listed(target, cmId)
    if (session) return session
  }
  return undefined
}

/**
 * THE PARENT RULE (owner, 2026-12-21): a part of a session, or an all-gender cabin, with no session
 * of its own in the target season opens its parent's. Every caller asks for the own lineage first.
 * This is the only place the rule lives.
 */
function parentCounterpart(source: NamedSession, target: Target): NamedSession | undefined {
  if (!PART_TYPES.has(source.session_type) || !source.parent_id) return undefined
  const parent = target.index.sessions.find(
    (s) => s.year === source.year && s.cm_id === source.parent_id
  )
  if (!parent) return undefined
  return ownCounterpart(parent, target) ?? target.sessions.find((s) => s.name === parent.name)
}

/**
 * The flip's rules in order; `direct` is what the unchanged address itself opens here. A session
 * CampMinder no longer returns gives way to the parent, and opens only when nothing else does.
 */
function flipTo(
  source: NamedSession,
  target: Target,
  direct?: NamedSession
): NamedSession | undefined {
  const named = [direct, ...target.sessions.filter((s) => s.name === source.name)]
  return (
    ownCounterpart(source, target) ??
    named.find((s) => s && !isRetired(s.retired_at)) ??
    parentCounterpart(source, target) ??
    named.find((s) => s !== undefined)
  )
}

/**
 * Nothing to open: named, unless the season does hold the session and this page only skips it. The
 * weekend list skips only an empty copy, so a weekend it leaves out did not run.
 */
function nothing(source: NamedSession, target: Target): SessionResolution {
  return !WEEKEND_TYPES.has(source.session_type) && ownIds(source, target).length > 0
    ? { status: 'unknown' }
    : { status: 'none', from: source }
}

/**
 * The sessions, nearest season first, that were at `segment`. A season whose sessions there belong
 * to two lineages is left out: the address named neither. So is a cancelled session: its address
 * answers as one that does not exist.
 */
function sessionsAt(segment: string, book: AddressBook, { index, year }: Target): NamedSession[] {
  const bySeason = new Map<number, NamedSession[]>()
  for (const session of index.sessions) {
    if (isCancelled(session.cancelled_at) || !book.answers(session, segment)) continue
    const season = bySeason.get(session.year)
    if (season) season.push(session)
    else bySeason.set(session.year, [session])
  }
  const lineageOf = (s: NamedSession) => index.lineages.byRef.get(`${s.year}:${s.cm_id}`)
  return [...bySeason.entries()]
    .sort(([a], [b]) => Math.abs(a - year) - Math.abs(b - year) || b - a)
    .flatMap(([, sessions]) => {
      const real = sessions.filter((s) => !isCopy(lineageOf(s)?.role))
      const kept = real.length > 0 ? real : sessions
      const lineages = new Set(kept.map((s) => lineageOf(s)?.key ?? `id ${String(s.cm_id)}`))
      return lineages.size === 1 ? kept : []
    })
}

export function resolveSession({
  segment,
  year,
  sessions,
  index,
  book,
  shown,
}: {
  segment: string
  /** The season being viewed. */
  year: number
  /** That season's sessions, as the page lists them. */
  sessions: readonly NamedSession[]
  index: SeasonIndexState
  book: AddressBook
  /** The session the page last showed; it decides only while the address is still the same. */
  shown: ShownSession | null
}): SessionResolution {
  const direct = book.read(sessions, segment)
  const flipped = shown?.segment === segment ? shown : null

  for (const known of flipped ? [flipped.session, flipped.chosen] : []) {
    const same = known.year === year && sessions.find((s) => s.cm_id === known.cm_id)
    if (same) return { status: 'found', session: same }
  }
  const isFlip = flipped !== null && flipped.session.year !== year
  if (direct && !isFlip) return { status: 'found', session: direct }

  if (index === 'loading') return { status: 'loading' }
  if (index === 'failed') {
    return direct ? { status: 'found', session: direct } : { status: 'failed' }
  }

  const target: Target = { year, sessions, index }
  if (isFlip) {
    const { session: last, chosen } = flipped
    const moved = chosen.year !== last.year || chosen.cm_id !== last.cm_id
    const session = (moved ? flipTo(chosen, target) : undefined) ?? flipTo(last, target, direct)
    return session ? { status: 'found', session } : nothing(chosen, target)
  }

  const sources = sessionsAt(segment, book, target)
  for (const counterpart of [ownCounterpart, parentCounterpart]) {
    for (const source of sources) {
      const session = counterpart(source, target)
      if (session) return { status: 'found', session }
    }
  }
  const [nearest] = sources
  return nearest ? nothing(nearest, target) : { status: 'unknown' }
}

/** A session held outside the address (a filter), carried to another season by the flip's rules. */
export function counterpartInSeason(
  source: NamedSession,
  year: number,
  sessions: readonly NamedSession[],
  index: SeasonIndexState
): NamedSession | undefined {
  if (index === 'loading' || index === 'failed') {
    return sessions.find((s) => s.name === source.name)
  }
  return flipTo(source, { year, sessions, index })
}
