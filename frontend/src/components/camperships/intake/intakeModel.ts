/**
 * Requests › Form intake's model (spec 71 §2.4; the form-intake mock): the cells' words, the filters, the origin marks,
 * and Add a Request…'s pre-fill, problems, body and effects. Pure; the server decided every figure and flag.
 */
import type { PillTone } from '../../../kit/kitStyles'
import { aidHref, type AidView } from '../view/asOf'
import { campDay, formatShortDate } from '../../../kit/dates'
import { formatExactMoney, formatMoney } from '../../../kit/money'
import { aidCellShortNamer, aidSessionNamer, aidTinyNamer } from '../sessions/sessionShort'
import type { TypedSessionName } from '../../../utils/sessionName'
import type { FormSource, MarkOrigin } from '../marks/words'
import { addedReasonWords } from '../household/addedReason'
import { whoWords } from '../household/historyWords'
import { programLabel } from '../requests/programLabel'
import type {
  AdditionCreateIn,
  AidOnNoRequestLineOut,
  BecameOut,
  BecameStatus,
  FormAnswerOut,
  FormIntakeRowOut,
  GapSessionOut,
  IntakeSessionOut,
  RegistrationAskOut,
} from './intakeTypes'

// ── sessions ────────────────────────────────────────────────────────────────────────────────

/** A session of the read with its Camperships names, two that would print the same each a step longer (#2790). */
export type IndexedSession = IntakeSessionOut & {
  readonly tiny: string
  readonly short: string
  readonly cell: string
}
export type SessionIndex = ReadonlyMap<number, IndexedSession>

/**
 * A read's sessions by id. `season` is every session of the season (`useAidSessionRecords`), which decides the names
 * that would print the same, as on every other page (ruling 98); left out while it loads, the read's own sessions do.
 */
export function sessionIndex(
  sessions: readonly IntakeSessionOut[],
  year: number,
  season: Iterable<TypedSessionName> = []
): SessionIndex {
  const all = [...season, ...sessions]
  const tiny = aidTinyNamer(all, year)
  const short = aidSessionNamer(all, year)
  const cell = aidCellShortNamer(all, year)
  return new Map(
    sessions.map((s) => [s.session_cm_id, { ...s, tiny: tiny(s), short: short(s), cell: cell(s) }])
  )
}

/** A session the read does not name (it always does): plain words, never an id. */
const UNKNOWN = 'a session'
export const fullName = (id: number, names: SessionIndex): string => names.get(id)?.name ?? UNKNOWN
export const tinyName = (id: number, names: SessionIndex): string => names.get(id)?.tiny ?? UNKNOWN
/** The one-line cell's name (`aidSessionName`): "FC4", "Session 2". */
export const shortName = (id: number, names: SessionIndex): string =>
  names.get(id)?.short ?? UNKNOWN
/** The short form, a weekend's too (`aidCellShortName`): "Family Camp 4". */
export const cellName = (id: number, names: SessionIndex): string => names.get(id)?.cell ?? UNKNOWN

// ── filters (owner Q3-A: the server computes needs_look) ───────────────────────────────────────

export type IntakeSegment = 'look' | 'reg' | 'all'
export const SEGMENTS: ReadonlyArray<{
  readonly value: IntakeSegment
  readonly label: string
  readonly title: string
}> = [
  {
    value: 'look',
    label: 'Needs a look',
    title:
      'Needs a look: CampMinder aid on no request, an enrollment no request holds, or a session that is unclear.',
  },
  {
    value: 'reg',
    label: 'Registration ask only',
    // IN-BUCKETS (owner 2026-10-28): from 2027 an ask is judged per kind of program, so the list holds people whose
    // household filed for another kind too, not only families that never filed.
    title:
      'People who asked for aid when registering, with no aid form for that kind of program (At Camp, B*Mitzvah, Family Camp or Adult Weekends): a follow-up list',
  },
  {
    value: 'all',
    label: 'All forms',
    title:
      'Every camper on an aid form or a registration ask this season, plus enrolled campers in applicant households',
  },
]

/**
 * The segment `?show=`'s absence means: Needs a look, or All forms on a closed season (CLOSED-SEASONS-DONE, owner
 * ruling CSD-6: nothing needs a look there, and an empty default list reads as broken).
 */
export function defaultSegment(closed = false): IntakeSegment {
  return closed ? 'all' : 'look'
}

/** `?show=`: the default segment (`defaultSegment`) is its absence. */
export function readSegment(raw: string | null, closed = false): IntakeSegment {
  return raw === 'reg' || raw === 'all' || raw === 'look' ? raw : defaultSegment(closed)
}

export function inSegment(row: FormIntakeRowOut, segment: IntakeSegment): boolean {
  if (segment === 'look') return row.needs_look === true
  if (segment === 'reg') return row.registration_only
  return true
}

/** CampMinder's camp aid on this row that no request holds (D170's money: shown, never counted). */
export function amberAid(row: FormIntakeRowOut): number {
  return (
    (row.campminder_aid ?? [])
      .filter((a) => !a.on_request)
      .reduce((sum, a) => sum + Math.round(a.amount * 100), 0) / 100
  )
}

/** The chip from Season's line (`?cmaid=1`): only the rows that line counts. */
export const inChip = (row: FormIntakeRowOut, cmaidOnly: boolean): boolean =>
  !cmaidOnly || amberAid(row) > 0

export function segmentCounts(
  rows: readonly FormIntakeRowOut[],
  cmaidOnly: boolean
): Record<IntakeSegment, number> {
  const chipped = rows.filter((r) => inChip(r, cmaidOnly))
  return {
    look: chipped.filter((r) => inSegment(r, 'look')).length,
    reg: chipped.filter((r) => inSegment(r, 'reg')).length,
    all: chipped.length,
  }
}

// ── cells ─────────────────────────────────────────────────────────────────────────────────────

/** A string the server defaults to "": its words, or the fallback when it is blank. */
export const wordsOr = (words: string | undefined, fallback: string): string =>
  words !== undefined && words !== '' ? words : fallback

export const camperLabel = (row: {
  readonly camper_name?: string | undefined
  readonly household_label?: string | undefined
}): string => wordsOr(row.camper_name, wordsOr(row.household_label, ''))

/** A household's page, keeping the season (D15). */
export const householdHref = (view: AidView, householdCmId: number): string =>
  aidHref(`/aid/households/${String(householdCmId)}`, view)

const regDate = (ask: RegistrationAskOut): string => (ask.on ? ` (${formatShortDate(ask.on)})` : '')

/** "A", "A and B", "A, B and C". */
function andList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}

/**
 * The kinds of program a registration-ask-only row has no aid form for, in words, when its household filed the aid
 * form for another kind (IN-BUCKETS, 2027 on); null when the household filed nothing, or the server names no kind (a
 * 2026 row), where today's words stand.
 */
function noFormFor(
  row: FormIntakeRowOut,
  programs: Readonly<Record<string, string>>
): string | null {
  const kinds = row.registration_only_programs ?? []
  if (!row.filed || kinds.length === 0) return null
  return andList(kinds.map((k) => programLabel(programs, k)))
}

/**
 * The detail panel's evidence: the no-aid-form line, and whether to show the filed form's answers. Both can show from
 * 2027 (IN-BUCKETS): a household that filed for one kind of program and has a registration ask only for another.
 */
export function formEvidence(
  row: FormIntakeRowOut,
  programs: Readonly<Record<string, string>>
): { noForm: string | null; filed: boolean } {
  if (row.registration_only) return { noForm: noAidFormWords(row, programs), filed: row.filed }
  if (!row.filed)
    return {
      noForm: 'No aid form and no registration ask, this season or any earlier one',
      filed: false,
    }
  return { noForm: null, filed: true }
}

/** The detail panel's evidence line for a registration-ask-only row. */
export function noAidFormWords(
  row: FormIntakeRowOut,
  programs: Readonly<Record<string, string>>
): string {
  const kinds = noFormFor(row, programs)
  return kinds === null ? 'No aid form, this season or any earlier one' : `No aid form for ${kinds}`
}

/** An answer's program in words: by the family of the session it names (Teen Programs, Quests, as the Requests grid
 * names them), else by its program (At Camp for an answer that names no session). */
export function answerProgram(
  a: { readonly program_key: string; readonly named_session_cm_id?: number | null | undefined },
  names: SessionIndex,
  programs: Readonly<Record<string, string>>
): string {
  const family = names.get(a.named_session_cm_id ?? 0)?.program_family ?? ''
  return programLabel(programs, family !== '' && family !== 'other' ? family : a.program_key)
}

/** An answer's form: CampMinder's own, unless the read marks it the adult aid form (PR 2's `form_source`). */
export const answerSource = (a: FormAnswerOut): FormSource => a.form_source ?? 'campminder'

/** The cell's title: whole sentences. */
export function askedTitle(
  row: FormIntakeRowOut,
  names: SessionIndex,
  programs: Readonly<Record<string, string>>
): string {
  const reg = row.registration_ask ?? null
  const answers = row.answers ?? []
  if (row.registration_only && reg !== null && answers.length === 0) {
    const kinds = noFormFor(row, programs)
    return `No aid form${kinds === null ? '' : ` for ${kinds}`}. The registration form's "financial assistance" ask: ${formatMoney(reg.amount)}${reg.on ? `, answered ${formatShortDate(reg.on)}` : ''}.`
  }
  if (answers.length === 0 && row.on_family_form === true) {
    // Owner 2026-12-09: Family Camp is the family's, so its form covers this camper; name only a kind it doesn't.
    const missing = row.not_on_form_programs ?? []
    const own =
      missing.length > 0
        ? `. No aid form of their own for ${andList(missing.map((k) => programLabel(programs, k)))}`
        : ''
    return `Family Camp is on the family's aid form, which the household filed once for everyone${own}`
  }
  if (answers.length === 0)
    return row.filed
      ? 'The household filed the aid form, but it names no program for this camper'
      : 'No aid form and no registration ask. CampMinder shows the camper enrolled.'
  const asked = answers
    .map((a) => {
      const named = a.named_session_cm_id ?? 0
      const what = named > 0 ? fullName(named, names) : a.option_text
      const form =
        answerSource(a) === 'google_form' ? ' · the adult aid form (the Google form)' : ''
      return `${answerProgram(a, names, programs)}: ${what} · ${formatMoney(a.ask)}${form}`
    })
    .join('; ')
  return reg === null
    ? asked
    : `${asked}; and a registration ask of ${formatMoney(reg.amount)}${regDate(reg)}`
}

/** The session whose name a Family Camp line shows: the weekend, or the Adult Reg session of an adult registered for the
 * weekend only through it, so the line reads "FC2 Adults" (owner, question 128). The line itself stays on the weekend. */
export const namedSession = (row: FormIntakeRowOut, sid: number): number =>
  row.adult_reg_session_cm_ids?.[sid] ?? sid

export function enrolledWords(
  row: FormIntakeRowOut,
  names: SessionIndex
): { text: string; title: string } {
  const ids = (row.enrolled_session_cm_ids ?? []).map((id) => namedSession(row, id))
  if (ids.length === 0) return { text: 'none', title: 'Enrolled in nothing this season (status 2)' }
  return {
    text: ids.map((id) => tinyName(id, names)).join(' · '),
    title: ids.map((id) => fullName(id, names)).join(' · '),
  }
}

const STATUS: Readonly<Record<BecameStatus, { words: string; tone: PillTone }>> = {
  active: { words: 'Active', tone: 'ok' },
  session_unclear: { words: 'Session unclear', tone: 'amber' },
  duplicate_pending: { words: 'Duplicate pending', tone: 'red' },
  duplicate: { words: 'Duplicate', tone: 'stone' },
  withdrawn: { words: 'Withdrawn', tone: 'stone' },
  cancelled: { words: 'Cancelled', tone: 'stone' },
  // CLOSED-SEASONS-DONE (CSD-1): still waiting when its season closed; finished and quiet, as the grid draws it.
  closed: { words: 'Closed', tone: 'stone' },
}
/** A request's session in the opened row's Requests line: tiny, or its candidates while unclear. */
export function becameSession(b: BecameOut, names: SessionIndex): string {
  const candidates = b.candidate_session_cm_ids ?? []
  if (b.session_cm_id === 0 && candidates.length > 0)
    return candidates.map((id) => tinyName(id, names)).join(' or ')
  // No candidates: the camper is enrolled in nothing the answer could be; the aside says so ("not enrolled").
  return b.session_cm_id === 0 ? '' : tinyName(b.session_cm_id, names)
}

/** Why a row has no request (or none for a session it is enrolled in): short for the cell, whole for its title. */
export function whyWords(
  row: FormIntakeRowOut,
  names: SessionIndex,
  programs: Readonly<Record<string, string>> = {}
): { short: string; long: string } | null {
  const reg = row.registration_ask ?? null
  // Only the gaps that need a look explain the why: per camper (owner 2026-12-09), one no form of the row's own
  // covers is only Add a Request…'s.
  const gap = (row.gap_sessions ?? []).filter((g) => g.needs_look !== false)
  const asked = reg
    ? `They asked ${formatMoney(reg.amount)} for financial assistance when registering${regDate(reg)}`
    : 'They asked for financial assistance when registering'
  switch (row.why_not) {
    case 'registration_only': {
      const amount = formatMoney(reg?.amount ?? 0)
      const kinds = noFormFor(row, programs)
      if (kinds !== null)
        return {
          short: `No aid form for ${kinds}: asked ${amount} when registering`,
          // Per camper (owner 2026-12-09): a sibling's form covers nothing for them, so the household's form is not
          // what's missing.
          long: `No aid form for ${kinds}. They asked ${amount} for financial assistance when registering${reg ? regDate(reg) : ''}, but they have no aid form of their own for ${kinds}, so the dashboard made no request.`,
        }
      return {
        short: `No aid form: asked ${amount} when registering`,
        long: `No aid form. They asked ${amount} for financial assistance when registering${reg ? regDate(reg) : ''} and never filed the aid form, so the dashboard made no request.`,
      }
    }
    // IN-BUCKETS (2027 on), in place of adult_not_registered: an ask in a household that filed for its kind of program.
    case 'registration_ask_not_registered':
      return {
        short: 'No request: registered for nothing the ask could be for',
        long: `No request. ${asked}, but aren't registered for any session the ask could be for. An ask counts only for the kind of program someone is registered for.`,
      }
    case 'registration_ask_not_enrolled':
      return {
        short: 'No request: registered, not enrolled',
        long: `No request. ${asked}, but are not enrolled (status 2) in any session the ask could be for. Only an enrolled camper's aid is processed.`,
      }
    case 'adult_not_registered': {
      const named = (row.answers ?? []).find((a) => (a.named_session_cm_id ?? 0) > 0)
      const what = named ? shortName(named.named_session_cm_id ?? 0, names) : 'it'
      return {
        short: `No request: no adult is registered for ${what}`,
        long: `No request. The form asks for ${named ? fullName(named.named_session_cm_id ?? 0, names) : 'an adult program'}, but no adult in the household is registered for it yet. It will be made once one registers.`,
      }
    }
    case 'no_household':
      return {
        short: 'No request: no household in CampMinder',
        long: 'No request. CampMinder links this camper to no household, so the dashboard has nowhere to put a request. Fix the household in CampMinder; the next form sync makes it.',
      }
    case 'enrolled_no_request': {
      const tiny = gap.map((g) => tinyName(g.session_cm_id, names)).join(', ')
      const full = gap.map((g) => fullName(g.session_cm_id, names)).join(', ')
      if (!row.filed && reg === null)
        return {
          short: 'No request: no form, but aid was posted',
          long: `No request. The household filed no aid form and no registration ask, but CampMinder posted ${formatExactMoney(amberAid(row))} of camp aid. Add a Request… makes the request and a blank application.`,
        }
      return reg !== null
        ? {
            short: `None for ${tiny}: asked ${formatMoney(reg.amount)} at registration`,
            long: `No request for ${full}. The aid form names another program; they asked ${formatMoney(reg.amount)} when registering${regDate(reg)}.`,
          }
        : {
            short: `None for ${tiny}: the form doesn't name it`,
            // Per camper (owner 2026-12-09): from 2027 only a kind of program the camper's OWN form covers has a gap
            // that needs a look, so the form is theirs. A row with no answers of its own reads the household's (2026).
            long: `No request for ${full}. The camper is enrolled, but ${(row.answers ?? []).length > 0 ? 'their' : "the household's"} aid form names no program for it.`,
          }
    }
    // From 2027: the amount typed at registration can't be tied to this session. It is a signal, never a request.
    case 'registration_ask_ambiguous': {
      const tiny = gap.map((g) => tinyName(g.session_cm_id, names)).join(', ')
      const full = gap.map((g) => fullName(g.session_cm_id, names)).join(', ')
      if (row.why_not_detail === 'family_asks_differ')
        return {
          short: `None for ${tiny}: the family's asks differ`,
          long: `No request for ${full}. The family's campers asked different amounts for financial assistance when registering for it, so the dashboard can't tell what the family is asking for. Add a Request… with the right amount.`,
        }
      const asked = reg ? `They asked ${formatMoney(reg.amount)}` : 'They asked'
      // OD-19: the one ask is shared, and ambiguous over every open enrolled registration it could be for, any day.
      return {
        short: `None for ${tiny}: one ask, two or more sessions`,
        long: `No request for ${full}. ${asked} for financial assistance when registering${reg ? regDate(reg) : ''}, but summer, B*Mitzvah and Family Camp registrations share that one ask and it could be for more than one of theirs, so the dashboard can't tell which one it was for. Add a Request… if it was for this one.`,
      }
    }
    case 'registration_ask_unattributed': {
      const tiny = gap.map((g) => tinyName(g.session_cm_id, names)).join(', ')
      const full = gap.map((g) => fullName(g.session_cm_id, names)).join(', ')
      const ask = reg
        ? `Their registration ask of ${formatMoney(reg.amount)}`
        : 'Their registration ask'
      return row.why_not_detail === 'ask_predates_registration'
        ? {
            short: `None for ${tiny}: the ask predates this registration`,
            long: `No request for ${full}. ${ask} was typed before they registered for it, so it belongs to an earlier registration. Add a Request… if they asked for this one too.`,
          }
        : {
            short: `None for ${tiny}: the ask was typed at no registration of it`,
            long: `No request for ${full}. ${ask} was not typed within a day of registering for it, so the dashboard can't tell it was for this session. Add a Request… if it was.`,
          }
    }
    case 'not_enrolled':
      return {
        short: 'No request: not enrolled in what the form asked',
        long: 'No request. The form asks for a session the camper is not enrolled in (status 2).',
      }
    case 'answer_edited':
      return {
        short: 'The form answer changed',
        long: "The family changed the form's answer; the request it made is withdrawn, its decisions kept.",
      }
    default:
      return null
  }
}

export function footerWords(rows: readonly FormIntakeRowOut[]): string {
  const families = new Set(
    rows.map((r) => (r.household_cm_id > 0 ? `h${String(r.household_cm_id)}` : r.key))
  ).size
  return `${String(rows.length)} ${rows.length === 1 ? 'row' : 'rows'} · ${String(families)} ${families === 1 ? 'family' : 'families'}`
}

// ── origin marks (design-language rule 9; owner Q2-A) ─────────────────────────────────────────

/** What an origin mark reads: Form intake's Became and the household page's `addition` share these fields. */
export interface OriginFacts {
  readonly origin: BecameOut['origin']
  readonly added_by?: string | undefined
  readonly added_at?: string | undefined
  readonly added_reason?: string | undefined
}

/** A request's origin mark, or none for one the aid form made. */
export const originOf = (b: OriginFacts): MarkOrigin | null =>
  b.origin === 'added' || b.origin === 'match' ? b.origin : null

/** Who and when, in the page's words: the household page names staff from their email and reads the day at camp. */
export interface OriginWords {
  readonly who: (actor: string) => string
  readonly day: (iso: string) => string
}
const PLAIN_WORDS: OriginWords = { who: (actor) => actor, day: formatShortDate }

/** "Mar 3": a stored time's day at camp (a UTC stamp read at camp); a bare day (YYYY-MM-DD) as it is written. */
export function campDayOf(iso: string): string {
  return formatShortDate(campDay(iso.trim()))
}

const NO_NAMES: ReadonlyMap<string, string> = new Map()
/** Form intake's words for who and when: staff named from their email (no history to name them by), the day at camp. */
export const INTAKE_WORDS: OriginWords = {
  who: (actor) => whoWords(actor, NO_NAMES),
  day: campDayOf,
}

/** "Added by Pat Garcia, Mar 3: “…”", the household card's line. */
export function addedByWords(b: OriginFacts, words: OriginWords = PLAIN_WORDS): string {
  const by = wordsOr(b.added_by, '')
  return `Added by ${by === '' ? 'staff' : words.who(by)}${b.added_at ? `, ${words.day(b.added_at)}` : ''}: “${addedReasonWords(b.added_reason ?? '')}”`
}

/**
 * Why a request is here though the aid form did not make it, in one plain line (owner 2026-12-24): the opened row's and
 * the household card's line, and the mark's title. '' for a request the form made.
 */
export function originReason(b: OriginFacts, words: OriginWords = PLAIN_WORDS): string {
  if (b.origin === 'added') return addedByWords(b, words)
  if (b.origin === 'match')
    return `Made${b.added_at ? ` ${words.day(b.added_at)}` : ''} for a match CampMinder posted. Change the match in CampMinder, not here.`
  return ''
}

// ── Remove… (the household card) ───────────────────────────────────────────────────────────────

/**
 * Retiring an addition is refused (casework's retire) while a round is posted (PR 1's guard), and on a request
 * cancelled in Kindred, whose cancellation would stay on it (scan row 3): say so before the save.
 */
export function removeBlock(b: {
  readonly posted_rounds?: readonly number[] | undefined
  readonly cancelled?: boolean | undefined
}): string | null {
  const posted = b.posted_rounds ?? []
  if (posted.length > 0) return `Round ${String(Math.max(...posted))} is posted: undo Posted first`
  if (b.cancelled === true) {
    return 'The request is cancelled: Reopen… it first (the cancellation would stay), then remove it'
  }
  return null
}

// ── Add a Request… ─────────────────────────────────────────────────────────────────────────────

const LIVE: ReadonlySet<BecameStatus> = new Set(['active', 'session_unclear', 'duplicate_pending'])

/** What Add a Request… works on: a Form intake row, a Season line, or a camper found with Find a Camper Not Listed…. */
export interface AddTarget {
  readonly key: string
  readonly household_cm_id: number
  readonly person_cm_id: number
  readonly camper_name: string
  readonly household_label: string
  readonly gap: readonly GapSessionOut[]
  /** Sessions a live request holds: shown switched off under "Already held" (design rule 3). */
  readonly held: ReadonlyArray<{ readonly session_cm_id: number; readonly status: BecameStatus }>
  readonly registration_ask: RegistrationAskOut | null
  /** The household filed no aid form: Add makes a blank application too. A registration-ask-only row whose household
   * filed for another bucket (IN-BUCKETS: an adult-weekend ask beside a child's summer form) already has one. */
  readonly noForm: boolean
  /** CampMinder's money on no request, by session: the Round 1 Add a Request… offers to record (Q5-A). */
  readonly campminder: ReadonlyMap<number, number>
  /** The day CampMinder posted that money, by session (the checkbox's "(Mar 9)"). */
  readonly campminderOn: ReadonlyMap<number, string>
  /** On a Season line: its posted amount and the session it names, 0 when CampMinder names none (then it goes with
   * whichever session staff pick). Null on a Form intake row. */
  readonly lineAid: { readonly session_cm_id: number; readonly amount: number } | null
  readonly startSession: number | null
  readonly startAsk: number | null
  /** B4: the kids' different amounts for the session at registration (a Family Camp family), highest first: Add a
   * Request… offers them as a choice, none picked. Empty when there is nothing to choose between. */
  readonly askChoices: readonly number[]
  /** The same choice for each of the row's weekends, so it follows the Session picker (B4 review). */
  readonly askChoicesBy: ReadonlyMap<number, readonly number[]>
}

function cmMap(gap: readonly GapSessionOut[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const g of gap)
    if (g.campminder_amount !== null && g.campminder_amount !== undefined)
      out.set(g.session_cm_id, g.campminder_amount)
  return out
}

function heldOf(row: FormIntakeRowOut): AddTarget['held'] {
  const out: Array<{ session_cm_id: number; status: BecameStatus }> = []
  for (const b of row.became ?? []) {
    if (!LIVE.has(b.status)) continue
    const ids = b.session_cm_id > 0 ? [b.session_cm_id] : (b.candidate_session_cm_ids ?? [])
    for (const id of ids)
      if (!out.some((h) => h.session_cm_id === id))
        out.push({ session_cm_id: id, status: b.status })
  }
  return out
}

/** A Season line's own amount, where it goes with this session: the one it names, or any when it names none. */
function lineAidOn(target: Pick<AddTarget, 'lineAid'>, session: number): number | null {
  const own = target.lineAid
  return own !== null && (own.session_cm_id === 0 || own.session_cm_id === session)
    ? own.amount
    : null
}

/**
 * The ask Add a Request… fills in on a session: what the family entered at registration (it names no session), else
 * what CampMinder posted on this very session, or posted naming no session (lineAidOn). Null, an empty box, where there
 * is neither, or where the kids' amounts differ and staff pick one.
 */
export function askFor(
  target: Pick<AddTarget, 'registration_ask' | 'campminder' | 'askChoicesBy' | 'lineAid'>,
  session: number | null
): number | null {
  if (session !== null && (target.askChoicesBy.get(session)?.length ?? 0) >= 2) return null
  return (
    target.registration_ask?.amount ??
    (session === null ? null : (target.campminder.get(session) ?? lineAidOn(target, session)))
  )
}

/**
 * `sessionCmId` (B4): the session a chip asked for, picked when it is one of the row's gaps; else the row's own first
 * pick (a session CampMinder paid, else the first gap).
 */
export function targetFromRow(row: FormIntakeRowOut, sessionCmId: number | null = null): AddTarget {
  const gap = row.gap_sessions ?? []
  const campminder = cmMap(gap)
  const start =
    gap.find((g) => g.session_cm_id === sessionCmId) ??
    gap.find((g) => campminder.has(g.session_cm_id)) ??
    gap[0]
  const reg = row.registration_ask ?? null
  const startSession = start?.session_cm_id ?? null
  const askChoicesBy = new Map<number, readonly number[]>()
  if (row.why_not_detail === 'family_asks_differ')
    for (const f of row.family_asks ?? []) {
      const amounts = [...new Set(f.amounts)].sort((x, y) => y - x)
      if (amounts.length >= 2) askChoicesBy.set(f.session_cm_id, amounts)
    }
  const askChoices = (startSession === null ? undefined : askChoicesBy.get(startSession)) ?? []
  const from = { registration_ask: reg, campminder, askChoicesBy, lineAid: null }
  return {
    key: row.key,
    household_cm_id: row.household_cm_id,
    person_cm_id: row.person_cm_id,
    camper_name: row.camper_name ?? '',
    household_label: row.household_label ?? '',
    gap,
    held: heldOf(row),
    registration_ask: reg,
    noForm: !row.filed,
    campminder,
    campminderOn: new Map(
      (row.campminder_aid ?? [])
        .filter((a) => !a.on_request && a.posted_on)
        .map((a) => [a.session_cm_id, a.posted_on ?? ''] as const)
    ),
    lineAid: null,
    startSession,
    startAsk: askFor(from, startSession),
    askChoices,
    askChoicesBy,
  }
}

/**
 * Season's `?pool=` scopes the D170 lines its "CampMinder aid on no request" opens onto, as it scopes the line's own
 * figure: null (no pool selected) keeps every line; a pool keeps its sessions' lines; '' (No pool) keeps the lines on
 * a session no program claims. A line with no session counts in Season's total only, so only "all" shows it.
 */
export function linesInPool(
  lines: readonly AidOnNoRequestLineOut[],
  pool: string | null
): AidOnNoRequestLineOut[] {
  if (pool === null) return [...lines]
  if (pool === '') return lines.filter((l) => l.pool == null && l.session_cm_id > 0)
  return lines.filter((l) => l.pool === pool)
}

/**
 * A Season line (owner Q4-A): the session the posting suggests, and the registration ask when the Form intake row has
 * one (the approved mock), else the line's own pre-fill, CampMinder's posted amount.
 */
export function targetFromLine(
  line: AidOnNoRequestLineOut,
  row: FormIntakeRowOut | undefined
): AddTarget {
  const gap = line.gap_sessions ?? []
  const base = row === undefined ? null : targetFromRow(row)
  const suggested = line.prefill.session_cm_id
  const campminder = cmMap(gap)
  const registration_ask = base?.registration_ask ?? null
  const askChoicesBy: AddTarget['askChoicesBy'] = new Map()
  const lineAid = { session_cm_id: suggested, amount: line.prefill.ask }
  const startSession =
    suggested > 0 && gap.some((g) => g.session_cm_id === suggested)
      ? suggested
      : (gap[0]?.session_cm_id ?? null)
  return {
    key: line.row_key,
    household_cm_id: line.household_cm_id,
    person_cm_id: line.person_cm_id,
    camper_name: line.camper_name ?? '',
    household_label: line.household_label ?? '',
    gap,
    held: base?.held ?? [],
    registration_ask,
    noForm: base?.noForm ?? false,
    campminder,
    campminderOn: line.posted_on
      ? new Map([...(base?.campminderOn ?? []), [line.session_cm_id, line.posted_on]])
      : (base?.campminderOn ?? new Map()),
    lineAid,
    startSession,
    // The line's own amount goes with the session it suggests (or with none, when CampMinder names none).
    startAsk:
      suggested > 0 && startSession !== suggested
        ? askFor({ registration_ask, campminder, askChoicesBy, lineAid }, startSession)
        : (registration_ask?.amount ?? line.prefill.ask),
    askChoices: [],
    askChoicesBy,
  }
}

export interface AddDraft {
  readonly session: number | null
  readonly ask: string
  readonly reason: string
  /** Q5-A: ticked by default. */
  readonly recordRound1: boolean
}

/** An amount as the Ask box holds it: empty for none. */
export const askText = (amount: number | null): string => (amount === null ? '' : String(amount))

export function startDraft(target: AddTarget): AddDraft {
  return {
    session: target.startSession,
    ask: askText(target.startAsk),
    reason: '',
    recordRound1: true,
  }
}

const AMOUNT = /^\d+(\.\d{1,2})?$/
const bare = (ask: string) =>
  ask
    .trim()
    .replace(/^\$\s*/, '')
    .replaceAll(',', '')

/** The typed ask as a number; null when it is not an amount. */
export function parseAsk(ask: string): number | null {
  const raw = bare(ask)
  return AMOUNT.test(raw) ? Number(raw) : null
}

/** Why Add Request would be refused, one problem at a time (the kit's amber line, once a save is tried). */
export function addProblem(draft: AddDraft): string | null {
  if (draft.session === null) return 'Pick a session'
  const raw = bare(draft.ask)
  if (raw === '') return 'Enter the Ask'
  if (!AMOUNT.test(raw)) return 'Not an amount'
  if (Number(raw) <= 0) return 'The ask must be above $0'
  if (draft.reason.trim() === '') return 'Reason is required'
  return null
}

/** The Round 1 the save records: CampMinder's amount, when the box is ticked on a session CampMinder paid. */
export function round1Of(target: AddTarget, draft: AddDraft): number | null {
  if (draft.session === null || !draft.recordRound1) return null
  return target.campminder.get(draft.session) ?? null
}

export function addBody(target: AddTarget, draft: AddDraft): AdditionCreateIn {
  return {
    household_cm_id: target.household_cm_id,
    person_cm_id: target.person_cm_id,
    session_cm_id: draft.session ?? 0,
    ask: parseAsk(draft.ask) ?? 0,
    reason: draft.reason.trim(),
    round1_campminder: round1Of(target, draft),
  }
}

const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a')

export interface IntakeOption {
  readonly value: string
  readonly label: string
  readonly group: string
  readonly title: string
  readonly disabled?: boolean
}

/** The Session picker: the gap sessions, then the held ones switched off under "Already held". */
export function sessionOptions(target: AddTarget, names: SessionIndex): IntakeOption[] {
  const group =
    target.person_cm_id === 0 ? 'Family Camp weekends, no request' : 'Enrolled, no request'
  const gaps = target.gap.map((g): IntakeOption => ({
    value: String(g.session_cm_id),
    label: `${shortName(g.session_cm_id, names)}${target.campminder.has(g.session_cm_id) ? ' · CampMinder aid here' : ''}`,
    group,
    title: fullName(g.session_cm_id, names),
  }))
  const held = target.held.map((h): IntakeOption => {
    const words = STATUS[h.status].words
    return {
      value: `held:${String(h.session_cm_id)}`,
      label: `${shortName(h.session_cm_id, names)} · holds a request`,
      group: 'Already held',
      disabled: true,
      title: `${fullName(h.session_cm_id, names)} holds ${article(words)} ${words} request`,
    }
  })
  return [...gaps, ...held]
}

/** Where the Ask's pre-fill came from, beside the box. */
export function askSource(target: AddTarget, draft: AddDraft): string {
  const reg = target.registration_ask
  if (reg !== null) return `registration ask${reg.on ? `, ${formatShortDate(reg.on)}` : ''}`
  const { session } = draft
  if (session === null) return 'no ask on file: type it'
  const here = target.campminder.get(session)
  const cm = here ?? lineAidOn(target, session)
  if (cm === null) return 'no ask on file: type it'
  return `CampMinder posted ${formatExactMoney(cm)}${here === undefined && target.lineAid?.session_cm_id === 0 ? ', naming no session' : ' here'}`
}

export interface AddEffect {
  readonly sym: 'ok' | 'hand' | 'info'
  readonly lead: string
  readonly rest: string
  readonly then?: string
}

/** What Add Request does to the money (Q5-A's number meaning), one effect per line. */
export function addEffects(
  target: AddTarget,
  draft: AddDraft,
  names: SessionIndex,
  poolWords: string | null
): AddEffect[] {
  const session = draft.session
  const tiny = session === null ? '…' : tinyName(session, names)
  const amount = parseAsk(draft.ask)
  const cm = session === null ? undefined : target.campminder.get(session)
  const r1 = round1Of(target, draft)
  const where = poolWords ?? 'Committed and Posted'
  const then =
    r1 !== null
      ? `→ Round 1 ${formatExactMoney(r1)}, posted: the money counts in ${where}`
      : cm !== undefined
        ? `→ Needs an offer, Round 1; CampMinder's ${formatExactMoney(cm)} counts once Round 1 is decided`
        : '→ Needs an offer, Round 1'
  const effects: AddEffect[] = [
    {
      sym: 'ok',
      lead: `Makes ${article(tiny)} ${tiny} ${target.person_cm_id === 0 ? 'household ' : ''}request`,
      rest: amount !== null && amount > 0 ? `, asking ${formatMoney(amount)}` : '',
      then,
    },
  ]
  if (target.noForm)
    effects.push({
      sym: 'hand',
      lead: '',
      rest: 'No aid form: a blank application is made',
      then: '→ type income later on the household: Income, then “All … answers match”, then Correct… on each answer',
    })
  effects.push({
    sym: 'info',
    lead: '',
    rest: 'Logged with your name and reason; Remove… on the household undoes it',
  })
  return effects
}

/** The toolbar status after a save. */
export function addedStatus(
  target: AddTarget,
  session: number,
  ask: number,
  round1: number | null,
  names: SessionIndex,
  poolWords: string | null
): string {
  const tiny = tinyName(session, names)
  const label = camperLabel(target)
  const cm = target.campminder.get(session)
  if (round1 !== null)
    return `✓ ${label} · ${tiny} added · ${formatExactMoney(round1)} now counts as Posted in ${poolWords ?? 'the budget'}`
  if (cm !== undefined)
    return `✓ ${label} · ${tiny} added · ${formatExactMoney(cm)} counts once Round 1 is decided`
  return `✓ Added ${article(target.person_cm_id === 0 ? 'household' : tiny)} ${target.person_cm_id === 0 ? 'household ' : ''}${tiny} request for ${label} · ask ${formatMoney(ask)}`
}
