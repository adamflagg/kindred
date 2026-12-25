/**
 * Form intake B3 (owner 2026-12-08: "this is too much lingo. contemplate what the registrar actually needs to know to do his job
 * for each type of scenario"; "lgtm" on B3): On the aid form, Sessions and What to do. Sessions states only facts, one
 * line per session: the CampMinder registration (`RegStatusMark`), the session, and whether it has a request. What to
 * do is one plain sentence per thing to do, for every Needs a look reason, in the registrar's words. Pure.
 */
import { formatMoney } from '../../../kit/money'
import { aidCellShortName } from '../sessions/sessionShort'
import { programLabel } from '../requests/programLabel'
import type { RegStatus } from '../../../kit/regStatus'
import { regStatusOf } from '../../../kit/regStatus'
import { cannotLink, weekendUnread } from './adultFormModel'
import type { BecameOut, FormIntakeRowOut, FormResponseOut } from './intakeTypes'
import {
  addedByWords,
  campDayOf,
  fullName,
  INTAKE_WORDS,
  namedSession,
  shortName,
  tinyName,
  wordsOr,
  type SessionIndex,
} from './intakeModel'

// ── On the aid form ──────────────────────────────────────────────────────────────────────────────

export interface OnFormLine {
  readonly text: string
  readonly muted: boolean
}

/**
 * What the row's own aid form asks for, one line per answer: "Session 2 · $3,000". Per-camper filing (owner 2026-12-09,
 * "each child needs their own form"): "Not on the form" says, per kind of program, that no form of the row's own covers
 * it (a sibling's never does), and a registration-ask-only row keeps the amount entered at registration as its signal,
 * whatever else the household filed.
 */
export function onFormLines(
  row: FormIntakeRowOut,
  names: SessionIndex,
  programs: Readonly<Record<string, string>> = {}
): OnFormLine[] {
  const answers = row.answers ?? []
  const reg = row.registration_ask ?? null
  const entered: OnFormLine[] =
    reg === null
      ? []
      : [
          {
            text: `${formatMoney(reg.amount)} entered at registration${reg.on ? ` (${campDayOf(reg.on)})` : ''}`,
            muted: true,
          },
        ]
  // A household that filed nothing: the follow-up list keeps what the family entered, as nothing else on the row says it.
  if (answers.length === 0 && !row.filed) return [{ text: 'No aid form', muted: true }, ...entered]
  const out: OnFormLine[] = answers.map((a) => {
    const named = a.named_session_cm_id ?? 0
    const session = names.get(named)
    // The adult aid form's weekend in its cell form, no subtitle ("Family Camp 4"), as adult aid form mock v2 drew it.
    const what =
      a.form_source === 'google_form' && session !== undefined
        ? aidCellShortName(session.name, session.session_type)
        : named > 0
          ? shortName(named, names)
          : a.option_text
    return { text: `${what} · ${formatMoney(a.ask)}`, muted: false }
  })
  const missing = row.not_on_form_programs ?? []
  // Family Camp is the family's (owner 2026-12-09, "reword the family's form piece"): a Family Camp camper whose
  // household filed it is on the family's form, and only a kind no form of their own covers is "Not on the form".
  if (answers.length === 0 && row.on_family_form === true)
    out.push({ text: "On the family's form", muted: true })
  else if (answers.length === 0) out.push({ text: 'Not on the form', muted: true })
  if ((answers.length > 0 || row.on_family_form === true) && missing.length > 0)
    out.push({
      text: `Not on the form: ${andList(missing.map((k) => programLabel(programs, k)))}`,
      muted: true,
    })
  if (row.registration_only) out.push(...entered)
  return out
}

// ── Sessions ─────────────────────────────────────────────────────────────────────────────────────

export interface SessionLine {
  readonly session_cm_id: number
  readonly mark: RegStatus
  /** The session's tiny form (kit/sessionShort.ts). */
  readonly name: string
  /** B4: 'family' is a camper's Family Camp weekend the household's request is on (ruling 6); 'cancelled' a request
   * CampMinder cancelled that still needs its reason. */
  readonly request: 'request' | 'none' | 'unclear' | 'family' | 'cancelled'
  /** The request standing on the session (or the unclear one that could be it), '' for none (B4's chips open it). */
  readonly requestId: string
  /** A request made from the registration amount: its amount now (a correction included), else as made. */
  readonly amount: number | null
  /** A request status that is not active, in words ("duplicate pending"); never "active". */
  readonly note: string | null
  /** Amber for a note that needs staff ("no fee yet"), else muted. */
  readonly noteAmber: boolean
  /** The whole line in words: the full name, where the camper stands, and the request. */
  readonly title: string
}

/** Requests that stand on a session, best first: active, then the waiting and finished ones staff can still see. */
const STANDS: ReadonlyArray<BecameOut['status']> = [
  'active',
  'duplicate_pending',
  'closed',
  'cancelled',
]
const NOTE: Partial<Record<BecameOut['status'], string>> = {
  duplicate_pending: 'duplicate pending',
  closed: 'closed',
  cancelled: 'cancelled',
}
const LEFT_WORDS: Readonly<Record<string, string>> = {
  waitlisted: 'waitlisted in CampMinder',
  cancelled: 'cancelled in CampMinder',
  withdrawn: 'withdrawn in CampMinder',
  dismissed: 'dismissed in CampMinder',
  other: 'no longer enrolled',
  not_registered: 'no longer registered',
}

function standing(row: FormIntakeRowOut, sid: number): BecameOut | undefined {
  const on = (row.became ?? []).filter((b) => b.session_cm_id === sid)
  for (const status of STANDS) {
    const found = on.find((b) => b.status === status)
    if (found) return found
  }
  return undefined
}

/** A request with no session yet that could be this one: waiting (Session unclear), or Closed with its season. */
const unclearOn = (row: FormIntakeRowOut, sid: number): BecameOut | undefined =>
  (row.became ?? []).find(
    (b) =>
      b.session_cm_id === 0 &&
      (b.status === 'session_unclear' || b.status === 'closed') &&
      (b.candidate_session_cm_ids ?? []).includes(sid)
  )

// Its amount now (B4 mock: after Update Amount… the line reads the new amount), else the amount it was made from.
const fromRegistration = (b: BecameOut): number | null =>
  b.origin === 'registration_ask' ? (b.current_ask ?? b.ask) : null

/**
 * One line per session: every enrolled session, then a session the row left that a request still stands on (B3: a
 * cancelled session shows only when there is something to do about it; B4: a waitlisted one never does, its request
 * stays), in the season's order.
 */
export function sessionLines(row: FormIntakeRowOut, names: SessionIndex): SessionLine[] {
  const order = [...names.keys()]
  const at = (sid: number) => {
    const i = order.indexOf(sid)
    return i < 0 ? order.length : i
  }
  const left = new Map((row.left_sessions ?? []).map((l) => [l.session_cm_id, l]))
  const ids = [...new Set([...(row.enrolled_session_cm_ids ?? []), ...left.keys()])].sort(
    (a, b) => at(a) - at(b)
  )
  return ids.map((sid): SessionLine => {
    const gone = left.get(sid)
    const mark: RegStatus = gone === undefined ? 'enrolled' : regStatusOf(gone.status)
    const b = standing(row, sid)
    const unclear = b === undefined ? unclearOn(row, sid) : undefined
    const family = (row.family_request_session_cm_ids ?? []).includes(sid)
    const request: SessionLine['request'] =
      gone?.campminder_cancelled === true
        ? 'cancelled'
        : b !== undefined
          ? 'request'
          : unclear !== undefined
            ? 'unclear'
            : family
              ? 'family'
              : 'none'
    const amount = b === undefined ? null : fromRegistration(b)
    const priceless = b?.price_missing === true && b.status === 'active'
    const note =
      b !== undefined
        ? priceless
          ? 'no fee yet'
          : (NOTE[b.status] ?? null)
        : unclear?.status === 'closed'
          ? 'closed'
          : (row.gap_sessions ?? []).some((g) => g.session_cm_id === sid && g.reviewed === true)
            ? 'reviewed'
            : null
    const where =
      gone === undefined
        ? 'enrolled'
        : `${LEFT_WORDS[gone.status] ?? 'no longer enrolled'}${gone.on ? ` (${campDayOf(gone.on)})` : ''}`
    const what =
      request === 'cancelled'
        ? 'Its request counts as cancelled; it needs a reason.'
        : request === 'family'
          ? "The family's request is on it."
          : request === 'unclear'
            ? "A request that could be for this session or another: the form doesn't say which."
            : request === 'none'
              ? 'No request.'
              : gone !== undefined
                ? 'A request is still open on it.'
                : amount !== null
                  ? `A request, from the ${formatMoney(amount)} entered at registration.`
                  : b?.origin === 'added'
                    ? `${addedByWords(b, INTAKE_WORDS)}.`
                    : `A request${note === null ? '' : `, ${note}`}.`
    const price = priceless
      ? ' No fee yet: the program has no rates or tuition entered for the season, so the request waits for them.'
      : ''
    return {
      session_cm_id: sid,
      requestId: b?.request_id ?? unclear?.request_id ?? '',
      mark,
      name: tinyName(namedSession(row, sid), names),
      request,
      amount,
      note,
      noteAmber: priceless,
      title: `${fullName(namedSession(row, sid), names)}: ${where}. ${what}${price}`,
    }
  })
}

// ── What to do ───────────────────────────────────────────────────────────────────────────────────

/**
 * A sentence's words, with the amounts staff act on in bold (the mock's <b>), and B4's "Open household ›" link after
 * a sentence that sends staff to the household page (drawn with a space before it; the text leaves it out).
 */
export type TodoPart = string | { readonly bold: string } | { readonly household: string }

/** The link's words (B4 ruling 5). */
export const OPEN_HOUSEHOLD = 'Open household ›'

/** Words B3 took out of the page's staff text (owner: "too much lingo"). */
export const JARGON: readonly string[] = ['reg. ask', 'became', 'covers', 'bucket', 'status 2']

/**
 * Every Needs a look reason's sentence, for the PR body and the guide: the general form. A row's own sentence names its
 * camper, sessions and amounts (`todoParts`).
 */
export const REASON_TODO: Readonly<Record<string, string>> = {
  registration_ask_unreviewed:
    'New request from the amount entered at registration. Check it. (Two or more sessions: "New TWR request from …". A Family Camp family: "New FC6 request: both kids entered $1,200 at registration. Check it.")',
  registration_ask_changed:
    'The family has since changed that to $X (date). Update the request if needed. (Already reviewed: "The family changed the amount entered at registration to $X (date). This request is $Y: update it if needed.")',
  enrolled_no_request:
    "<Camper> is in S4, but the aid form doesn't list it. Add a request if the family wants aid for it.",
  registration_ask_ambiguous:
    "The family entered $X at registration, but <camper> is in Taste 1 and FC3, so we can't tell which it's for. Add the request to the right one.",
  family_asks_differ:
    'The kids entered different amounts for FC6 at registration ($1,200 and $800). Add one request with the right amount.',
  registration_ask_unattributed:
    "The family entered $X at registration, but not when <camper> signed up for S4, so we can't tell it's for S4. Add a request if it is.",
  ask_predates_registration:
    'The family entered $X at registration before <camper> signed up for S4, so it was for another session. Add a request if they want aid for S4 too.',
  session_unclear:
    'The aid form doesn\'t say which session, and <camper> is in S2 and S3. Pick the right one. (An adult aid form that names another weekend: "The aid form asks for S4, but …".)',
  campminder_aid:
    'CampMinder shows $X of aid on S4 with no request behind it. Add a request for S4 so it counts.',
  request_left_session:
    '<Camper> is no longer registered for S3, but its request is still open: cancel it.',
  cancelled_no_reason: `<Camper> cancelled TWR in CampMinder (Nov 2), so its request counts as cancelled. Give the reason. ${OPEN_HOUSEHOLD}`,
  form_changed_after_decision:
    'The family sent the adult aid form again after the decision, with different answers. The request still uses the first one. Compare them, update the request if needed, then Mark Reviewed.',
  form_response_deleted:
    'The adult aid form that made this request was deleted in Google. The request still uses it. Check with the family, then Mark Reviewed.',
  form_response_unlinked:
    'The adult aid form this request was decided on is no longer linked to <camper>: it was ignored, or linked to someone else. The request still uses it. Check it, then Mark Reviewed.',
  form_choice_unclear:
    "The adult aid form's weekend choice doesn't match one weekend. Find out which weekend they mean, then add the request for it.",
  form_pull_refused:
    'Shown once, as the band above the list: Google sent back an incomplete list, so some aid forms may be missing here. The dashboard tries again every hour.',
}

/** "A", "A and B", "A, B and C". */
function andList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}

const firstName = (row: FormIntakeRowOut): string =>
  wordsOr(row.camper_name, '').split(' ')[0] ?? ''
const isFamily = (row: FormIntakeRowOut) => row.person_cm_id === 0
/** Who the sentence is about: the camper's first name, or "the family" on a household row. */
const who = (row: FormIntakeRowOut, start: boolean) => {
  const name = isFamily(row) ? '' : firstName(row)
  if (name !== '') return name
  return start ? 'The family' : 'the family'
}

const LEFT_VERB: Readonly<Record<string, string>> = {
  cancelled: 'cancelled',
  withdrawn: 'withdrew from',
  dismissed: 'was dismissed from',
}
/** What CampMinder recorded, for a request it cancelled (B4 ruling 5). */
const CAMPMINDER_VERB: Readonly<Record<string, string>> = { withdrawn: 'withdrew from' }

const LIVE: ReadonlySet<BecameOut['status']> = new Set([
  'active',
  'session_unclear',
  'duplicate_pending',
])

/**
 * The sessions the adult's other requests hold: settling a request there would be refused. A cancelled one still holds
 * its session on the server. Read for an adult aid form's request only: other requests keep all their choices.
 */
const heldByOthers = (row: FormIntakeRowOut, b: BecameOut): ReadonlySet<number> =>
  new Set(
    b.form_source !== 'google_form'
      ? []
      : (row.became ?? [])
          .filter(
            (o) =>
              o.request_id !== b.request_id &&
              o.session_cm_id > 0 &&
              (o.status === 'active' || o.status === 'cancelled')
          )
          .map((o) => o.session_cm_id)
  )

/** What Settle Session… offers a request with no session: its choices, less those `heldByOthers` names. */
export function freeChoices(row: FormIntakeRowOut, b: BecameOut): number[] {
  if (b.status !== 'session_unclear') return []
  const held = heldByOthers(row, b)
  return (b.candidate_session_cm_ids ?? []).filter((id) => !held.has(id))
}

/**
 * The row's What to do: a sentence per thing to do, in the order staff would do them. Empty when there is nothing to
 * do (a row on another tab, a reviewed row kept in view, a closed season).
 */
export function todoParts(
  row: FormIntakeRowOut,
  names: SessionIndex,
  programs: Readonly<Record<string, string>> = {},
  closed = false
): TodoPart[] {
  void programs
  if (closed) return []
  const out: TodoPart[] = []
  const say = (...parts: TodoPart[]) => {
    if (out.length > 0) out.push(' ')
    out.push(...parts)
  }
  const reasons = new Set(row.look_reasons ?? [])
  const lines = sessionLines(row, names)
  const tiny = (sid: number) => tinyName(sid, names)
  const money = formatMoney

  // A request still open on a session the camper left.
  const left = row.left_sessions ?? []
  for (const l of left) {
    const when = l.on ? ` (${campDayOf(l.on)})` : ''
    if (l.campminder_cancelled === true) {
      // B4 ruling 5: CampMinder's cancellation already counts; what is left is its reason, given in place.
      say(
        `${who(row, true)} ${CAMPMINDER_VERB[l.status] ?? 'cancelled'} ${tiny(l.session_cm_id)} in CampMinder${when}, so its request counts as cancelled. Give the reason.`
      )
      out.push({ household: OPEN_HOUSEHOLD })
      continue
    }
    const verb = LEFT_VERB[l.status]
    say(
      l.status === 'not_registered'
        ? `${who(row, true)} is no longer registered for ${tiny(l.session_cm_id)}${when}, but its request is still open: cancel it.`
        : verb === undefined
          ? `${who(row, true)} is no longer enrolled in ${tiny(l.session_cm_id)}${when}, but its request is still open: cancel it.`
          : `${who(row, true)} ${verb} ${tiny(l.session_cm_id)}${when} but its request is still open: cancel it.`
    )
  }

  // New requests made from the amount entered at registration, and amounts changed since.
  const ruleMade = (row.became ?? []).filter(
    (b) => b.origin === 'registration_ask' && LIVE.has(b.status) && (b.addition_id ?? '') !== ''
  )
  for (const b of ruleMade) {
    const fresh = b.reviewed !== true && reasons.has('registration_ask_unreviewed')
    const change = b.ask_changed && !b.ask_changed.reviewed ? b.ask_changed : null
    if (!fresh && (change === null || !reasons.has('registration_ask_changed'))) continue
    const named = lines.length > 1 ? `${tiny(b.session_cm_id)} ` : ''
    // A new request on a session the camper has since left: the "cancel it" sentence above already covers it.
    if (fresh && left.some((l) => l.session_cm_id === b.session_cm_id)) continue
    if (fresh) {
      const kids = isFamily(row)
        ? (
            (row.family_asks ?? []).find((f) => f.session_cm_id === b.session_cm_id)?.amounts ?? []
          ).filter((a) => a === b.ask).length
        : 0
      if (left.length > 0 && !isFamily(row))
        say(
          `${tiny(b.session_cm_id)} has its own new request, from the ${money(b.ask)} entered at registration.`
        )
      else if (kids >= 2)
        say(
          `New ${named}request: ${kids === 2 ? 'both kids' : `all ${String(kids)} kids`} entered ${money(b.ask)} at registration.`
        )
      else say(`New ${named}request from the ${money(b.ask)} entered at registration.`)
      if (change !== null)
        say(
          'The family has since changed that to ',
          { bold: money(change.amount) },
          ` (${campDayOf(change.changed_on)}). Update the request if needed.`
        )
      else if (left.length === 0 || isFamily(row)) out.push(' Check it.')
    } else if (change !== null) {
      say(
        'The family changed the amount entered at registration to ',
        { bold: money(change.amount) },
        // Ruling 7: the request's amount now, a correction included.
        ` (${campDayOf(change.changed_on)}). This ${named}request is ${money(change.request_ask ?? b.ask)}: update it if needed.`
      )
    }
  }

  // A request with no session, whose choices staff pick from.
  if (reasons.has('session_unclear'))
    for (const b of row.became ?? []) {
      const could = b.candidate_session_cm_ids ?? []
      if (b.status !== 'session_unclear' || could.length === 0) continue
      const held = heldByOthers(row, b)
      // Not the weekends of the adult's other forms, which have their own requests.
      // An adult aid form can name a weekend its adult isn't in (someone linked from another one): it did say which.
      const named = [
        ...new Set(
          (row.answers ?? [])
            .filter((a) => a.form_source === 'google_form' && a.program_key === b.program_key)
            .map((a) => a.named_session_cm_id ?? 0)
            .filter((id) => !held.has(id))
        ),
      ]
      const free = freeChoices(row, b)
      const isIn = (start: boolean, ids: readonly number[]) =>
        `${who(row, start)} is in ${andList(ids.map(tiny))}`
      const asks = `The aid form asks for ${andList(named.map(tiny))}`
      // No form to speak for: the one it was decided on is no longer theirs, or is another request's too.
      if (free.length === 0) {
        const live = (row.became ?? []).some(
          (o) => o.status === 'active' && could.includes(o.session_cm_id)
        )
        const kind = live ? '' : 'cancelled '
        const speaks = named.length > 0 && !named.includes(0)
        say(
          `${speaks ? `${asks}, but ${isIn(false, could)}` : isIn(true, could)}, which already ${could.length > 1 ? `have ${kind}requests` : `has a ${kind}request`}. Decide which one stands.`
        )
        out.push({ household: OPEN_HOUSEHOLD })
      } else if (b.form_source !== 'google_form' || named.includes(0))
        say(`The aid form doesn't say which session, and ${isIn(false, free)}. Pick the right one.`)
      else if (named.length === 0)
        say(
          `${isIn(true, free)}. ${free.length > 1 ? 'Pick the right one' : 'Confirm the session'}.`
        )
      else if (named.some((id) => free.includes(id)))
        say(`${asks}, and ${isIn(false, free)}. Confirm the session.`)
      else say(`${asks}, but ${isIn(false, free)}. Pick the right one.`)
    }

  // CampMinder aid with no request behind it.
  if (reasons.has('campminder_aid'))
    for (const a of row.campminder_aid ?? []) {
      if (a.on_request) continue
      if (a.session_cm_id > 0)
        say(
          'CampMinder shows ',
          { bold: money(a.amount) },
          ` of aid on ${tiny(a.session_cm_id)} with no request behind it. Add a request for ${tiny(a.session_cm_id)} so it counts.`
        )
      else
        say(
          'CampMinder shows ',
          { bold: money(a.amount) },
          ' of aid with no request behind it, on no session we can tell. Add a request for the right session so it counts.'
        )
    }

  // Sessions with no request (only those CampMinder aid doesn't already explain).
  const aidOn = new Set(
    reasons.has('campminder_aid')
      ? (row.campminder_aid ?? []).filter((a) => !a.on_request).map((a) => a.session_cm_id)
      : []
  )
  // A gap someone marked reviewed (owner 2026-12-08) is not said again until its facts change, and one no form of the
  // row's own covers needs no look (per camper, owner 2026-12-09).
  const gaps = (row.gap_sessions ?? [])
    .filter((g) => g.reviewed !== true && g.needs_look !== false)
    .map((g) => g.session_cm_id)
    .filter((sid) => !aidOn.has(sid))
  if (reasons.has('enrolled_no_request') && gaps.length > 0) {
    const where = andList(gaps.map(tiny))
    const reg = row.registration_ask ?? null
    const amount = reg === null ? null : money(reg.amount)
    switch (row.why_not) {
      case 'registration_ask_ambiguous': {
        if (row.why_not_detail === 'family_asks_differ') {
          const amounts = [
            ...new Set(
              (row.family_asks ?? [])
                .filter((f) => gaps.includes(f.session_cm_id))
                .flatMap((f) => f.amounts)
            ),
          ].sort((x, y) => y - x)
          if (amounts.length >= 2) {
            const bolds: TodoPart[] = []
            amounts.forEach((x, i) => {
              if (i > 0) bolds.push(i === amounts.length - 1 ? ' and ' : ', ')
              bolds.push({ bold: money(x) })
            })
            say(
              `The kids entered different amounts for ${where} at registration (`,
              ...bolds,
              '). Add one request with the right amount.'
            )
          } else
            say(
              `The kids' amounts for ${where} at registration don't agree. Add one request with the right amount.`
            )
        } else if (isFamily(row))
          say(
            `One of the kids entered an amount at registration but is in more than one session, so we can't tell it's for ${where}. Add a request if it is.`
          )
        else {
          // Every enrolled session with no request the amount could be for: a Family Camp weekend's gap sits on the
          // household row, so the camper's own gaps can name just one ("Noah is in Taste 1, so we can't tell which").
          const open = new Set([
            ...gaps,
            ...lines
              .filter((l) => l.mark === 'enrolled' && l.request === 'none')
              .map((l) => l.session_cm_id),
          ])
          const could = andList(lines.filter((l) => open.has(l.session_cm_id)).map((l) => l.name))
          say(
            'The family entered ',
            amount === null ? 'an amount' : { bold: amount },
            ` at registration, but ${who(row, false)} is in ${could === '' ? where : could}, so we can't tell which it's for. Add the request to the right one.`
          )
        }
        break
      }
      case 'registration_ask_unattributed':
        if (row.why_not_detail === 'ask_predates_registration')
          say(
            'The family entered ',
            amount === null ? 'an amount' : { bold: amount },
            ` at registration before ${who(row, false)} signed up for ${where}, so it was for another session. Add a request if they want aid for ${where} too.`
          )
        else
          say(
            'The family entered ',
            amount === null ? 'an amount' : { bold: amount },
            ` at registration, but not when ${who(row, false)} signed up for ${where}, so we can't tell it's for ${where}. Add a request if it is.`
          )
        break
      default:
        say(
          `${who(row, true)} is in ${where}, but the aid form doesn't list ${gaps.length === 1 ? 'it' : 'them'}.${amount === null ? '' : ` The family entered ${amount} at registration.`} Add a request if the family wants aid for ${gaps.length === 1 ? 'it' : 'them'}.`
        )
    }
  }

  // The adult aid form.
  if (reasons.has('form_changed_after_decision'))
    say(REASON_TODO['form_changed_after_decision'] ?? '')
  if (reasons.has('form_response_deleted')) say(REASON_TODO['form_response_deleted'] ?? '')
  if (reasons.has('form_response_unlinked'))
    say(
      `The adult aid form this request was decided on is no longer linked to ${who(row, false)}: it was ignored, or linked to someone else. The request still uses it. Check it, then Mark Reviewed.`
    )
  if (reasons.has('form_choice_unclear')) say(REASON_TODO['form_choice_unclear'] ?? '')
  return out
}

/** The sentence as text: the cell's title, the CSV and the search. */
export const todoText = (
  row: FormIntakeRowOut,
  names: SessionIndex,
  programs: Readonly<Record<string, string>> = {},
  closed = false
): string =>
  todoParts(row, names, programs, closed)
    .map((p) => (typeof p === 'string' ? p : 'bold' in p ? p.bold : ''))
    .join('')

/** What to do with an adult aid form response no person holds: Link… or Ignore…, in words. */
export function responseTodo(r: FormResponseOut, names: SessionIndex): string {
  const people = (r.candidates ?? []).map((c) => wordsOr(c.camper_name, 'someone'))
  switch (r.match_status) {
    case 'ignored':
      return ''
    case 'suggested':
      return `This adult aid form may be from ${people.join(' or ')}. Check the evidence, then Link it to the right person or Ignore it.`
    case 'registered_elsewhere': {
      const first = (r.candidates ?? [])[0]
      const chose = r.weekend_session_cm_id ? tinyName(r.weekend_session_cm_id, names) : 'a weekend'
      const is = first?.session_cm_ids?.[0]
        ? tinyName(first.session_cm_ids[0], names)
        : 'another weekend'
      return `This adult aid form chose ${chose}, but ${people[0] ?? 'the person it matches'} is registered for ${is}. Link it if it's them, or Ignore it.`
    }
    default:
      if (cannotLink(r))
        return "This adult aid form names no Family Camp or adult weekend, so it can't be linked. Ignore it, and ask them to send it again if they want aid."
      if (weekendUnread(r))
        return `This adult aid form's weekend couldn't be read, so it was not matched${people.length === 0 ? '' : `, but it may be from ${people.join(' or ')}`}. Link it to the right person or Ignore it.`
      return 'No one registered matches this adult aid form yet. The dashboard checks every hour: Link it if you know who it is, or Ignore it.'
  }
}
