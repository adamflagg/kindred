/**
 * What the Requests page says about a request and about who may be meant, worked out from what was read. Nothing here
 * saves or decides: a name that fits is offered, never approved by itself.
 */
import { formatShortDate, campDay } from '../../kit/dates'
import type { ChipTone } from '../../kit/chipLooks'
import type { SessionCamperPerson } from '../../hooks/useSessionCamperPersons'
import type { BunkRequestsResponse, PersonsResponse } from '../../types/pocketbase-types'
import { DECLINED_REASONS, formatReason } from '../../utils/dispositionColors'
import { formatGradeName, formatGradeOrdinal } from '../../utils/gradeUtils'
import { withoutQuotes } from '../../utils/nickname'
import { ageWord, requestTypeLabel } from '../../utils/requestTypeLabel'

export type Req = BunkRequestsResponse
export type Person = PersonsResponse | SessionCamperPerson

/** Everything the page's sentences are made from. */
export interface Book {
  readonly requests: readonly Req[]
  /** Everybody who is named in a request, here or not. */
  readonly people: ReadonlyMap<number, Person>
  /** The session's campers; undefined until they are read, so nobody is said to be missing before that. */
  readonly here: ReadonlyMap<number, SessionCamperPerson> | undefined
  /** Where somebody is who is not here ("Session 3"), by CampMinder id; '' = nowhere this summer. */
  readonly places: ReadonlyMap<number, string>
  /** Last summer's cabin, the same text for two who shared it. */
  readonly cabins: ReadonlyMap<number, string>
  /** Who has a request from the family's form. */
  readonly wroteForm: ReadonlySet<number>
  readonly session: string
  readonly sessionId: number
}

export const WAITLIST = 'waitlist'

export function makeBook(read: Omit<Book, 'wroteForm'>): Book {
  const wroteForm = new Set(
    read.requests
      .filter((r) => sourcesOf(r).includes('bunk_request_form'))
      .map((r) => r.requester_id)
  )
  return { ...read, wroteForm }
}

// ── Names ────────────────────────────────────────────────────────────────
export const name = (p: Person | undefined) => (p ? `${p.first_name} ${p.last_name}`.trim() : '')
/** A camper by name, or by number while the name is not read. */
export const nameOf = (id: number, book: Book) => name(book.people.get(id)) || `#${String(id)}`
export const gradeOf = (p: Person | undefined) =>
  p ? (formatGradeName(p.grade_name, 'short') ?? formatGradeOrdinal(p.grade)) : ''
/** The name without the list number in front of it ("2. Felix"). */
export const bare = (written: string | undefined) =>
  (written ?? '').replace(/^\s*\d+\s*(?:[.):-]\s*|\s)/, '').trim()
/** Letters only, without accents. */
const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/ø/g, 'o')
    .normalize('NFD')
    .replace(/[^a-z]/g, '')

// ── A request ────────────────────────────────────────────────────────────
export const isFriend = (r: Req) => r.request_type === 'bunk_with'
export const isApart = (r: Req) => r.request_type === 'not_bunk_with'
export const isAge = (r: Req) => r.request_type === 'age_preference'
const counts = (r: Req) => r.status !== 'declined'
/** Kindred knows which camper is meant. A name nobody was found for is kept under a number below 0. */
export const isKnown = (r: Req) => r.requestee_id > 0

/** Who or what it asks for, as every list writes it. */
export function target(r: Req, book: Book): string {
  if (isAge(r)) return ageWord(r.age_preference_target)
  if (isKnown(r)) return nameOf(r.requestee_id, book)
  const said = bare(r.requested_person_name)
  return said ? `“${said}”` : 'Nobody named'
}

/** The answers it came from: one, or those joined in it. */
export function sourcesOf(r: Req): string[] {
  const joined = Array.isArray(r.source_fields) ? (r.source_fields as string[]) : []
  return joined.length > 0 ? joined : [r.source_field]
}

/** It stands for more than one answer, so it can be split. */
export function isJoined(r: Req): boolean {
  const from = (r.metadata as { merged_from?: unknown } | null)?.merged_from
  return sourcesOf(r).length > 1 || (Array.isArray(from) && from.length > 0)
}

/** The family's form, what it told us later and staff's own field come first; notes are advice. */
const FIRST = ['bunk_request_form', 'staff_not_bunk_with', 'manual']
const isNote = (r: Req) => !sourcesOf(r).some((f) => FIRST.includes(f) || f === 'socialize_with')
/** It counts before the rest. The age checkbox does too when it is all the family said. */
export const isFirst = (r: Req, book: Book) =>
  sourcesOf(r).some((f) => FIRST.includes(f)) || (!isNote(r) && !book.wroteForm.has(r.requester_id))
/** The one grey word behind a name, where no heading says it. */
export const noteWord = (r: Req) => (isNote(r) ? 'note' : '')

/** The opposite request between the same two campers, whoever wrote it. */
export const opposite = (r: Req, book: Book) =>
  isAge(r) || !isKnown(r)
    ? []
    : book.requests.filter(
        (y) =>
          !isAge(y) &&
          y.request_type !== r.request_type &&
          ((y.requester_id === r.requester_id && y.requestee_id === r.requestee_id) ||
            (y.requester_id === r.requestee_id && y.requestee_id === r.requester_id))
      )

/**
 * The note on a request the nightly job declined because its camper changed session; it comes back by itself if they
 * return. A staff save takes the note off, so the request stays as staff left it. `SessionMoveKey` in
 * `pocketbase/bunk_requests/hooks.go`.
 */
export const SESSION_MOVE_KEY = 'before_session_move'
export const sessionMoveNote = (r: Req): unknown =>
  (r.metadata as Record<string, unknown> | null)?.[SESSION_MOVE_KEY]
/** Declined for now, not by staff: a Decline still does something, it stops the request from coming back. */
export const isSetAside = (r: Req) => r.status === 'declined' && !!sessionMoveNote(r)

// ── Who may be meant ─────────────────────────────────────────────────────
/** How many letters apart two words are. */
function lettersApart(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        (row[j] ?? 9) + 1,
        (next[j - 1] ?? 9) + 1,
        (row[j - 1] ?? 9) + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
    row = next
  }
  return row[b.length] ?? 9
}

const NOT_A_NAME = new Set(
  'the from and bunk bunkmate session last year her his for with not girl boy'.split(' ')
)
const MOST_FITS = 6

function firstNameFits(p: Person, words: string[]): boolean {
  const own = [p.first_name, p.preferred_name]
    .flatMap((n) => n.split(' '))
    .map(fold)
    .filter((n) => n.length > 1)
  return words.some((w) =>
    own.some(
      (n) =>
        n.startsWith(w) ||
        (n.length > 2 && w.startsWith(n) && w.length - n.length < 3) ||
        (w.length > 3 && lettersApart(n, w) < 2)
    )
  )
}
function lastNameFits(p: Person, words: string[]): boolean {
  const own = p.last_name
    .split(/[\s-]/)
    .map(fold)
    .filter((n) => n.length > 1)
  return words.some((w) =>
    own.some((n) => lettersApart(n, w) <= (w.length > 5 ? 2 : w.length > 2 ? 1 : 0))
  )
}

/** Closer than `lastNameFits`: here nothing else says who is meant. */
const lastNameIs = (p: Person, word: string) =>
  p.last_name.split(/[\s-]/).some((n) => lettersApart(fold(n), word) <= (word.length > 4 ? 1 : 0))

/**
 * The session's campers whose first or called name fits what was written, and their last name or its first letter where
 * one was given. A last name on its own is looked up as one when it is nobody's first name.
 */
export function fits(written: string, askerId: number, book: Book): SessionCamperPerson[] {
  const words = bare(written)
    .split(/[\s/]+/)
    .map(fold)
    .filter((w) => w && !NOT_A_NAME.has(w))
  const long = words.filter((w) => w.length > 1)
  if (long.length === 0 || !book.here) return []
  const pool = [...book.here.values()].filter((p) => p.cm_id !== askerId)
  const byFirst = pool.filter((p) => firstNameFits(p, long))
  const initial = words.length > 1 && words.at(-1)?.length === 1 ? words.at(-1) : undefined
  if (initial) {
    const both = byFirst.filter((p) => fold(p.last_name).startsWith(initial))
    if (both.length > 0) return both.slice(0, MOST_FITS)
  }
  // "Marchbanks" or "K. Marchbanks": only the last name is written out.
  const lead = words.length > 1 && words[0]?.length === 1 ? words[0] : ''
  if (long.length === 1 && (lead || byFirst.length === 0)) {
    const byLast = pool.filter(
      (p) => lastNameIs(p, long[0] ?? '') && fold(p.first_name).startsWith(lead)
    )
    if (byLast.length > 0) return byLast.slice(0, MOST_FITS)
  }
  if (long.length > 1) {
    const both = byFirst.filter((p) => lastNameFits(p, long.slice(1)))
    if (both.length > 0) return both.slice(0, MOST_FITS)
    // Another first name, but the same letter and the last name: "Kathy Marchbanks" for Cathryn is not found, Kathryn is.
    return pool
      .filter(
        (p) => lastNameFits(p, long.slice(1)) && fold(p.first_name).startsWith(long[0]?.[0] ?? '?')
      )
      .slice(0, 4)
  }
  return byFirst.slice(0, MOST_FITS)
}

export interface Clue {
  readonly text: string
  readonly tone: 'good' | 'plain' | 'bad'
}

const schoolOf = (p: Person) => p.normalized_school || p.school || ''

/** What speaks for and against one camper being the one who is meant. */
export function clues(asker: Person, p: Person, book: Book, apart = false): Clue[] {
  const out: Clue[] = []
  const between = book.requests.filter((r) => counts(r) && !isAge(r))
  const keptApart = between
    .filter(
      (r) =>
        isApart(r) &&
        ((r.requester_id === p.cm_id && r.requestee_id === asker.cm_id) ||
          (r.requester_id === asker.cm_id && r.requestee_id === p.cm_id))
    )
    .toSorted((a, b) => Number(isNote(a)) - Number(isNote(b)))[0]
  if (keptApart && !apart) {
    out.push({
      text: isNote(keptApart)
        ? 'a note says apart'
        : sourcesOf(keptApart).includes('staff_not_bunk_with')
          ? 'staff say apart'
          : `${book.people.get(keptApart.requester_id)?.first_name ?? 'The'}’s family says apart`,
      tone: 'plain',
    })
  }
  if (
    !apart &&
    between.some((r) => isFriend(r) && r.requester_id === p.cm_id && r.requestee_id === asker.cm_id)
  ) {
    out.push({ text: `asked for ${asker.first_name} too`, tone: 'good' })
  }
  const cabin = book.cabins.get(asker.cm_id)
  if (cabin && cabin === book.cabins.get(p.cm_id)) {
    out.push({ text: 'same cabin last summer', tone: 'good' })
  }
  if (schoolOf(asker) && schoolOf(asker) === schoolOf(p)) {
    out.push({ text: 'same school', tone: 'good' })
  }
  if (!apart) out.push(...inTheWay(asker, p, book))
  // Grade 0 is stored for "no grade" as well as for kindergarten (first_name_alone.py).
  const grades = p.grade && asker.grade ? Math.abs(p.grade - asker.grade) : 0
  if (grades > 1) out.push({ text: `${String(grades)} grades apart`, tone: 'bad' })
  const away = awayWords(p.cm_id, book)
  if (away) out.push({ text: away, tone: 'bad' })
  return out
}

/** Why the two could not share a cabin, whoever is meant. */
function inTheWay(asker: Person, p: Person, book: Book): Clue[] {
  const own = (id: number) => book.here?.get(id)?.session_cm_id
  const [hers, theirs] = [own(asker.cm_id), own(p.cm_id)]
  const allGender = (id: number | undefined) => id !== undefined && id !== book.sessionId
  if (hers !== undefined && theirs !== undefined && hers !== theirs) {
    return [
      {
        text: allGender(theirs) ? 'in an all-gender cabin' : 'not in an all-gender cabin',
        tone: 'bad',
      },
    ]
  }
  if (!allGender(hers) && p.gender && asker.gender && p.gender !== asker.gender) {
    return [
      {
        text: p.gender === 'M' ? 'a boy' : p.gender === 'F' ? 'a girl' : 'another gender',
        tone: 'bad',
      },
    ]
  }
  return []
}

/** "in Session 3", "on the waitlist", "not enrolled"; '' while it is not known, and for somebody who is here. */
export function awayWords(id: number, book: Book): string {
  if (!book.here || book.here.has(id)) return ''
  const place = book.places.get(id)
  if (place === undefined) return ''
  if (place === WAITLIST) return 'on the waitlist'
  return place ? `in ${place}` : 'not enrolled'
}

// ── The question one request asks ────────────────────────────────────────
export type Kind = 'who' | 'sure' | 'age' | 'changed'
export const KINDS: ReadonlyArray<{ value: Kind; label: string }> = [
  { value: 'who', label: 'Who is meant?' },
  { value: 'sure', label: 'The right camper?' },
  { value: 'age', label: 'Older or younger kids?' },
  { value: 'changed', label: 'Enrollment changed' },
]
export const kindOf = (r: Req): Kind =>
  isAge(r)
    ? 'age'
    : !isKnown(r)
      ? 'who'
      : ['target_waitlisted', 'enrollment_change'].includes(r.disposition_reason)
        ? 'changed'
        : 'sure'

export interface Choice {
  /** The key that picks it: "1", "2", … */
  readonly key: string
  readonly label: string
  readonly person?: Person
  readonly age?: 'older' | 'younger'
  readonly clues: readonly Clue[]
  /** The one that is clearly best: its button is green. */
  readonly strong: boolean
}
export interface Ask {
  readonly kind: Kind
  /** The few words at the end of a pending row; '' when there is nothing to say. */
  readonly short: string
  readonly choices: readonly Choice[]
}

const score = (c: Choice) =>
  c.clues.reduce((n, x) => n + (x.tone === 'good' ? 2 : x.tone === 'bad' ? -3 : 0), 0)

export function choiceOf(r: Req, p: Person, book: Book, key: string): Choice {
  const asker = book.people.get(r.requester_id)
  return {
    key,
    person: p,
    label: name(p),
    clues: asker ? clues(asker, p, book, isApart(r)) : [],
    strong: false,
  }
}

function inFewWords(bad: Clue): string {
  if (/^a (boy|girl)$/.test(bad.text)) return 'boy, girl'
  if (bad.text.endsWith('all-gender cabin')) return 'all-gender'
  return bad.text
    .replace('on the ', '')
    .replace(' apart', '')
    .replace(/^in Session /, 'in S')
}

export function ask(r: Req, book: Book): Ask {
  const kind = kindOf(r)
  if (kind === 'age') {
    const choices = (['older', 'younger'] as const).map((age, i) => ({
      key: String(i + 1),
      label: ageWord(age),
      age,
      clues: [],
      strong: r.age_preference_target === age,
    }))
    return { kind, short: '', choices }
  }
  if (kind === 'who') {
    const sorted = fits(r.requested_person_name || r.source_fragment, r.requester_id, book)
      .map((p) => choiceOf(r, p, book, ''))
      .toSorted((a, b) => score(b) - score(a) || a.label.localeCompare(b.label))
    const [best, second] = sorted
    const clear = best !== undefined && score(best) > 0 && (!second || score(best) > score(second))
    const choices = sorted.map((c, i) => ({ ...c, key: String(i + 1), strong: clear && i === 0 }))
    const n = choices.length
    return {
      kind,
      short: !book.here ? '' : n === 0 ? 'nobody' : n === 1 ? '1 fits' : `${String(n)} fit`,
      choices,
    }
  }
  const person = book.people.get(r.requestee_id)
  if (!person) return { kind, short: '', choices: [] }
  const one = choiceOf(r, person, book, '1')
  const bad = one.clues.find((c) => c.tone === 'bad')
  const short =
    kind === 'changed'
      ? r.disposition_reason === 'target_waitlisted'
        ? 'waitlist'
        : 'came back'
      : bad
        ? inFewWords(bad)
        : ''
  // Not in the session, and it is not known (yet) where else: nothing to recommend.
  const lost = !!book.here && !book.here.has(person.cm_id) && !book.places.has(person.cm_id)
  return { kind, short, choices: [{ ...one, strong: !bad && !lost }] }
}

/** The question in one sentence with the camper's full name; once it is settled, what was settled. */
export function titleOf(r: Req, asked: Ask, book: Book): string {
  const asker = nameOf(r.requester_id, book)
  const friend = target(r, book)
  const apart = isApart(r)
  if (r.status !== 'pending') {
    if (isAge(r)) return `${asker} wants ${friend.toLowerCase()}`
    return apart ? `Keep ${asker} apart from ${friend}` : `${asker} asked for ${friend}`
  }
  if (asked.kind === 'age') return `Does ${asker} want older or younger kids?`
  if (asked.kind === 'who') {
    const said = bare(r.requested_person_name) || r.source_fragment
    if (!said) return apart ? `Who should ${asker} be kept apart from?` : `Who does ${asker} mean?`
    const first = said.split(' ')[0] ?? ''
    const n = asked.choices.length
    if (n > 1 && asked.choices.every((c) => c.label.startsWith(first))) {
      return apart
        ? `Which ${first} should ${asker} be kept apart from?`
        : `Which ${first} does ${asker} mean?`
    }
    const says = apart
      ? `${asker} should be kept apart from “${said}”.`
      : `${asker} asked for “${said}”.`
    if (!book.here) return says
    if (n === 0) return `${says} Nobody in ${book.session} fits.`
    return `${says} ${n > 1 ? 'Who is it?' : `Is it ${asked.choices[0]?.label ?? ''}?`}`
  }
  if (asked.kind === 'changed') {
    const how =
      r.disposition_reason === 'target_waitlisted'
        ? 'who is on the waitlist'
        : 'who is enrolled again'
    return apart
      ? `Keep ${asker} apart from ${friend}, ${how}?`
      : `${asker} asked for ${friend}, ${how}`
  }
  const piece = bare(r.source_fragment)
  const wrote = piece && piece.length < 40 ? piece : bare(r.requested_person_name)
  if (!wrote || fold(wrote) === fold(friend) || changedBack(r)) {
    return apart
      ? `Keep ${asker} apart from ${friend}?`
      : `${asker} asked for ${friend}. The right camper?`
  }
  return apart
    ? `Keep ${asker} apart from “${wrote}”. Is that ${friend}?`
    : `${asker} asked for “${wrote}”. Is that ${friend}?`
}

// ── Where it stands, by whom and since when ──────────────────────────────
/** The day its status last changed (`StatusDayKey` in pocketbase/bunk_requests/hooks.go). */
export const statusDay = (r: Req) =>
  (r.metadata as { status_changed_at?: string } | null)?.status_changed_at ?? ''
/** It was settled once, and waits again. */
const changedBack = (r: Req) => r.status === 'pending' && statusDay(r) !== ''
export const shortDay = (moment: string) => formatShortDate(campDay(moment))

/** What the nightly jobs decline a request for even when staff had approved it (target_enrollment_reconcile.py). */
const ENROLLMENT_ENDED = new Set(['session_mismatch', 'target_not_attending'])
/** Why Kindred declined it, in the app's words with a small letter; '' when staff did, who need not say why. */
export function whyDeclined(r: Req): string {
  const reasons = r.staff_touched ? ENROLLMENT_ENDED : DECLINED_REASONS
  if (r.status !== 'declined' || !reasons.has(r.disposition_reason)) return ''
  const words = formatReason(r.disposition_reason)
  return words.charAt(0).toLowerCase() + words.slice(1)
}

export const STATUS_LABEL: Readonly<Record<string, string>> = {
  pending: 'Pending',
  resolved: 'Approved',
  declined: 'Declined',
}

export function stands(r: Req): { tone: ChipTone; label: string; words: string } {
  const label = STATUS_LABEL[r.status] ?? r.status
  const changed = statusDay(r)
  if (r.status === 'pending') {
    return {
      tone: 'amber',
      label,
      words: changed ? `again since ${shortDay(changed)}` : `since ${shortDay(r.created)}`,
    }
  }
  const typedIn = r.source_field === 'manual'
  const why = whyDeclined(r)
  const byStaff = !why && (r.staff_touched || typedIn)
  // A day staff settled it on before it was kept is not known: `updated` is the last save, whatever that was.
  const day = changed || (!r.staff_touched ? r.created : '')
  return {
    tone: r.status === 'declined' ? 'stone' : 'ok',
    label,
    words: `by ${byStaff ? 'staff' : 'Kindred'}${day && `, ${shortDay(day)}`}${why && `: ${why}`}`,
  }
}

const SAYS_NOTHING = /^direct (bunk|separation|bunk_with)?\s*request\.?$/i
const SURE = 0.95
/** Kindred's note when it says more than "Direct bunk request", and how sure it was of a guess staff have not settled. */
export function kindredSays(r: Req): { sure: string; note: string } | undefined {
  const written = r.parse_notes.trim()
  const note = SAYS_NOTHING.test(written) ? '' : written
  const guess =
    !r.staff_touched && r.confidence_score < SURE && (isKnown(r) || !!r.age_preference_target)
  const sure = guess ? `${String(Math.round(r.confidence_score * 100))}% sure` : ''
  return note || sure ? { sure, note } : undefined
}

// ── The lists ────────────────────────────────────────────────────────────
/** Every word typed starts a name of the camper or of the friend, so two names find a pair. */
export function isFound(typed: string, ...who: Array<Person | undefined>): boolean {
  const names = who.flatMap((p) =>
    p
      ? [p.first_name, p.last_name, p.preferred_name].flatMap((n) => [
          ...n.split(/[\s-]/).map(fold),
          fold(n),
        ])
      : []
  )
  return searchWords(typed).every((w) => names.some((n) => n.startsWith(w)))
}
const searchWords = (typed: string) =>
  withoutQuotes(typed)
    .split(/[\s,+&-]+/)
    .map(fold)
    .filter(Boolean)
/** Enough is typed to look for. */
export const isSearch = (typed: string) => searchWords(typed).join('').length > 1

const TYPE_ORDER = ['bunk_with', 'not_bunk_with', 'age_preference']
export function byGrade(a: Req, b: Req, book: Book): number {
  const [x, y] = [book.people.get(a.requester_id), book.people.get(b.requester_id)]
  return (
    (x?.grade ?? 99) - (y?.grade ?? 99) ||
    nameOf(a.requester_id, book).localeCompare(nameOf(b.requester_id, book)) ||
    a.requester_id - b.requester_id ||
    Number(isNote(a)) - Number(isNote(b)) ||
    TYPE_ORDER.indexOf(a.request_type) - TYPE_ORDER.indexOf(b.request_type) ||
    a.csv_position - b.csv_position ||
    a.id.localeCompare(b.id)
  )
}

/** "Desmond Fukunaga, apart from Theo": how Undo and the messages name a request. */
export const inWords = (r: Req, book: Book) =>
  `${nameOf(r.requester_id, book)}, ${requestTypeLabel(r.request_type).toLowerCase()}: ${target(r, book)}`
