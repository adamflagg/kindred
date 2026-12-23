/**
 * Analytics › Today (#3207 PR 8): the page's pure model, kept apart from the cards so every rule the owner
 * ruled is pinned by a unit test (todayModel.test.ts).
 */
import type { DefinitionNote } from '../../../kit/DefinitionNotes'
import type {
  ApiTodayLengthComparison,
  ApiTodayLengths,
  ApiTodayPriorPart,
  ApiTodaySessionRow,
} from '../../../types/api-types'
import { sessionName } from '../../../utils/sessionName'
import { hasLength } from '../../../utils/sessionTypePredicates'
import { lengthPhrase, noProgramIn } from '../../../utils/noProgramIn'
import { lengthSum } from '../../../utils/lengthComparisonData'
import { formatCount, formatSignedCount } from '../../../utils/numberFormat'

/**
 * PM-8 A: Today compares with last year at the same registration day all year and never with its
 * final. 'none' is the one exception: a season with no anchor has no same day, so no comparison.
 */
export type PriorBasis = 'same_point' | 'none'
export type FillBasis = 'plan' | 'goal'

/**
 * What Session fill measures against (owner, 2026-12-23): what the address asks for, else the budget goal, else,
 * in a season with no goal entered at all, the bunk plan. The season's goals decide, never the pick's.
 */
export function fillBasisOf(
  asked: FillBasis | null,
  season: { season_has_goals: boolean }
): FillBasis {
  return asked ?? (season.season_has_goals ? 'goal' : 'plan')
}

/**
 * Every change on the page says what it compares with: always the same day, all year. With no
 * same day ('none') it says "no comparison" and the "vs" headers are hidden (owner call 2026-10-26):
 * never another year's date in its place.
 */
export function basisWords(basis: PriorBasis, priorYear: number): string {
  return basis === 'same_point' ? `vs same day ${String(priorYear)}` : 'no comparison'
}

/** The page's basis from a compare answer: the same point, or none when there is no day to read. */
export function priorBasisOf(prior: { prior_basis?: string | null } | undefined): PriorBasis {
  return prior?.prior_basis === 'unavailable' || prior?.prior_basis === null ? 'none' : 'same_point'
}

/**
 * With a length picked: "No 2.5-week program in 2026" when a season ran no session that long, so there is no gain
 * or loss to show. Null when there is a comparison, or no length is picked. The length is the answer's own: the page
 * holds the last pick's answer while the next loads.
 */
export function noProgramWords(length: ApiTodayLengthComparison | null | undefined): string | null {
  return length?.missing_year
    ? noProgramIn(length.duration, length.missing_year, length.teens_only === true)
    : null
}

/** "Registration day 91" (the priority date is day 1), or the days before it, or nothing without an anchor. */
export function registrationDayWords(
  dayOffset: number | null | undefined,
  priorityLabel: string | null
): string | null {
  if (dayOffset == null) return null
  if (dayOffset < 0) {
    return priorityLabel ? `Before priority registration, which opens ${priorityLabel}` : null
  }
  if (dayOffset === 0) return 'Priority registration, day 1'
  return `Registration day ${String(dayOffset + 1)}`
}

/** One Session fill row: a session, or one cabin group of the one session the scope picks. */
export interface FillRow {
  readonly key: string
  readonly name: string
  readonly sessionCmId: number
  readonly sessionType: string
  readonly enrolled: number
  readonly waitlisted: number
  readonly beds: number | null
  readonly goal: number | null
  /** "goal not set yet", naming the session or all-gender cabin it waits on when the others have theirs. */
  readonly goalGap: string
  /** A cabin group: its session's goal is set per session, not per group. */
  readonly goalPerSession: boolean
  /** Last year's figure from the session's own match (ruling #15); null when nothing matched. */
  readonly prior: number | null
  /**
   * PR 8b: the breakdown when more than one last-year session makes up `prior`: the matched session (or its
   * parts) first, then each embedded session that folded in (`folded`). Campers in more than one of them count
   * once in `prior`, so a last, negative line takes the repeats off.
   */
  readonly priorParts: readonly ApiTodayPriorPart[] | null
  readonly parts: ApiTodaySessionRow['parts']
  /**
   * This year's side of the comparison: `enrolled`, or, on the row that carries a split's comparison (several
   * sessions this year continue one of last year's), the campers in all its parts, each once.
   */
  readonly compared: number
  /** A part of a split: the other parts' names on the row with the comparison, that row's name on the rest. */
  readonly splitWith: readonly string[] | null
  /** How long the row it is counted with runs, as a length pick can leave that row out of view. */
  readonly splitLength: string | null
}

const PART_NAMES: Record<string, string> = { Girls: 'Girls', Boys: 'Boys', AG: 'AG cabins' }

/** Why a session has no goal to show. */
export function goalGap(row: Pick<ApiTodaySessionRow, 'goal_missing'>): string {
  const names = row.goal_missing?.map((name) => sessionName(name, undefined, 'short'))
  return `goal not set yet${names?.length ? ` for ${names.join(', ')}` : ''}`
}

/** The table's rows: each session, or, for a one-session scope, that session's cabin groups (the mock). */
export function scopeRows(rows: readonly ApiTodaySessionRow[], oneSession: boolean): FillRow[] {
  const only = rows[0]
  // A split's parts compare together, so a part has no comparison by cabin group and stays one row
  if (oneSession && rows.length === 1 && only && only.parts.length > 1 && !only.split_with) {
    return only.parts.map((p) => ({
      key: `${String(only.session_cm_id)}-${p.label}`,
      name: PART_NAMES[p.label] ?? p.label,
      sessionCmId: only.session_cm_id,
      sessionType: only.session_type,
      enrolled: p.enrolled,
      waitlisted: p.waitlisted,
      beds: p.beds,
      goal: null,
      goalGap: 'goal is set per session',
      goalPerSession: true,
      prior: p.prior,
      priorParts: p.prior_parts ?? null,
      parts: [{ ...p, label: '' }],
      compared: p.enrolled,
      splitWith: null,
      splitLength: null,
    }))
  }
  return rows.map((r) => ({
    key: `${String(r.session_cm_id)}-${r.session_name}`,
    name: r.session_name,
    sessionCmId: r.session_cm_id,
    sessionType: r.session_type,
    enrolled: r.enrolled,
    waitlisted: r.waitlisted,
    beds: r.beds,
    goal: r.goal,
    goalGap: goalGap(r),
    goalPerSession: false,
    prior: r.prior,
    priorParts: r.prior_parts ?? null,
    parts: r.parts,
    compared: r.compared_enrolled ?? r.enrolled,
    splitWith: r.split_with ?? null,
    splitLength: r.split_length ?? null,
  }))
}

const GROUP_OF: Record<string, 'At Camp' | 'Quests' | 'Teens'> = {
  main: 'At Camp',
  embedded: 'At Camp',
  ag: 'At Camp',
  quest: 'Quests',
  scit: 'Teens',
  tli: 'Teens',
}

/** The table's groups in session order; a group is named only when the scope spans more than one. */
export function fillGroups<T extends { session_type?: string; sessionType?: string }>(
  rows: readonly T[]
): Array<{ label: string | null; rows: T[] }> {
  const groups: Array<{ label: string; rows: T[] }> = []
  for (const r of rows) {
    const label = GROUP_OF[r.session_type ?? r.sessionType ?? ''] ?? 'At Camp'
    const last = groups.at(-1)
    if (last?.label === label) last.rows.push(r)
    else groups.push({ label, rows: [r] })
  }
  return groups.length > 1 ? groups : [{ label: null, rows: [...rows] }]
}

export interface FillTotal {
  readonly enrolled: number
  readonly waitlisted: number
  readonly beds: number | null
  /** Enrolled in the rows that have beds: the total's fill reads only those. */
  readonly bedsEnrolled: number
  readonly goal: number | null
  readonly goalEnrolled: number
  /** Last year in the matched rows only (ruling #15); null when no row matched. */
  readonly prior: number | null
  /** This year in the same matched rows (a split's parts together), so the change compares like with like. */
  readonly matchedEnrolled: number
  /**
   * `matchedEnrolled` where the row must say it, or null: a split shows and Enrolled is not the figure compared,
   * as campers in two of its parts count once (or another session is new).
   */
  readonly comparedNote: number | null
  /**
   * PR 8b: when anything folded in, the breakdown: the matched sessions ("N matched sessions", or last year's
   * session by name, each part named, when the rows are one session's cabin groups), then each folded session,
   * added up by name.
   */
  readonly priorParts: readonly ApiTodayPriorPart[] | null
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

/** The total row. Its comparison adds only sessions with a match last year (ruling #15). */
export function fillTotal(rows: readonly FillRow[]): FillTotal {
  const withBeds = rows.filter((r) => r.beds != null)
  const withGoal = rows.filter((r) => r.goal != null)
  const matched = rows.filter((r) => r.prior != null)
  const enrolled = sum(rows.map((r) => r.enrolled))
  const prior = matched.length ? sum(matched.map((r) => r.prior ?? 0)) : null
  const matchedEnrolled = sum(matched.map((r) => r.compared))
  // In any row: with a length picked, the row that carries a split's comparison can be out of view
  const split = rows.some((r) => r.splitWith != null)
  return {
    enrolled,
    waitlisted: sum(rows.map((r) => r.waitlisted)),
    beds: withBeds.length ? sum(withBeds.map((r) => r.beds ?? 0)) : null,
    bedsEnrolled: sum(withBeds.map((r) => r.enrolled)),
    goal: withGoal.length ? sum(withGoal.map((r) => r.goal ?? 0)) : null,
    goalEnrolled: sum(withGoal.map((r) => r.enrolled)),
    prior,
    matchedEnrolled,
    comparedNote: split && matchedEnrolled !== enrolled ? matchedEnrolled : null,
    priorParts: totalBreakdown(matched, prior),
  }
}

/**
 * The total's breakdown (PR 8b): the matched sessions' own figures, then each folded session by name. A row's
 * matched parts (last year's session in parts) count with the matched sessions; only `folded` parts fold.
 */
function totalBreakdown(
  matched: readonly FillRow[],
  prior: number | null
): ApiTodayPriorPart[] | null {
  const folded = addByName(matched, true)
  if (prior == null || folded.size === 0) return null
  const added = sum([...folded.values()])
  const foldedParts = [...folded].map(([name, n]) => ({ name, prior: n, folded: true }))
  if (!matched.every((r) => r.goalPerSession)) {
    const host = `${String(matched.length)} matched ${matched.length === 1 ? 'session' : 'sessions'}`
    return [{ name: host, prior: prior - added, folded: false }, ...foldedParts]
  }
  // One session's cabin groups: last year's session by name. In parts, every group lists each part, so the
  // parts add up exactly; one session alone takes the rest of the total, as a group may list nothing.
  const own = addByName(matched, false)
  if (own.size > 1)
    return [...[...own].map(([name, n]) => ({ name, prior: n, folded: false })), ...foldedParts]
  const host = [...own.keys()][0] ?? ''
  return [{ name: host, prior: prior - added, folded: false }, ...foldedParts]
}

/** The rows' breakdown parts that folded in (or, with false, the matched ones), added up by name. */
function addByName(rows: readonly FillRow[], folded: boolean): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows)
    for (const p of r.priorParts ?? [])
      if (p.folded === folded) out.set(p.name, (out.get(p.name) ?? 0) + p.prior)
  return out
}

/** How full: "83%", or a dash with nothing to measure against. */
export const fillPct = (enrolled: number, of: number | null) =>
  of ? `${String(Math.round((enrolled / of) * 100))}%` : '—'

/** One program length under Session fill: this year's sessions of it, and what last year's add up to. */
export interface LengthFillRow {
  /** The filter's name for the length: "2.5-week". */
  readonly length: string
  readonly name: string
  /** False when this year runs no session of it, so there is nothing enrolled to show. */
  readonly ran: boolean
  /** The sessions counted, in session order: "Session 2 · Session 3". */
  readonly sessions: string
  readonly enrolled: number
  /** Null while any of its sessions waits on one: never a partial figure. */
  readonly beds: number | null
  readonly goal: number | null
  readonly bedsGap: string
  readonly goalGap: string
  readonly prior: number | null
  readonly priorParts: readonly ApiTodayPriorPart[] | null
  readonly priorSessions: string
}

export interface LengthFill {
  readonly rows: readonly LengthFillRow[]
  /** Session fill's own total, over its camp sessions. */
  readonly total: FillTotal
  /** The sentences that make the total's change add up; none when the rows already do. */
  readonly note: readonly string[]
  /** Session fill also lists a quest or a teen program, which no length counts. */
  readonly campOnly: boolean
  /** The length picked: `rows` is its row alone, so the table has no total and nothing to add up. */
  readonly picked: string | null
}

const short = (name: string) => sessionName(name, undefined, 'short')

/** Session names as staff say them; two that would read the same keep their full names. */
function sessionNames(names: readonly string[]): string[] {
  const shorts = names.map(short)
  return names.map((name, i) => {
    const said = shorts[i] ?? name
    return shorts.indexOf(said) !== shorts.lastIndexOf(said) ? name : said
  })
}

const joined = (names: readonly string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}` : names.join('')

/** The sum of a length's figures, or null while any session has none. */
function whole(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((v) => v !== null)
  return known.length && known.length === values.length ? sum(known) : null
}

/**
 * Session fill's camp sessions by program length (owner, 2026-12-22). A session counts under its own length in its own
 * season, so a length compares with every session of it last year. The total is Session fill's.
 */
export function lengthFill(data: {
  rows: readonly ApiTodaySessionRow[]
  lengths?: ApiTodayLengths | null | undefined
  duration?: string | null | undefined
  year: number
  prior_year: number
}): LengthFill | null {
  const lengths = data.lengths
  if (!lengths) return null
  const camp = data.rows.filter((r) => hasLength(r.session_type))
  const rows = lengths.rows.map((l): LengthFillRow => {
    const here = camp.filter((r) => l.session_cm_ids.includes(r.session_cm_id))
    const names = sessionNames(here.map((r) => r.session_name))
    const waiting = (has: (r: ApiTodaySessionRow) => boolean) => here.filter((r) => !has(r))
    const noBeds = waiting((r) => r.beds != null)
    const noGoal = waiting((r) => r.goal != null)
    const goalWaits = noGoal.flatMap((r) => r.goal_missing?.map(short) ?? [short(r.session_name)])
    const goalNamed =
      noGoal.length < here.length || noGoal.some((r) => (r.goal_missing?.length ?? 0) > 0)
    return {
      length: l.length,
      name: l.length === 'unknown' ? 'No dates set' : lengthPhrase(l.length),
      ran: here.length > 0,
      sessions: names.join(' · '),
      enrolled: sum(here.map((r) => r.enrolled)),
      beds: whole(here.map((r) => r.beds)),
      goal: whole(here.map((r) => r.goal)),
      bedsGap:
        noBeds.length < here.length
          ? `no beds set for ${noBeds.map((r) => short(r.session_name)).join(', ')}`
          : 'no beds or places set',
      goalGap: `goal not set yet${goalNamed ? ` for ${goalWaits.join(', ')}` : ''}`,
      prior: l.prior,
      priorParts: l.prior_sessions.length > 1 ? l.prior_sessions : null,
      priorSessions: sessionNames(l.prior_sessions.map((p) => p.name)).join(' · '),
    }
  })
  const fill = scopeRows(camp, false)
  const total = fillTotal(fill)
  const campOnly = camp.length < data.rows.length
  const picked = data.duration ?? null
  const note = picked ? [] : lengthNote(rows, fill, total, lengths, data, campOnly)
  return { rows, total, note, campOnly, picked }
}

/**
 * Every length counts all its sessions, and Session fill's total only the ones both years ran, a camper in two linked
 * ones once. So the lengths' change is said first, then what the total leaves out of it.
 */
function lengthNote(
  rows: readonly LengthFillRow[],
  fill: readonly FillRow[],
  total: FillTotal,
  lengths: ApiTodayLengths,
  { year, prior_year }: { year: number; prior_year: number },
  /** Session fill's own total holds quests or teens too, so the words say which part of it this is. */
  campOnly: boolean
): string[] {
  if (total.prior === null) return []
  const made = total.enrolled - sum(rows.map((r) => r.prior ?? 0))
  const shown = total.matchedEnrolled - total.prior
  const gains = rows.filter((r) => r.prior === null && r.enrolled > 0)
  const losses = rows.filter((r) => !r.ran && (r.prior ?? 0) > 0)
  if (!gains.length && !losses.length && made === shown) return []
  const changes = rows.flatMap((r) => (r.ran && r.prior !== null ? [r.enrolled - r.prior] : []))
  const first = lengthSum({
    changes,
    gains: gains.map((r) => [r.length, r.enrolled]),
    losses: losses.map((r) => [r.length, r.prior ?? 0]),
    year,
    total: made,
  })
  if (made === shown) return [`${first}.`]
  const added = fill.filter((r) => r.prior === null && r.splitWith === null && r.enrolled > 0)
  const gone = lengths.not_offered
  const left = [
    ...(added.length
      ? [
          `${joined(added.map((r) => `${short(r.name)} (${formatCount(r.enrolled)})`))}, new this year`,
        ]
      : []),
    ...(gone.length
      ? [
          `${String(prior_year)}'s ${joined(gone.map((p) => `${short(p.name)} (${formatCount(p.prior)})`))}, not offered this year`,
        ]
      : []),
  ]
  const once = shown !== made - sum(added.map((r) => r.enrolled)) + sum(gone.map((p) => p.prior))
  const why = [
    ...(left.length ? [`leaves out ${left.join(', and ')}`] : []),
    ...(once ? ['counts a camper in two linked sessions once'] : []),
  ]
  return [
    `${first}.`,
    `The total, ${formatSignedCount(shown)}, is Session fill's${campOnly ? ' for its camp sessions' : ''}: it ${why.join(', and ')}.`,
  ]
}

export interface OpenPlace {
  readonly words: string
  readonly full: boolean
}

/**
 * Open places on the bunk plan: a cabin group is "full" at its beds, and "n left" once it passes the
 * Availability page's limited threshold (percent). A group with no beds says nothing.
 */
export function openPlaces(row: FillRow, limitedThreshold: number): OpenPlace[] {
  const out: OpenPlace[] = []
  for (const p of row.parts) {
    if (!p.beds) continue
    const left = p.beds - p.enrolled
    const who = p.label ? `${PART_NAMES[p.label] === 'AG cabins' ? 'AG' : p.label} ` : ''
    if (left <= 0) out.push({ words: `${who}full`, full: true })
    else if ((p.enrolled / p.beds) * 100 >= limitedThreshold)
      out.push({ words: `${who}${String(left)} left`, full: false })
  }
  return out
}

export type TodayNoteKey = 'enrolled' | 'same' | 'dash' | 'sessions' | 'fill' | 'pace' | 'recent'

export interface TodayNote extends DefinitionNote {
  readonly key: TodayNoteKey
}

interface NoteInputs {
  readonly basis: PriorBasis
  readonly dayOffset: number | null | undefined
  readonly priorYear: number
  /** Something on the page reads "—" for a figure last year can't be rebuilt for. */
  readonly dash: boolean
  /** Null while Session fill loads: its note is left out, and keeps its number. */
  readonly fill: FillBasis | null
  /** Session fill failed to load: with no basis, its note goes and takes no number. */
  readonly fillFailed?: boolean
  /** Newly enrolled is showing (it folds away when empty). */
  readonly recent: boolean
  /** Newly enrolled's "+N joined waitlists" line is showing (the note explains it only then). */
  readonly recentWaitlist: boolean
  /** Several sessions this year continue one of last year's (the same-day note explains it only then). */
  readonly split?: boolean
  /** One session this year continues several of last year's (explained only then, too). */
  readonly merge?: boolean
  /** A length is picked: the headline and Pace compare it whole, Session fill each session with its own match. */
  readonly byLength?: boolean
  /** The by-length table shows under Session fill. */
  readonly lengths?: boolean
  /** `noProgramWords`: a season ran nothing that long, so the length has no comparison. */
  readonly noProgram?: string | null
}

/** The page's numbered notes (decision 11), in page order, only the ones that show; never on hover. */
export function todayNotes(i: NoteInputs): TodayNote[] {
  const py = String(i.priorYear)
  const fold = `A ${py} embedded session with no ${String(i.priorYear + 1)} match is added to the ${py} figure of the session whose dates contain it (dotted figures show the breakdown)${i.byLength ? '' : '; with one session picked, the headline counts each camper in them once'}.`
  const split = i.split
    ? ` When several ${String(i.priorYear + 1)} sessions continue one ${py} session, they compare with it together, each camper counted once.`
    : ''
  const merge = i.merge
    ? ` When one ${String(i.priorYear + 1)} session continues several ${py} sessions, a camper in more than one of them counts once. A camper in two sessions that are not linked still counts in each.`
    : ''
  const lengths =
    i.lengths && !i.byLength
      ? ` By program length sets every session of a length in ${String(i.priorYear + 1)} beside every one in ${py}, all-gender cabins with their session.`
      : ''
  const own = `compares with its own match in ${py} (the same session, a renamed one, or the same name${i.byLength ? '' : '; teen programs by program'}), and the total adds only those, so a ${py} session not offered this year is not counted.${split}${merge} ${fold}${lengths}`
  const whole = i.noProgram
    ? ''
    : `With a length picked, the headline, Pace and By program length compare every session of that length in ${String(i.priorYear + 1)} with every one in ${py}, all-gender cabins with their session. `
  const pairs = i.byLength
    ? `${whole}In Session fill, each session ${own} A session can change length from one season to the next, so the two can differ. Quests and teen programs are left out.`
    : `Each session ${own}`
  const comparison =
    i.basis === 'same_point'
      ? `Same day: ${String(i.priorYear)}'s registration on this day, counted from priority day${
          i.dayOffset != null && i.dayOffset >= 0
            ? ` (today is day ${String(i.dayOffset + 1)})`
            : ''
        }. Enrolled then means approved by that day and not cancelled by it. Registration never closes: families come off waitlists until the day before a session starts, so every change on this page compares this way, all year, even after the season. ${pairs}`
      : `No comparison: this season's or ${py}'s registration dates aren't set in Kindred, so there is no same registration day to read ${py} at. Today never compares with another day in its place.`
  const same = i.noProgram
    ? `${i.noProgram}, so the headline, Pace and By program length show no gain or loss. ${comparison}`
    : comparison
  const fill =
    i.fill === 'plan'
      ? 'Fill: Beds are the bunk plan, cabins planned times beds per cabin, as Overview\'s Capacity counts them, with all-gender cabins in their session. They answer "is there a bed?". Quests and teen programs have no cabins and use the places set in Manage. A group is "full" at its beds and shows the places left once Availability calls it limited.'
      : `Fill: Goal is the participant goal set for each session in the budget config, with its all-gender cabins' goals, as on Forecast. It answers "is registration on plan?". Goals are usually set in October; until each of them has one, the session reads "goal not set yet".`
  const all: Array<[TodayNoteKey, string, boolean]> = [
    [
      'enrolled',
      'Enrolled: campers with a summer enrollment in this scope, each counted once however many sessions they hold. Waiting for approval and Incomplete are separate rows and are never added in.',
      true,
    ],
    ['same', same, true],
    [
      'dash',
      `A dash (—): a waitlist, Waiting for approval and Incomplete can't be rebuilt for a day in ${String(i.priorYear)}, so they have no comparison.`,
      i.dash,
    ],
    [
      'sessions',
      'Camper-sessions: Session fill and Pace count enrollments, so a camper in two sessions counts twice. That is why their totals run higher than Enrolled.',
      true,
    ],
    ['fill', fill, i.fill !== null || !i.fillFailed],
    [
      'pace',
      `Pace: camper-sessions enrolled on each day, from the day the office enrolled them until the day they cancelled. Today's point is Session fill's total. ${py} is who was enrolled on the same registration day, in every session ${i.byLength ? 'of that length' : 'that season ran'}. Session fill's ${py} figure adds only matched sessions, so the two can differ.`,
      true,
    ],
    [
      'recent',
      `Newly enrolled: enrollments whose Enrolled on day (the camp-time day the camper became enrolled) falls in the last 7 days, newest first. One line per camper per day: a camper who joined several sessions that day shows the first and "+N more". The six newest lines are listed; View all opens every one.${
        i.recentWaitlist
          ? ' Waitlist joins are counted on the last line, not listed: a join is the day the sync first saw them waitlisted, or their registration day when they were waitlisted before the first sync saw them.'
          : ''
      }`,
      i.recent,
    ],
  ]
  return (
    all
      .filter(([, , shown]) => shown)
      .map(([key, text], idx) => ({ key, n: idx + 1, text }))
      // Numbered first, then left out: the notes after it never renumber when the basis arrives
      .filter((note) => note.key !== 'fill' || i.fill !== null)
  )
}

/** A note's number by key (the cards mark their figures with it). */
export function noteNumber(notes: readonly TodayNote[], key: TodayNoteKey): number | undefined {
  return notes.find((n) => n.key === key)?.n
}
