/**
 * The household page's Past seasons tab (#3526; the owner's layout A, 2026-12-23) as words and rows. Every figure,
 * the shares of the price included, is the server's (D21). Pure: PastSeasonsPanel draws it.
 */
import type {
  ApiAidPastAcross,
  ApiAidPastCamper,
  ApiAidPastFigures,
  ApiAidPastProgram,
  ApiAidPastSeason,
  ApiAidPastSeasons,
  ApiAidPastSession,
} from '../../../types/api-types'
import { formatMoney, formatMoneyGap, moneyCsv, toCents } from '../../../kit/money'
import { programLabel } from '../requests/programLabel'
import { aidCellShortName } from '../sessions/sessionShort'
import type { CsvTable } from './householdModel'

type Names = Readonly<Record<string, string>>
type ProgramKey = ApiAidPastProgram['program']

/** The server's first season (`FIRST_REPORT_SEASON`), for the tab's own words before its read. */
export const FIRST_PAST_SEASON = 2022
/** How many seasons before the page's own show at first (owner, 2026-12-23). */
const RECENT = 3

export const ACROSS = 'Across programs'

export interface PastName {
  readonly who: string
  /** The muted words after it: the session and its length. */
  readonly where: string
  /** The sessions' full names, when `where` shortens one. */
  readonly title?: string | undefined
}

export interface PastLine {
  readonly key: string
  readonly name: PastName
  readonly figures: ApiAidPastFigures
  readonly camper: ApiAidPastCamper
}

/** One season in one band: its own line, a line per camper when there are several, and what to know about it. */
export interface PastEntry {
  readonly year: number
  readonly soFar: boolean
  readonly away: boolean
  /** The line adds up several campers. */
  readonly total: boolean
  /** Its aid is on the Across programs line of the same season. */
  readonly under: boolean
  readonly name: PastName
  readonly figures: ApiAidPastFigures | null
  readonly lines: readonly PastLine[]
  readonly notes: readonly string[]
}

export interface PastSection {
  readonly key: string
  readonly band: string
  readonly entries: readonly PastEntry[]
}

const and = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`

const isMoney = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && toCents(value) !== 0

// ── Who was there ────────────────────────────────────────────────────────────

const shortName = (s: ApiAidPastSession, year: number) =>
  aidCellShortName(s.name, s.session_type, year) || 'a session'
const nights = (n: number) => `${String(n)} ${n === 1 ? 'night' : 'nights'}`

function whereWords(sessions: readonly ApiAidPastSession[], year: number): string {
  const [first] = sessions
  if (first === undefined) return 'no session yet'
  if (sessions.length === 1)
    return [shortName(first, year), first.nights === null ? '' : nights(first.nights)]
      .filter(Boolean)
      .join(' · ')
  return sessions
    .map((s) =>
      s.nights === null ? shortName(s, year) : `${shortName(s, year)} (${nights(s.nights)})`
    )
    .join(', ')
}

function camperName(camper: ApiAidPastCamper, year: number): PastName {
  const people = camper.sessions.find((s) => s.people)?.people
  const family = people ? `Family of ${String(people)}` : 'The family'
  const full = camper.sessions.map((s) => s.name)
  return {
    who: camper.person_cm_id === 0 ? family : camper.first_name || 'A camper',
    where: whereWords(camper.sessions, year),
    ...(camper.sessions.some((s) => shortName(s, year) !== s.name)
      ? { title: full.join(', ') }
      : {}),
  }
}

/** Adults go to these, so nobody there is a camper. */
const GROWN: ReadonlySet<ProgramKey> = new Set(['adult_weekend', 'family_school'])

function count(program: ProgramKey, n: number): string {
  const [one, many] = GROWN.has(program) ? ['person', 'people'] : ['camper', 'campers']
  return `${String(n)} ${n === 1 ? one : many}`
}

function notThere(program: ProgramKey, names: Names): string {
  if (program === 'summer') return 'Not at camp'
  if (program === 'adult_weekend') return 'Not at an adult weekend'
  return `Not ${program === 'family_camp' ? 'at' : 'in'} ${programLabel(names, program)}`
}

// ── What to know about a season ──────────────────────────────────────────────

function lengthNotes(season: ApiAidPastSeason): string[] {
  const said = season.campers.flatMap((c) =>
    c.sessions.flatMap((s) => {
      if (s.nights === null || s.nights_before == null || s.nights_before_year == null) return []
      const now = season.so_far ? `is ${nights(s.nights)} this year` : `was ${nights(s.nights)}`
      const way = s.nights > s.nights_before ? 'up' : 'down'
      return [
        `${shortName(s, season.year)} ${now}, ${way} from ${String(s.nights_before)} in ${String(s.nights_before_year)}.`,
      ]
    })
  )
  return [...new Set(said)]
}

function camperNote(program: ProgramKey, season: ApiAidPastSeason): string[] {
  const before = season.campers_before
  if (before == null) return []
  const now = season.campers.length
  const then = String(before.count)
  const year = String(before.year)
  const compared =
    now === before.count
      ? `as in ${year}`
      : `${now > before.count ? 'up' : 'down'} from ${then} in ${year}`
  const named = (names: readonly string[]) => and(names.map((n) => n || 'someone'))
  const are = (names: readonly string[], what: string) =>
    names.length > 0 && `${named(names)} ${names.length === 1 ? 'is' : 'are'} ${what}`
  const who = [
    are(before.added, 'new'),
    are(before.back, 'back'),
    before.gone.length > 0 && `without ${named(before.gone)}`,
  ].filter((w) => w !== false)
  return [`${count(program, now)}, ${compared}: ${who.join(', ')}.`]
}

/** "The aid", or "$400 of the aid" when only a part of `whole` came with no program. */
function partOf(part: number, whole: number, what: string): string {
  return toCents(part) >= toCents(whole) ? `The ${what}` : `${formatMoney(part)} of the ${what}`
}

function moneyNotes(season: ApiAidPastSeason, totals: ApiAidPastFigures): string[] {
  const notes: string[] = []
  const held = (totals.camp ?? 0) + (totals.outside ?? 0)
  const without = season.aid_without_program ?? 0
  if (isMoney(without))
    notes.push(
      `${partOf(without, held, 'aid')} was posted with no program, so it is counted here, the only program it could be for.`
    )
  if (season.campers.length > 1) {
    const camp = season.camp_not_split ?? 0
    const outside = season.outside_not_split ?? 0
    const what = [isMoney(camp) && 'camp aid', isMoney(outside) && 'grants'].filter(
      (w) => w !== false
    )
    const amounts = [
      isMoney(camp) && `${formatMoney(camp)} of the camp aid`,
      isMoney(outside) && `${formatMoney(outside)} of the grants`,
    ].filter((w) => w !== false)
    if (what.length > 0)
      notes.push(
        totals.rounds === null
          ? `Neither CampMinder nor that year's sheet says which camper the ${and(what)} ${outside > 0 ? 'were' : 'was'} for.`
          : `${and(amounts)} ${amounts.length > 1 ? 'are' : 'is'} on no one camper.`
      )
  }
  return [...beyondNote(totals, season.campers), ...notes, ...overNote(totals, season.campers)]
}

/** The campers a figure of the season's own line is on, when there are several to tell apart and theirs make it up. */
function campersBehind(
  campers: readonly ApiAidPastCamper[],
  total: number | null | undefined,
  of: (camper: ApiAidPastCamper) => number | null | undefined
): ApiAidPastCamper[] {
  const theirs = campers.filter((c) => isMoney(of(c)))
  const cents = theirs.reduce((sum, c) => sum + toCents(of(c) ?? 0), 0)
  return campers.length > 1 && cents === toCents(total ?? 0) ? theirs : []
}

/**
 * Why the total is more than its rounds: CampMinder's own figure always counts. Empty rounds don't mean none is posted:
 * one an outside funder pays, or one on a cancelled request, is not among them.
 */
function beyondNote(
  totals: ApiAidPastFigures,
  campers: readonly ApiAidPastCamper[] = []
): string[] {
  const more = totals.camp_beyond_rounds
  if (!isMoney(more)) return []
  const theirs = campersBehind(campers, more, (c) => c.camp_beyond_rounds)
  const who =
    theirs.length === 0 ? '' : ` for ${and(theirs.map((c) => c.first_name || 'one camper'))}`
  const amount = formatMoneyGap(more)
  return [
    totals.rounds?.some((round) => round !== null) === true
      ? `CampMinder holds ${amount} more camp aid${who} than the rounds add up to.`
      : `CampMinder holds ${amount} of camp aid${who} that is on no round here.`,
  ]
}

/** Aid past the price. One camper's never lowers a sibling's share, so with several it is said of the one it is on. */
function overNote(totals: ApiAidPastFigures, campers: readonly ApiAidPastCamper[] = []): string[] {
  if (!isMoney(totals.over_price)) return []
  const theirs = campersBehind(campers, totals.over_price, (c) => c.over_price)
  if (theirs.length === 0)
    return [`Camp aid and grants came to ${formatMoneyGap(totals.over_price)} more than the price.`]
  const others = theirs.length < campers.length ? ", which lowers nobody else's share" : ''
  return theirs.map(
    (c) =>
      `${c.first_name || 'One camper'}'s camp aid and grants came to ${formatMoneyGap(c.over_price ?? 0)} more than the price${others}.`
  )
}

function priceNote(season: ApiAidPastSeason): string[] {
  const missing = season.campers.flatMap((c) =>
    c.sessions.filter((s) => s.price_missing != null).map(shortName)
  )
  return missing.length === 0
    ? []
    : [`No price: no CampMinder fee could be matched to ${and([...new Set(missing)])}.`]
}

function seasonNotes(program: ProgramKey, season: ApiAidPastSeason): string[] {
  const totals = season.totals
  if (totals === null) return []
  const noAsk =
    season.campers.length > 0 &&
    totals.asked === null &&
    totals.camp !== null &&
    !isMoney(totals.camp) &&
    !isMoney(totals.outside)
  return [
    ...lengthNotes(season),
    ...camperNote(program, season),
    ...(noAsk ? ['Enrolled, with no ask on an aid form.'] : []),
    ...(isMoney(season.asked_not_here)
      ? [
          `An aid form ${totals.asked === null ? '' : 'also '}asked for ${formatMoney(season.asked_not_here)} for someone ${season.so_far ? 'not enrolled now' : 'who did not come'}.`,
        ]
      : []),
    ...priceNote(season),
    ...(season.aid_under_across === true ? [] : moneyNotes(season, totals)),
  ]
}

function acrossNotes(across: ApiAidPastAcross): string[] {
  const held = (across.totals.camp ?? 0) + (across.totals.outside ?? 0)
  const lead = `${partOf(across.aid_without_program, held, `${String(across.year)} aid`)} was posted with no program`
  const why =
    across.programs.length === 0
      ? ', and the family was in none that season.'
      : across.programs.length === 2
        ? ' and could be for either, so it is shown once for both.'
        : ' and could be for any of them, so it is shown once for all.'
  return [`${lead}${why}`, ...beyondNote(across.totals), ...overNote(across.totals)]
}

// ── The rows ─────────────────────────────────────────────────────────────────

function seasonEntry(program: ProgramKey, season: ApiAidPastSeason, names: Names): PastEntry {
  const base = {
    year: season.year,
    soFar: season.so_far,
    total: false,
    under: false,
    lines: [],
    notes: [],
  }
  const absent = notThere(program, names)
  if (season.kind === 'away' || season.totals === null) {
    const asked = isMoney(season.asked_not_here)
      ? `${absent}. An aid form asked for ${formatMoney(season.asked_not_here)}.`
      : absent
    return { ...base, away: true, name: { who: asked, where: '' }, figures: null }
  }
  const lines = season.campers.map((c) => ({
    key: String(c.person_cm_id),
    name: camperName(c, season.year),
    figures: c,
    camper: c,
  }))
  const [first] = lines
  const several = lines.length > 1
  return {
    ...base,
    away: false,
    total: several,
    under: season.aid_under_across === true,
    name: several
      ? { who: count(program, lines.length), where: '' }
      : (first?.name ?? { who: `${absent}, but aid is posted`, where: '' }),
    figures: season.totals,
    lines: several ? lines : [],
    notes: seasonNotes(program, season),
  }
}

function acrossEntry(across: ApiAidPastAcross, names: Names): PastEntry {
  const programs = across.programs.map((p) => programLabel(names, p))
  return {
    year: across.year,
    soFar: across.so_far,
    away: false,
    total: false,
    under: false,
    name: {
      who:
        programs.length === 0
          ? 'No program known'
          : `${and(programs)}${programs.length > 1 ? ' together' : ''}`,
      where: '',
    },
    figures: across.totals,
    lines: [],
    notes: acrossNotes(across),
  }
}

/** A band per program, then the seasons whose aid no one program can take. `all`: the earlier seasons too. */
export function pastSections(read: ApiAidPastSeasons, names: Names, all: boolean): PastSection[] {
  const shows = (s: { year: number }) => all || s.year >= read.year - RECENT
  return [
    ...read.programs.map((p) => ({
      key: p.program,
      band: programLabel(names, p.program),
      entries: p.seasons.filter(shows).map((s) => seasonEntry(p.program, s, names)),
    })),
    {
      key: 'across',
      band: ACROSS,
      entries: read.across.filter(shows).map((a) => acrossEntry(a, names)),
    },
  ].filter((s) => s.entries.length > 0)
}

const yearsOf = (read: ApiAidPastSeasons): number[] =>
  [
    ...new Set([
      ...read.programs.flatMap((p) => p.seasons.map((s) => s.year)),
      ...read.across.map((a) => a.year),
    ]),
  ].sort((a, b) => b - a)

/** The seasons behind the "earlier" link, newest first. */
export const earlierYears = (read: ApiAidPastSeasons): number[] =>
  yearsOf(read).filter((y) => y < read.year - RECENT)

/** Why there is no table; null when there is one. */
export function nothingToCompare(read: ApiAidPastSeasons): string | null {
  if (yearsOf(read).some((y) => y < read.year)) return null
  const first = String(read.first_season)
  const last = String(read.year - 1)
  const span = first === last ? `in ${first}` : `from ${first} to ${last}`
  // The server lists a program only for an ask, a request or aid: with none, the family may still have been at camp.
  const none =
    read.programs.length === 0 && read.across.length === 0
      ? 'no aid figures for this family'
      : 'this family has no season with the camp'
  return `Nothing to compare yet: ${none} ${span}.`
}

export function undecidedWords(read: ApiAidPastSeasons): string | null {
  if (read.undecided.length === 0) return null
  const parts = read.undecided.map((u) => `${formatMoney(u.amount)} in ${String(u.year)}`)
  return `In no figure here: ${and(parts)}, posted in CampMinder under a description with no payer set.`
}

// ── Download Past Seasons ────────────────────────────────────────────────────

const HEADERS = [
  'Program',
  'Season',
  'Camper',
  'Session',
  'Nights',
  'Price',
  'Asked',
  'Round 1',
  'Round 2',
  'Round 3',
  'Camp aid',
  'Outside grants',
  "Family's share",
  'Camp %',
  'Grants %',
  'Family %',
  'Note',
]

function figureCells(f: ApiAidPastFigures): string[] {
  const share = (n: number | undefined) => (n === undefined ? '' : String(n))
  return [
    moneyCsv(f.price),
    moneyCsv(f.asked),
    ...[0, 1, 2].map((i) => moneyCsv(f.rounds?.[i])),
    moneyCsv(f.camp),
    moneyCsv(f.outside),
    moneyCsv(f.family_share),
    share(f.shares?.camp),
    share(f.shares?.outside),
    share(f.shares?.family),
  ]
}

function stayCells(camper: ApiAidPastCamper | undefined): string[] {
  const sessions = camper?.sessions ?? []
  return [
    sessions.map((s) => s.name).join('; '),
    sessions.map((s) => (s.nights === null ? '' : String(s.nights))).join('; '),
  ]
}

/** Every season, the earlier ones too, line for line as the tab shows them, with its notes on the season's line. */
export function pastSeasonsCsv(read: ApiAidPastSeasons, names: Names): CsvTable {
  const campersOf = (key: string, year: number) =>
    read.programs.find((p) => p.program === key)?.seasons.find((s) => s.year === year)?.campers ??
    []
  const rows = pastSections(read, names, true).flatMap(({ key, band, entries }) =>
    entries.flatMap((e) => {
      const lead = [band, String(e.year)]
      if (e.figures === null) return [[...lead, e.name.who, ...Array<string>(14).fill('')]]
      const alone = e.total ? undefined : campersOf(key, e.year)[0]
      const notes = [
        ...(e.soFar ? ['So far.'] : []),
        ...(e.under ? [`Aid shown under ${ACROSS}.`] : []),
        ...e.notes,
      ]
      return [
        [...lead, e.name.who, ...stayCells(alone), ...figureCells(e.figures), notes.join(' ')],
        ...e.lines.map((l) => [
          ...lead,
          l.name.who,
          ...stayCells(l.camper),
          ...figureCells(l.figures),
          '',
        ]),
      ]
    })
  )
  return { headers: HEADERS, rows }
}
