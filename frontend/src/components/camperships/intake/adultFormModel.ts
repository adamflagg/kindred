/**
 * The adult aid form on Form intake (adult aid form design §5, §7, §10; approved mock v2, every knob at its ★): the
 * words of the response rows, the opened row's three panels, Link…, Ignore…, Pull Now's status slot and the refused
 * read's warn row. Pure; the server decided every match, figure and note.
 */
import type { PillTone } from '../../../kit/kitStyles'
import { formatCampDateTime, formatCampTime } from '../../../kit/dates'
import { formatMoney, moneyApart } from '../../../kit/money'
import { programLabel } from '../requests/programLabel'
import type {
  BecameOut,
  FormCandidateOut,
  FormChangeOut,
  FormIntakeRowOut,
  FormResponseOut,
  LinkCandidateOut,
  GoogleFormStatusOut,
  IgnoreKind,
  LinkCandidatesOut,
  LinkRequestOut,
  MatchSignal,
  SupersededOut,
} from './intakeTypes'
import {
  amberAid,
  campDayOf,
  cellName,
  fullName,
  inChip,
  inSegment,
  INTAKE_WORDS,
  readSegment,
  wordsOr,
  tinyName,
  type IntakeSegment,
  type SessionIndex,
} from './intakeModel'
import { unlinkEffect, type Holder } from './linkedForm'

/** A run of words, bold or plain: the panels' and editors' lines, drawn by the component. */
export interface Seg {
  readonly text: string
  readonly bold?: boolean
}

const who = (actor: string | undefined) => INTAKE_WORDS.who(actor ?? '')
const day = (iso: string | undefined) => (iso ? campDayOf(iso) : '')

/** "A", "A and B", "A, B and C". */
export function andList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}
const NUMBER_WORDS = ['no one', 'one', 'two', 'three', 'four', 'five', 'six']
const countWords = (n: number) => NUMBER_WORDS[n] ?? String(n)
const SIGNAL_ORDER: readonly MatchSignal[] = ['name', 'birthdate', 'email']
const signalWords = (signals: readonly MatchSignal[]) =>
  andList(SIGNAL_ORDER.filter((s) => signals.includes(s)))

const firstSession = (c: FormCandidateOut | undefined) => c?.session_cm_ids?.[0] ?? 0
/** The read leaves empty lists and words out of the JSON: these read them back as empty. */
const candidatesOf = (r: FormResponseOut): readonly FormCandidateOut[] => r.candidates ?? []
const signalsOf = (c: FormCandidateOut | undefined): readonly MatchSignal[] =>
  (c?.signals ?? []).filter((s): s is MatchSignal => SIGNAL_ORDER.includes(s as MatchSignal))
const weekendOf = (r: FormResponseOut) => r.weekend_session_cm_id ?? 0
/** The form names no weekend of the season, so the hourly read never links it: it only names who clearly matches. */
export const weekendUnread = (r: FormResponseOut) =>
  r.match_status === 'unmatched' && weekendOf(r) === 0
/** The form names no Family Camp or adult weekend: the server refuses to link it, so only Ignore… clears it. */
export const cannotLink = (r: FormResponseOut) => r.program_key === ''
/** What the row, Link… and its effects all say of a weekend that names no session: blank, or not readable. */
export const unreadWords = (r: FormResponseOut) =>
  wordsOr(r.program_choice, '') === ''
    ? 'The form names no weekend'
    : `Couldn't read the weekend: “${r.program_choice ?? ''}”`
const typedName = (r: FormResponseOut) => r.name_typed ?? ''

// ── the opened row's figures (K2 a: each note beside its figure) ───────────────────────────────

export interface FigureRow {
  readonly label: string
  /** The figure in money, or null when it was not read (shown "unknown", never $0). */
  readonly value: string | null
  readonly note: string
}

const PRICED: ReadonlyArray<{ field: string; label: (year: number) => string }> = [
  { field: 'ask', label: () => 'Ask' },
  { field: 'total_gross_income', label: (y) => `${String(y - 1)} gross income` },
  { field: 'expected_gross_income', label: (y) => `${String(y)} expected income` },
  { field: 'non_retirement_savings', label: () => 'Savings and investments' },
  { field: 'total_medical_expenses', label: () => 'Medical out of pocket' },
]

/** The priced figures' fields, in the panel's order. */
export const PRICED_FIELDS: readonly string[] = PRICED.map((p) => p.field)

const figureOf = (r: FormResponseOut, field: string) =>
  (r.figures ?? []).find((f) => f.field === field)

/**
 * The priced figures. `flagged` is a second response that came after a decision (GF-4, owner Q6): where it says
 * otherwise, the note beside the figure says what, and that it was not applied (mock v2 step 4).
 */
export function figureRows(
  r: FormResponseOut,
  year: number,
  flagged: FormResponseOut | null = null
): FigureRow[] {
  return PRICED.map(({ field, label }) => {
    const f = figureOf(r, field)
    const later = flagged === null ? undefined : figureOf(flagged, field)
    const money = moneyApart([f?.value, later?.value])
    const value = f === undefined || f.value === null ? null : money(f.value)
    const differs =
      later !== undefined && later.value !== null && later.value !== (f?.value ?? null)
    // Only the parse note and the flagged one: the read sends no words for what the rules make of a figure.
    const notes = [
      f?.note ?? '',
      differs && flagged !== null
        ? `the ${day(flagged.submitted_at)} response says ${money(later.value ?? 0)}: flagged, not applied`
        : '',
    ].filter((n) => n !== '')
    return { label: label(year), value, note: notes.join(' · ') }
  })
}

/** A note split on its quoted typed words, which the panel draws in plain ink. */
export function noteParts(note: string): Array<{ text: string; quoted: boolean }> {
  const out: Array<{ text: string; quoted: boolean }> = []
  const re = /“[^”]*”|'[^']*'/g
  let at = 0
  for (const m of note.matchAll(re)) {
    const i = m.index
    if (i > at) out.push({ text: note.slice(at, i), quoted: false })
    out.push({ text: m[0], quoted: true })
    at = i + m[0].length
  }
  if (at < note.length) out.push({ text: note.slice(at), quoted: false })
  return out
}

/** The answers that price nothing, on one muted line: "Also: mortgage none · rent $2,200 · …". */
export function alsoLine(r: FormResponseOut): string {
  const money = (field: string, label: string, blankIsNone: boolean) => {
    const f = figureOf(r, field)
    if (f === undefined || f.value === null) return `${label} unknown`
    if (f.note) return `${label} ${f.typed ?? formatMoney(f.value)}, ${f.note}`
    return blankIsNone && f.value === 0 ? `${label} none` : `${label} ${formatMoney(f.value)}`
  }
  const kids = r.num_children ?? null
  const dependents =
    kids === null
      ? 'dependents unknown'
      : `${String(kids)} ${kids === 1 ? 'dependent' : 'dependents'}`
  const unemployment = r.unemployment === true ? 'yes' : r.unemployment === false ? 'no' : 'unknown'
  return `Also: ${[
    money('total_housing_expenses', 'mortgage', true),
    money('total_rent', 'rent', true),
    money('student_debt', 'student loans', false),
    dependents,
    `unemployment ${unemployment}`,
  ].join(' · ')}`
}

export const signedLine = (r: FormResponseOut) =>
  `Signed “${r.signature_typed ?? ''}”, ${day(wordsOr(r.agreement_date, r.submitted_at ?? ''))}`

// ── the Match panel ───────────────────────────────────────────────────────────────────────────

const REGISTERED: Readonly<Record<string, string>> = {
  enrolled: 'enrolled',
  applied: 'applied',
  waitlisted: 'waitlisted',
  incomplete: 'incomplete',
}

const clueWords = (n: number) => `${countWords(n)} ${n === 1 ? 'clue' : 'clues'}`

/**
 * What several candidates match on, true of every one of them: the clues when they all matched the same ones
 * ("name only"), else how many each matched. Listing only the clues they share undersold them: two people on name and
 * email and on name and birthdate read "name only" (owner, 2026-10-29).
 */
function severalMatch(candidates: readonly FormCandidateOut[]): {
  verb: string
  clues: string
  tail: string
  why: string
} {
  const sets = candidates.map(signalsOf)
  const [one = []] = sets
  if (sets.every((s) => signalWords(s) === signalWords(one))) {
    const tail = one.length === 1 ? ' only' : ''
    return { verb: 'match on ', clues: signalWords(one), tail, why: `${signalWords(one)}${tail}` }
  }
  const counts = [...new Set(sets.map((s) => s.length))].sort((a, b) => b - a)
  const [only] = counts
  if (counts.length === 1 && only !== undefined) {
    return {
      verb: 'each match ',
      clues: clueWords(only),
      tail: '',
      why: `each match ${clueWords(only)}`,
    }
  }
  const clues = counts
    .map((n) => `${countWords(sets.filter((s) => s.length === n).length)} on ${clueWords(n)}`)
    .join(', ')
  return { verb: 'match: ', clues, tail: '', why: clues }
}

export function matchEvidence(
  r: FormResponseOut,
  names: SessionIndex,
  year: number
): { segs: Seg[]; muted: string } {
  const candidates = candidatesOf(r)
  const [first] = candidates
  switch (r.match_status) {
    case 'suggested': {
      if (candidates.length > 1) {
        const m = severalMatch(candidates)
        return {
          segs: [
            { text: 'Suggested: ' },
            { text: `${countWords(candidates.length)} people`, bold: true },
            { text: ` registered for ${cellName(weekendOf(r), names)} ${m.verb}` },
            { text: m.clues, bold: true },
            { text: m.tail },
          ],
          muted: '',
        }
      }
      return {
        segs: [
          { text: 'Suggested: ' },
          { text: wordsOr(first?.camper_name, 'one person'), bold: true },
          { text: ` (${tinyName(firstSession(first), names)}) matches on ` },
          { text: signalWords(signalsOf(first)), bold: true },
        ],
        muted: '',
      }
    }
    case 'registered_elsewhere':
      return {
        segs: [
          { text: 'Chose ' },
          { text: cellName(weekendOf(r), names), bold: true },
          { text: ', registered for ' },
          { text: cellName(firstSession(first), names), bold: true },
        ],
        muted: `· ${wordsOr(first?.camper_name, 'someone')} matches on ${signalWords(signalsOf(first))}, in another weekend`,
      }
    case 'not_registered':
    case 'unmatched':
      if (weekendUnread(r))
        return {
          segs: [{ text: unreadWords(r), bold: true }],
          muted:
            first === undefined
              ? `· no clear match among ${String(year)} registrations`
              : `· ${wordsOr(first.camper_name, 'someone')} matches on ${signalWords(signalsOf(first))}`,
        }
      return {
        segs: [{ text: `No ${String(year)} registration found`, bold: true }],
        muted: '· checked every hour',
      }
    case 'ignored':
      return {
        segs: [{ text: 'Ignored', bold: true }],
        // One deleted in Google stays on its person's row, which has no Link… for it.
        muted:
          r.form_status === 'deleted'
            ? `· by ${who(r.ignored_by)}, ${day(r.ignored_at)}`
            : `· no match was tried after ${who(r.ignored_by)} ignored it. Link… shows who it matches`,
      }
    case 'staff':
      return {
        segs: [
          { text: `Linked by ${who(r.linked_by)}${r.linked_at ? `, ${day(r.linked_at)}` : ''}` },
        ],
        // The candidates are the suggestions from before the link, and staff may have linked someone else.
        muted: registeredWords(
          candidates.find((c) => c.person_cm_id === r.person_cm_id),
          names
        ),
      }
    default: {
      const signals = signalsOf(first)
      return {
        segs: [
          { text: 'Matched on ' },
          { text: signalWords(signals), bold: true },
          ...(signals.includes('name') ? [] : [{ text: `; the name was typed “${typedName(r)}”` }]),
        ],
        muted: registeredWords(first, names),
      }
    }
  }
}

function registeredWords(c: FormCandidateOut | undefined, names: SessionIndex): string {
  const id = firstSession(c)
  if (c === undefined || id === 0) return ''
  return `· ${REGISTERED[c.registration_status ?? 'enrolled'] ?? 'registered'}, ${fullName(id, names)}`
}

// ── the Responses panel ────────────────────────────────────────────────────────────────────────

const otherFigures = (o: SupersededOut, year: number) =>
  [
    o.ask != null ? `ask ${formatMoney(o.ask)}` : '',
    o.total_gross_income != null
      ? `${String(year - 1)} gross ${formatMoney(o.total_gross_income)}`
      : '',
  ]
    .filter(Boolean)
    .join(', ')

/**
 * The Responses panel. `change` is the form change on the request this response prices (its Became's form_change,
 * GF-4): a second response after a decision is flagged there, not applied, and a deletion says when it was seen. The
 * second response's figures show when the read holds it (`flagged`); a deletion has no time of its own, so it reads
 * the day its request's change carries, when there is one.
 */
export function responseLines(
  r: FormResponseOut,
  year: number,
  change: FormChangeOut | null = null,
  flagged: FormResponseOut | null = null
): Array<{ text: string; current: boolean }> {
  const open = change !== null && change.reviewed !== true ? change : null
  const isFlagged = open?.kind === 'changed_after_decision'
  const deletedOn = change?.kind === 'deleted' && change.at ? ` ${day(change.at)}` : ''
  const deleted = r.form_status === 'deleted' ? ` · deleted in Google${deletedOn}, kept here` : ''
  const lines = [
    {
      text: `This response, ${day(r.submitted_at)}${isFlagged ? ' · prices the request' : ''}${deleted}`,
      current: true,
    },
  ]
  if (isFlagged) {
    const at = wordsOr(flagged?.submitted_at, open.at ?? '')
    const figs =
      flagged === null
        ? ''
        : otherFigures(
            {
              response_id: flagged.response_id,
              submitted_at: flagged.submitted_at ?? '',
              ask: flagged.ask ?? null,
              total_gross_income: figureOf(flagged, 'total_gross_income')?.value ?? null,
            },
            year
          )
    lines.push({
      text: `Second response${at ? `, ${day(at)}` : ''}, after a decision${figs ? ` (${figs})` : ''}: flagged, not applied`,
      current: false,
    })
  }
  for (const o of r.superseded ?? []) {
    const figs = otherFigures(o, year)
    lines.push({
      text: `Earlier response, ${day(o.submitted_at)}, replaced ${day(o.replaced_at ?? r.submitted_at)}, before any decision${figs ? ` (${figs})` : ''}`,
      current: false,
    })
  }
  return lines
}

// ── a response no person holds: its Camper and Became cells, and its second line ─────────────

export function responseCamper(r: FormResponseOut, year: number) {
  return {
    name: `“${typedName(r)}”`,
    title: `Typed on the form: “${typedName(r)}”`,
    chip: 'not linked',
    chipTitle: `No person yet: Link… picks one from the ${String(year)} registrations`,
  }
}

const IGNORE_WORDS: Readonly<Record<IgnoreKind, (year: number) => string>> = {
  test: () => 'test or junk',
  duplicate: () => 'a duplicate',
  not_asking: (y) => `not asking for ${String(y)} aid`,
  other: () => 'other',
}

export function ignoredWords(r: FormResponseOut, year: number) {
  const kind = r.ignored_kind
  return {
    who: who(r.ignored_by),
    day: day(r.ignored_at),
    kind: kind === undefined || kind === '' ? '' : IGNORE_WORDS[kind](year),
    reason: r.ignored_reason ?? '',
  }
}

/** Why it was ignored: the Why, then the typed reason when there is one. "Other" says nothing beside its reason. */
function ignoredWhy(w: ReturnType<typeof ignoredWords>): string {
  if (w.reason === '') return w.kind
  const reason = `“${w.reason}”`
  return w.kind === '' || w.kind === IGNORE_WORDS.other(0) ? reason : `${w.kind}, ${reason}`
}

function unreadTitle(r: FormResponseOut): string {
  if (cannotLink(r)) return `${unreadWords(r)}, so it can't be linked. Ignore… clears it.`
  const people = candidatesOf(r).map((c) => wordsOr(c.camper_name, 'someone'))
  return people.length === 0
    ? `${unreadWords(r)}, so it was not matched. No one registered clearly matches it: Link… finds someone by name.`
    : `${unreadWords(r)}, so it was not matched. It may be from ${people.join(' or ')}: Link… shows the evidence.`
}

export function responseBecame(
  r: FormResponseOut,
  names: SessionIndex,
  year: number
): { tone: PillTone; words: string; why: string; title: string } {
  const candidates = candidatesOf(r)
  const [first] = candidates
  switch (r.match_status) {
    case 'suggested': {
      const people = candidates.map((c) => wordsOr(c.camper_name, 'someone')).join(' or ')
      if (candidates.length > 1) {
        const m = severalMatch(candidates)
        return {
          tone: 'amber',
          words: 'Suggested',
          why: `${people} · ${m.why}`,
          title: `Suggested: ${countWords(candidates.length)} people registered for ${cellName(weekendOf(r), names)} ${m.verb}${m.clues}${m.tail}. Link… shows them with their evidence.`,
        }
      }
      return {
        tone: 'amber',
        words: 'Suggested',
        why: `${people} · ${signalWords(signalsOf(first))}`,
        title: `Suggested: one person registered for ${cellName(weekendOf(r), names)} matches on ${signalWords(signalsOf(first))}. Link… shows the evidence.`,
      }
    }
    case 'registered_elsewhere':
      return {
        tone: 'amber',
        words: 'Registered elsewhere',
        why: `Chose ${tinyName(weekendOf(r), names)}, registered for ${tinyName(firstSession(first), names)}`,
        title: `Registered elsewhere: ${wordsOr(first?.camper_name, 'someone')} matches on ${signalWords(signalsOf(first))}, but is registered for ${fullName(firstSession(first), names)}, not the ${fullName(weekendOf(r), names)} the form chose. No request until staff link the response or the choice matches.`,
      }
    case 'ignored': {
      const w = ignoredWords(r, year)
      return {
        tone: 'stone',
        words: 'Ignored',
        why: `${w.who}, ${w.day}: ${ignoredWhy(w)}`,
        title: `Ignored by ${w.who}, ${w.day}: ${ignoredWhy(w)}. Never matched again. Link… undoes it.`,
      }
    }
    default:
      if (weekendUnread(r))
        return {
          tone: 'amber',
          words: 'Weekend not read',
          why: unreadWords(r),
          title: unreadTitle(r),
        }
      return {
        tone: 'sky',
        words: 'Not registered',
        why: `No ${String(year)} registration found · checked hourly`,
        title: `Not registered: no one registered for any ${String(year)} session matches. The dashboard checks again every hour and links it once they register.`,
      }
  }
}

export function responseNoRequestLine(r: FormResponseOut, year: number): string {
  if (r.match_status === 'ignored') {
    const w = ignoredWords(r, year)
    const why = [w.kind, w.reason === '' ? '' : `“${w.reason}”`].filter(Boolean).join(': ')
    return `Ignored by ${w.who}, ${w.day} · ${why} · never matched again`
  }
  return `No request until the response is linked · typed “${typedName(r)}”`
}

/** The weekend a response chose, the short way, or its own words when they name no session. */
export function askedWeekend(r: FormResponseOut, names: SessionIndex): string {
  const s = names.get(weekendOf(r))
  return s === undefined ? wordsOr(r.program_choice, 'a weekend') : s.cell
}

/** Form asked for a response no person holds: the weekend chosen the short way (callout 2: no program prefix). */
export function responseAsked(
  r: FormResponseOut,
  names: SessionIndex,
  programs: Readonly<Record<string, string>>,
  money: typeof formatMoney = formatMoney
): { main: string; title: string } {
  const ask = r.ask == null ? 'ask unknown' : money(r.ask)
  return {
    main: `${askedWeekend(r, names)} · ${ask}`,
    title: `${programLabel(programs, r.program_key ?? '')} “${r.program_choice ?? ''}” · ${ask} · the adult aid form (the Google form)`,
  }
}

// ── a linked row: the adult-form flags its Became cell adds ───────────────────────────────────

const KEPT =
  'The request and its decisions are kept, and nothing changes until staff act. Mark Reviewed keeps it as it is.'

/** A decided request's response that is no longer live and linked: deleted in Google (the approved mock's words), or
 * ignored or linked to someone else by staff. A read with no cause gets neutral words that never claim Google. */
function deletedFlag(change: FormChangeOut): { words: string; title: string } {
  const what = 'The adult aid form response this request was priced from'
  if (change.cause === 'deleted_in_google')
    return {
      words: 'response deleted in Google',
      title: `${what} was deleted in Google${change.at ? ` on ${day(change.at)}` : ''}. ${KEPT}`,
    }
  const since = change.at ? ` since ${day(change.at)}` : ''
  return change.cause === 'unlinked'
    ? {
        words: 'response no longer linked',
        title: `${what} is no longer linked to it${since}: it was ignored, or linked to someone else. ${KEPT}`,
      }
    : {
        words: 'response no longer linked',
        title: `${what} is no longer linked to it${since}: deleted in Google, ignored, or linked to someone else. ${KEPT}`,
      }
}

/** The amber words after a form-made request's session: a deleted response, a flagged change, no fee yet. */
export function becameFlag(b: BecameOut): { words: string; title: string } | null {
  const change = b.form_change
  if (change != null && change.reviewed !== true)
    return change.kind === 'deleted'
      ? deletedFlag(change)
      : {
          words: 'flagged, not applied',
          title: `A second response on ${day(change.at)}, after a decision: flagged, not applied. Mark Reviewed keeps the request as it is.`,
        }
  if (b.price_missing === true)
    return {
      words: 'no fee yet',
      title:
        'No fee yet: the program has no rates or tuition entered for the season, so the request waits for them.',
    }
  return null
}

/** The request a deleted or changed-after-decision response flags: the row's Mark Reviewed (casework). */
export const formChangeToReview = (row: FormIntakeRowOut): BecameOut | undefined =>
  (row.became ?? []).find((b) => {
    const change = b.form_change
    return change != null && change.reviewed !== true
  })

// ── the K4 status slot and the warn row, when the last try did not bring a whole list ─────────

/**
 * The status slot, the band and its hover say one thing: the band with the time and what to do next, the slot in the
 * few words that fit the one-row toolbar (its hover and the band just below it carry the time).
 */
interface PullTrouble {
  readonly slot: string
  readonly lead: string
  readonly next: string
}
const TRIES_AGAIN = 'The dashboard tries again every hour.'

function incompleteLead(g: GoogleFormStatusOut, at: string): string {
  const { returned, expected } = g
  // New forms count toward what came back, so the number can reach the one expected while others are missing.
  if (returned == null || expected == null || returned >= expected)
    return `Google sent back an incomplete list${at}, so nothing was removed.`
  if (expected === 1)
    return `Google sent back no aid forms${at}, where there was 1, so nothing was removed from this list.`
  const how =
    returned === 0
      ? `none of the ${String(expected)}`
      : `only ${String(returned)} of ${String(expected)}`
  return `Google sent back ${how} aid forms${at}, so nothing was removed from this list.`
}

function pullTrouble(g: GoogleFormStatusOut): PullTrouble | null {
  const time = formatCampTime(g.last_pulled_at ?? '')
  const at = time === '' ? '' : ` at ${time}`
  if (g.failed === true)
    return g.form_changed === true
      ? {
          slot: "Couldn't get new forms",
          lead: `Couldn't get new aid forms${at}: a question the dashboard needs is missing from the Google form, or is on it twice. Nothing was changed.`,
          next: 'Fix the question on the form, then press Pull Now.',
        }
      : {
          slot: "Couldn't get new forms",
          lead: `Couldn't get new aid forms from Google${at}. This is the list from the last time it worked.`,
          next: `${TRIES_AGAIN} To try now, press Pull Now.`,
        }
  if (g.refused === true)
    return {
      slot: 'Incomplete list from Google',
      lead: incompleteLead(g, at),
      next: `${TRIES_AGAIN} To try now, press Pull Now.`,
    }
  return null
}

export function lastReadWords(
  g: GoogleFormStatusOut | null
): { text: string; title: string; tone: 'muted' | 'warn' } | null {
  if (!g?.last_pulled_at) return null
  const trouble = pullTrouble(g)
  if (trouble !== null)
    return { text: `⚠ ${trouble.slot}`, title: `${trouble.lead} ${trouble.next}`, tone: 'warn' }
  return {
    // Short, so the time is never cut on the one-row toolbar: the title says from where, and the day.
    text: `Last read ${formatCampTime(g.last_pulled_at)}`,
    title: `Adult aid form last read from Google ${formatCampDateTime(g.last_pulled_at)}. The dashboard reads it every hour.`,
    tone: 'muted',
  }
}

export function refusedBand(g: GoogleFormStatusOut | null): { lead: string; meta: string } | null {
  const trouble = g === null ? null : pullTrouble(g)
  return trouble === null ? null : { lead: `⚠ ${trouble.lead}`, meta: trouble.next }
}

/** Pull Now only starts the read (202): the list refreshes when it lands. */
export const PULLED_WORDS =
  '✓ Reading the adult aid form from Google: the list refreshes when it lands'

// ── Ignore… ───────────────────────────────────────────────────────────────────────────────────

export const IGNORE_KINDS = (year: number): Array<{ value: IgnoreKind; label: string }> => [
  { value: 'test', label: 'A test or junk response' },
  { value: 'duplicate', label: 'A duplicate of another response' },
  { value: 'not_asking', label: `Not asking for ${String(year)} aid` },
  { value: 'other', label: 'Other' },
]

export interface IgnoreDraft {
  readonly kind: IgnoreKind | null
  readonly reason: string
}

export function ignoreProblem(d: IgnoreDraft): string | null {
  if (d.kind === null) return 'A reason is required'
  if (d.kind === 'other' && d.reason.trim() === '') return 'Say why in Reason'
  return null
}

export const ignoreBody = (d: IgnoreDraft) => ({ kind: d.kind ?? 'other', reason: d.reason.trim() })

export interface FormEffect {
  readonly sym: 'ok' | 'hand' | 'info'
  readonly lead: string
  readonly rest?: string
  readonly then?: string
}

const LOGGED: FormEffect = { sym: 'info', lead: '', rest: 'Logged with your name' }

/** What ignoring does, one effect per line. `held`: the person a linked form comes off, and so its request's too. */
export function ignoreEffects(r: FormResponseOut, held: Holder | null = null): FormEffect[] {
  const shown = '→ All forms shows it as Ignored, with your reason'
  if (held === null)
    return [
      { sym: 'ok', lead: 'Leaves Responses to link', then: shown },
      { sym: 'ok', lead: '', rest: `Never matched again, even if ${typedName(r)} registers later` },
      LOGGED,
    ]
  // One deleted in Google keeps its person's row (the read marks it, never drops it), unless an earlier one of theirs
  // for the weekend takes its place (rowForms). Linked again it would make no request, so nothing here undoes it.
  if (r.form_status === 'deleted')
    return [
      unlinkEffect(r, held),
      {
        sym: 'info',
        lead: '',
        rest:
          r.request?.if_unlinked === 'repriced'
            ? 'The form no longer shows: their earlier one takes its place'
            : `The form stays on ${held.name}'s row, marked Ignored`,
      },
      { sym: 'hand', lead: '', rest: "Can't be undone: Google no longer has the form" },
      LOGGED,
    ]
  return [
    { sym: 'ok', lead: `Leaves ${held.name}'s row`, then: shown },
    unlinkEffect(r, held),
    { sym: 'ok', lead: '', rest: 'Never matched again', then: '→ Link… on its row undoes it' },
    LOGGED,
  ]
}

// ── Link… ─────────────────────────────────────────────────────────────────────────────────────

/** What the response says, the respondent email only here (design §8). */
export const typedLine = (l: LinkCandidatesOut): Array<{ label: string; value: string }> => [
  { label: 'Typed: ', value: `“${l.name_typed ?? ''}”` },
  { label: ' · born ', value: l.birthdate_typed ?? '' },
  { label: ' · ', value: l.respondent_email ?? '' },
  { label: ' · chose ', value: l.program_choice ?? '' },
]

/**
 * Who Link… picks before staff do: the one person who matched more clues than anyone else offered, or the only one
 * offered. A tie on how many clues each matched (even different clues) picks no one, so staff choose (owner, 12-06;
 * GF-1 Q1 = strict, where a tie never links itself either). The matcher lists the best first; this does not lean on it.
 */
export function preselected(candidates: readonly FormCandidateOut[]): number | null {
  const counts = candidates.map((c) => signalsOf(c).length)
  const most = Math.max(...counts)
  const best = candidates.filter((_, i) => counts[i] === most)
  return best.length === 1 ? (best[0]?.person_cm_id ?? null) : null
}

/** "WW request", or "request" while its session is unclear. */
const requestOf = (r: LinkRequestOut, names: SessionIndex) =>
  r.session_cm_id === 0 ? 'request' : `${tinyName(r.session_cm_id, names)} request`
const askWords = (ask: number | null | undefined, money: typeof formatMoney) =>
  ask == null ? 'an unknown amount' : money(ask)
/** The amounts a link shows, told apart: the request's ask before and after, and the form's. */
const linkMoney = (r: FormResponseOut, has: LinkRequestOut) =>
  moneyApart([has.ask, has.ask_after, r.ask])

/**
 * What linking does to the request the person already has: the outcome and both amounts are the server's own
 * (`LinkCandidateOut.request`), read off the rebuild's rules.
 */
function secondFormEffect(
  r: FormResponseOut,
  name: string,
  has: LinkRequestOut,
  names: SessionIndex
): FormEffect {
  const theirs = `${name}'s ${requestOf(has, names)}`
  const money = linkMoney(r, has)
  const now = askWords(has.ask, money)
  switch (has.if_linked) {
    case 'repriced':
      return {
        sym: 'ok',
        lead:
          has.ask === has.ask_after
            ? `${theirs} still asks ${now}`
            : `Changes ${theirs} from ${now} to ${askWords(has.ask_after, money)}`,
        then: '→ priced from this form, not their earlier one',
      }
    case 'kept':
      return {
        sym: 'hand',
        lead: `Keeps ${theirs} as decided, asking ${now}`,
        then: `→ this form asks ${askWords(r.ask, money)}: flagged, not applied. Mark Reviewed keeps the request as it is`,
      }
    case 'unchanged':
      return { sym: 'info', lead: '', rest: `${theirs} doesn't change: it asks ${now}` }
    case 'second':
      return {
        sym: 'hand',
        lead: `Makes a second ${requestOf(has, names)} for ${name}, asking ${askWords(r.ask, money)}`,
        then: `→ the one they have asks ${now}. One of the two waits as a possible duplicate`,
      }
  }
}

/**
 * What linking does, one effect per line. Someone who already has a request for the weekend reads only what changes.
 * The request's session is the server's own answer for this person (`request_session_cm_ids`, the rule intake's
 * rebuild uses), so the screen never promises one the rebuild won't make.
 */
export function linkEffects(
  r: FormResponseOut,
  pick: LinkCandidateOut | null,
  names: SessionIndex,
  /** The people offered tie, so none is picked yet (`preselected`). */
  tied = false,
  /** Link to Someone Else…: the person a linked form comes off, and so its request's too. */
  held: Holder | null = null
): FormEffect[] {
  const ignoreInstead: FormEffect = {
    sym: 'hand',
    lead: '',
    rest: 'A test or junk response: Ignore… instead',
  }
  if (cannotLink(r))
    return [
      {
        sym: 'hand',
        lead: '',
        rest:
          wordsOr(r.program_choice, '') === ''
            ? "This form names no Family Camp or adult weekend, so it can't be linked"
            : `${unreadWords(r)}, so it can't be linked`,
        then: '→ Ignore… on its row clears it',
      },
      LOGGED,
    ]
  if (pick === null && held !== null)
    return [
      {
        sym: 'hand',
        lead: '',
        rest: `Pick who it belongs to: until then it stays ${held.name}'s`,
        then: '→ not listed? Search under Someone else',
      },
      ignoreInstead,
      LOGGED,
    ]
  if (pick === null && tied)
    return [
      {
        sym: 'hand',
        lead: '',
        rest: 'Pick one: they match equally, so no one is picked for you',
        then: '→ or leave it here until you know which',
      },
      ignoreInstead,
      LOGGED,
    ]
  if (pick === null)
    return [
      {
        sym: 'hand',
        lead: '',
        ...(weekendUnread(r)
          ? { rest: 'No one to link yet', then: '→ search for them under Someone else' }
          : {
              rest: 'Nothing to link yet: leave it',
              then: `→ the hourly read links it once ${typedName(r)} registers`,
            }),
      },
      ignoreInstead,
      LOGGED,
    ]
  const sessions = pick.request_session_cm_ids ?? []
  const [session] = sessions
  const asking = `${r.ask == null ? '' : `, asking ${formatMoney(r.ask)}`}, priced from this form's own figures`
  const makes =
    session === undefined
      ? 'no request yet: they are enrolled for no weekend of this kind. It is made once they enroll'
      : sessions.length > 1
        ? `makes the request with its session not settled${asking}`
        : `makes the ${tinyName(session, names)} request${asking}`
  const out: FormEffect[] = []
  if (r.match_status === 'ignored')
    out.push({
      sym: 'ok',
      lead: 'Undoes the ignore',
      then: `→ it leaves Ignored; the log keeps ${who(r.ignored_by)}'s ignore and your link`,
    })
  if (pick.request != null) {
    out.push(secondFormEffect(r, wordsOr(pick.camper_name, 'them'), pick.request, names))
    if (held !== null) out.push(unlinkEffect(r, held))
    return out
  }
  out.push({
    sym: 'ok',
    lead: `Links the response to ${wordsOr(pick.camper_name, 'them')}`,
    then: `→ ${makes}`,
  })
  if (held !== null) out.push(unlinkEffect(r, held))
  if (sessions.length > 1)
    out.push({
      sym: 'hand',
      lead: '',
      rest: `They are enrolled for ${andList(sessions.map((s) => cellName(s, names)))}, and the form names ${weekendOf(r) === 0 ? 'no one weekend' : `none of them`}`,
      then: '→ pick one with Settle Session… on its row',
    })
  else if (session !== undefined && weekendOf(r) !== 0 && session !== weekendOf(r))
    out.push({
      sym: 'hand',
      lead: '',
      rest: `The request follows the registration, ${cellName(session, names)}, not the ${cellName(weekendOf(r), names)} the form chose`,
      then: '→ noted "session differs from the answer"',
    })
  out.push(
    {
      sym: 'ok',
      lead: '',
      rest: 'The hourly read never re-matches it',
      then: '→ a wrong link is fixed with Link to Someone Else… in their opened row',
    },
    LOGGED
  )
  return out
}

/** What became of the request, as the effects said. */
function linkedRequestWords(
  r: FormResponseOut,
  requestSessions: readonly number[],
  has: LinkRequestOut | null,
  names: SessionIndex
): string {
  if (has !== null) {
    const request = requestOf(has, names)
    switch (has.if_linked) {
      case 'repriced':
        return `the ${request} ${has.ask === has.ask_after ? 'still' : 'now'} asks ${askWords(has.ask_after, linkMoney(r, has))}`
      case 'kept':
        return `the ${request} is kept as decided, and flagged`
      case 'unchanged':
        return `the ${request} doesn't change`
      case 'second':
        return `there are two ${request}s now, and one waits as a possible duplicate`
    }
  }
  if (requestSessions.length === 0) return 'its request is made once they enroll'
  return requestSessions.length === 1
    ? 'its request is made from its own figures'
    : 'its request is made, and needs its session settled'
}

/** The toolbar's words once linked (`request_session_cm_ids`; `has`: the request the person already had). */
export const linkedWords = (
  r: FormResponseOut,
  requestSessions: readonly number[],
  has: LinkRequestOut | null = null,
  names: SessionIndex = new Map()
): string =>
  `✓ Linked “${typedName(r)}”'s response: ${linkedRequestWords(r, requestSessions, has, names)}`

// ── the grid: Form intake rows and the responses no person holds ───────────────────────────────

export type GridSegment = IntakeSegment | 'link'

/** Form intake's four segments (mock v2 step 5): Responses to link second, each title the mock's. */
export const GRID_SEGMENTS: ReadonlyArray<{
  readonly value: GridSegment
  readonly label: string
  readonly title: string
}> = [
  {
    value: 'look',
    label: 'Needs a look',
    title:
      'Needs a look: CampMinder aid on no request, an enrollment no request holds, a session that is unclear, or an adult aid form response deleted in Google or no longer linked, or a second one sent after a decision (flagged, not applied).',
  },
  {
    value: 'link',
    label: 'Responses to link',
    title:
      'Responses to link: adult aid form responses the dashboard could not attach to one person on its own. Suggested (a weak match), Registered elsewhere (another weekend) and Not registered (no registration this season yet, checked every hour). Link… or Ignore… each.',
  },
  {
    value: 'reg',
    label: 'Registration ask only',
    title:
      "People who asked for aid when registering, with no aid form for that kind of program (At Camp, B*Mitzvah, Family Camp or Adult Weekends): a follow-up list. An adult aid form response counts as that adult's form.",
  },
  {
    value: 'all',
    label: 'All forms',
    title:
      'Every camper and adult on an aid form, an adult aid form or a registration ask this season, plus enrolled campers in applicant households. Ignored responses show here, with the reason.',
  },
]

/** `?show=`, Responses to link (`link`) included; its absence is the default segment. */
export function readGridSegment(raw: string | null, closed = false): GridSegment {
  return raw === 'link' ? 'link' : readSegment(raw, closed)
}

/** One adult aid form on a person's row: the response, and what came of it after a decision (GF-4). */
export interface RowForm {
  /** The response a request is priced from, when a later one was flagged. */
  readonly response: FormResponseOut
  /** A second response after a decision, flagged and not applied: it replaced this one. */
  readonly flagged: FormResponseOut | null
  /** The open form change of the request decided on this response. */
  readonly change: FormChangeOut | null
}

export type IntakeGridRow =
  | {
      readonly kind: 'row'
      readonly key: string
      readonly row: FormIntakeRowOut
      /** The adult's aid forms, the newest first: one per weekend they sent one for. Empty on every other row. */
      readonly forms: readonly RowForm[]
    }
  | { readonly kind: 'response'; readonly key: string; readonly response: FormResponseOut }

/** A response no person holds sorts by how near it is to a request (mock v2 step 15). */
const RESPONSE_ORDER: Readonly<Record<string, number>> = {
  suggested: 0,
  registered_elsewhere: 1,
  not_registered: 2,
  unmatched: 2,
}

/** Two responses from one person for one weekend, as the hourly read groups them (a weekend not read: its words). */
const sameWeekend = (a: FormResponseOut, b: FormResponseOut) =>
  weekendOf(a) === weekendOf(b) &&
  (weekendOf(a) !== 0 ||
    (a.program_choice ?? '').trim().toLowerCase() === (b.program_choice ?? '').trim().toLowerCase())

/**
 * A person's adult aid forms, the newest first (`linked` is in the read's order): one per weekend, as the server keys
 * a request per person and weekend. Both of one weekend show when neither replaced the other (a staff link stands).
 * One deleted in Google comes after the live ones, and only when its weekend has no live one or a flagged request
 * was decided on it.
 *
 * Each flagged request's change goes on the form that request was decided on. A newer response for the same weekend
 * then sits beside it, not as a form of its own: the figures drawn are the ones that price the request.
 */
function rowForms(
  row: FormIntakeRowOut,
  linked: readonly FormResponseOut[],
  responses: readonly FormResponseOut[]
): readonly RowForm[] {
  if (linked.length === 0) return []
  const changes = (row.became ?? [])
    .map((b) => b.form_change)
    .filter((c): c is FormChangeOut => c != null && c.reviewed !== true)
  const decidedOn = new Set(changes.map((c) => c.decided_response_id))
  const live = linked.filter((r) => r.form_status !== 'deleted')
  const deleted = linked.filter((r) => r.form_status === 'deleted')
  const kept = deleted.filter(
    (r, i) =>
      decidedOn.has(r.response_id) ||
      ![...live, ...deleted.slice(0, i)].some((other) => sameWeekend(other, r))
  )
  let forms = [...live, ...kept].map((response): RowForm => ({
    response,
    flagged: null,
    change: null,
  }))
  for (const change of changes) {
    const formOf = (id: string | undefined) =>
      id ? forms.find((f) => f.response.response_id === id) : undefined
    const flagsLater = change.kind === 'changed_after_decision'
    // A read without the decided response falls back to the newest one that a form on the row replaced.
    const decided =
      responses.find(
        (r) => change.decided_response_id && r.response_id === change.decided_response_id
      ) ??
      (flagsLater
        ? responses
            .filter((r) => r.match_status === 'superseded' && formOf(r.superseded_by) !== undefined)
            .sort((a, b) => (b.submitted_at ?? '').localeCompare(a.submitted_at ?? ''))[0]
        : undefined)
    const own = formOf(decided?.response_id)
    // Replaced, so on no row of its own, but still this person's. One staff linked to someone else is not.
    const replaced = own === undefined && decided?.match_status === 'superseded'
    // The hourly read leaves a deleted response's superseded_by alone, so it can name one replaced since: the later
    // response is then the live form for the same weekend.
    const later =
      decided === undefined || !flagsLater || (own === undefined && !replaced)
        ? undefined
        : ((replaced ? formOf(decided.superseded_by) : undefined) ??
          forms.find(
            (f) =>
              f !== own &&
              f.response.form_status !== 'deleted' &&
              sameWeekend(f.response, decided) &&
              (f.response.submitted_at ?? '') > (decided.submitted_at ?? '')
          ))
    if (decided !== undefined && later !== undefined)
      forms = forms
        .filter((f) => f !== own)
        .map((f) => (f === later ? { response: decided, flagged: later.response, change } : f))
    else if (decided !== undefined && replaced)
      forms = [...forms, { response: decided, flagged: null, change }]
    else {
      const on = own ?? (decided === undefined && forms.length === 1 ? forms[0] : undefined)
      forms = forms.map((f) => (f === on ? { ...f, change } : f))
    }
  }
  return forms
}

/**
 * The grid (mock v2 step 15): the responses to link first (Suggested, Registered elsewhere, Not registered), then each
 * Form intake row with its adult aid forms, then the ignored responses. A superseded response shows only in
 * its successor's Responses panel; a response whose row is not in the read stays a row of its own, never dropped.
 */
export function gridRows(
  rows: readonly FormIntakeRowOut[],
  responses: readonly FormResponseOut[]
): IntakeGridRow[] {
  const current = responses.filter((r) => r.match_status !== 'superseded')
  const keys = new Set(rows.map((r) => r.key))
  const held = (r: FormResponseOut) => keys.has(r.row_key ?? '')
  const onRow = new Map<string, FormResponseOut[]>()
  for (const r of current.filter(held)) {
    const key = r.row_key ?? ''
    onRow.set(key, [...(onRow.get(key) ?? []), r])
  }
  const loose = current
    .filter((r) => !held(r))
    .map((response): IntakeGridRow => ({
      kind: 'response',
      key: `response:${response.response_id}`,
      response,
    }))
  const rank = (r: IntakeGridRow) =>
    r.kind === 'response' ? (RESPONSE_ORDER[r.response.match_status] ?? 9) : 9
  const toLink = loose.filter((r) => rank(r) < 9).sort((a, b) => rank(a) - rank(b))
  return [
    ...toLink,
    ...rows.map((row): IntakeGridRow => ({
      kind: 'row',
      key: row.key,
      row,
      forms: rowForms(row, onRow.get(row.key) ?? [], responses),
    })),
    ...loose.filter((r) => rank(r) === 9),
  ]
}

export function inGridSegment(r: IntakeGridRow, segment: GridSegment): boolean {
  if (r.kind === 'response')
    return segment === 'all' || (segment === 'link' && r.response.to_link === true)
  return segment === 'link' ? false : inSegment(r.row, segment)
}

/** Season's chip (`?cmaid=1`) narrows to rows with CampMinder aid on no request: no response row has any. */
export const inGridChip = (r: IntakeGridRow, cmaidOnly: boolean) =>
  r.kind === 'row' ? inChip(r.row, cmaidOnly) : !cmaidOnly

export function gridCounts(
  rows: readonly IntakeGridRow[],
  cmaidOnly: boolean
): Record<GridSegment, number> {
  const chipped = rows.filter((r) => inGridChip(r, cmaidOnly))
  const n = (s: GridSegment) => chipped.filter((r) => inGridSegment(r, s)).length
  return { look: n('look'), link: n('link'), reg: n('reg'), all: chipped.length }
}

/** CampMinder aid on no request, for the footer: a response row has none. */
export const gridAmberAid = (r: IntakeGridRow) => (r.kind === 'row' ? amberAid(r.row) : 0)

/** The footer: rows and families, a response no person holds counted as a family of its own. */
export function gridFooterWords(rows: readonly IntakeGridRow[]): string {
  const families = new Set(
    rows.map((r) =>
      r.kind === 'row' && r.row.household_cm_id > 0 ? `h${String(r.row.household_cm_id)}` : r.key
    )
  ).size
  return `${String(rows.length)} ${rows.length === 1 ? 'row' : 'rows'} · ${String(families)} ${families === 1 ? 'family' : 'families'}`
}
