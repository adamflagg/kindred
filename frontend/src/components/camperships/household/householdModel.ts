/**
 * The household page's words and figures (§6.3; D26, D32, D50–D52, D59, D77, D81, D127; slice 1
 * Decisions 18–22, 35). Pure: the components only draw them. Every figure is the server's; nothing
 * here adds money up except a per-share gap, to the cent.
 */
import type {
  ApiAidCancellation,
  ApiAidConfirmation,
  ApiAidConfirmationState,
  ApiAidExpected,
  ApiAidHouseholdCard,
  ApiAidHouseholdPage,
  ApiAidHouseholdRequest,
  ApiAidReceipt,
  ApiAidRound,
  ApiAidShareLine,
  ApiAidUnticked,
} from '../../../types/api-types'
import { aidCsvFilename } from '../export/csvName'
import { campDay, campDayTime, formatShortDate } from '../../../kit/dates'
import { camperLabel } from '../requests/cells'
import { CANCEL_REASON_OPTIONS } from '../editor/editor'
import type { PillTone } from '../../../kit/kitStyles'
import { formatExactMoney, formatMoney, moneyApart, moneyCsv, toCents } from '../../../kit/money'
import { codeWords } from '../requests/attention'
import { isLiveRequest, LIVE_REQUEST_STATUSES } from '../requests/gridEditor'
import { ROUND_STATUS_WORDS } from '../requests/stage'
import { matchFundWords, matchInCampminder, matchPartWords } from '../requests/matchWords'
import { CM_PENDING_WORD } from '../requests/views'
import { fixLink, UNRELEASABLE_CODES } from './holds'

const nonEmpty = (text: string) => text.trim() !== ''

// ── The band and the cards ──────────────────────────────────────────────────

/** "The Johnson Family / The Garcia Family": the server's names, no "family" added (#2924 shape 7). */
export function bandTitle(page: ApiAidHouseholdPage): string {
  const names = page.households.map((h) => h.family_name).filter(nonEmpty)
  return names.length > 0 ? names.join(' / ') : `Household ${String(page.household_cm_id)}`
}

/** The household whose details fold into the band: the page's only one. Several have a card each, below (D32). */
function bandCard(page: ApiAidHouseholdPage): ApiAidHouseholdCard | undefined {
  return page.households.length === 1 ? page.households[0] : undefined
}

const joined = (parts: readonly string[]): string | undefined => {
  const words = parts.filter(nonEmpty).join(' · ')
  return words === '' ? undefined : words
}

/** The band's first line, one household: its adults. */
export function bandPeople(page: ApiAidHouseholdPage): string | undefined {
  return joined(bandCard(page)?.adults ?? [])
}

/**
 * The band's next line. One household: how to reach it, with no household number (owner 2026-12-26; the address bar and
 * the request editor have it). Several: how many, and which one it was opened from.
 */
export function bandSubtitle(page: ApiAidHouseholdPage): string | undefined {
  if (page.households.length > 1) {
    return `${String(page.households.length)} households with a financial stake · opened from ${householdName(page, page.household_cm_id)}`
  }
  const card = bandCard(page)
  return card && joined([card.phone, card.city, card.county ?? ''])
}

/** CampMinder holds another figure than Posted, so Posted keeps its cents beside it: the gap then adds up on screen. */
export const isGapped = (state: { readonly status: string } | null | undefined): boolean =>
  state?.status === 'short' || state?.status === 'over'

/** "1 short $210" (D59's words; a state's gap is in CampMinder minus posted, so short is negative). */
export function stateWords(state: ApiAidConfirmationState): string {
  const n = String(state.count)
  switch (state.status) {
    case 'short':
      return `${n} short ${formatExactMoney(Math.abs(state.gap))}`
    case 'over':
      return `${n} over ${formatExactMoney(Math.abs(state.gap))}`
    case 'awaiting_sync':
      return `${n} ${CM_PENDING_WORD}`
    case 'not_in_campminder':
      return `${n} missing in CM`
    case 'confirmed':
      return `${n} confirmed`
    case 'reversed':
      return `${n} reversed`
  }
}

/**
 * Posted's label in the band: "posted · 1 short $210" (B2, D77), and the mock's "posted · ✓ confirmed"
 * once every state is confirmed (D19).
 */
export function postedLabel(states: readonly ApiAidConfirmationState[]): string {
  if (states.length === 0) return 'posted'
  if (states.every((state) => state.status === 'confirmed')) return 'posted · ✓ confirmed'
  return `posted · ${states.map(stateWords).join(' · ')}`
}

export interface CardPill {
  readonly tone: PillTone
  readonly text: string
}

const CARD_PILL_TONE = {
  confirmed: 'emerald',
  short: 'amber',
  over: 'amber',
  not_in_campminder: 'amber',
  awaiting_sync: 'muted',
  reversed: 'stone',
} as const satisfies Record<ApiAidConfirmationState['status'], PillTone>

/**
 * A household card's confirmation as the mock's pills (D14): "✓ confirmed", or "CampMinder shows $Z"
 * beside an amber "short $W" (D59's amber). A household with several posted requests counts them,
 * since one card can then carry two states. Nothing posted, nothing drawn.
 */
export function cardConfirmation(card: ApiAidHouseholdCard): {
  shows: string | null
  pills: CardPill[]
} {
  const states = card.money.states
  const several = states.reduce((sum, state) => sum + state.count, 0) > 1
  const gapped = states.some(isGapped)
  const inCampMinder = card.money.in_campminder
  return {
    shows:
      gapped && inCampMinder !== null ? `CampMinder shows ${formatExactMoney(inCampMinder)}` : null,
    pills: states.map((state) => {
      const words = stateWords(state)
      const counted = state.status === 'confirmed' ? `✓ ${words}` : words
      // stateWords leads with the count; one request on the card drops it ("short $210").
      const text = several ? counted : counted.replace(`${String(state.count)} `, '')
      return { tone: CARD_PILL_TONE[state.status], text }
    }),
  }
}

/** The card's second line (D15): "household 1000001 · Riverside, CA · Riverside County" (the county is the billing ZIP's). */
export function cardPlaceLine(card: ApiAidHouseholdCard): string {
  return [`household ${String(card.household_cm_id)}`, card.city, card.county ?? '']
    .filter(nonEmpty)
    .join(' · ')
}

/** The card's third line (D15): the first adult, phone and email; a missing field drops out. */
export function cardContactLine(card: ApiAidHouseholdCard): string {
  const first = card.adults[0]?.replace(/\s*\(.*\)\s*$/, '') ?? ''
  return [first, card.phone, ...card.emails].filter(nonEmpty).join(' · ')
}

/** A blank family name reads as missing here, the one place names come from (the server never sends one today). */
export function householdName(page: ApiAidHouseholdPage, householdCmId: number): string {
  const name = page.households.find((h) => h.household_cm_id === householdCmId)?.family_name
  return name !== undefined && nonEmpty(name) ? name : `Household ${String(householdCmId)}`
}

/** How the page names a household beside its chip (#3025): the server's label and its tie-break. */
export interface HouseholdLabel {
  /** The adults' names alone ("Liam & Olivia Becker"), else the mailing title. */
  readonly text: string
  /** "" unless another household on the page reads the same: then its city, else "#<cm id>". */
  readonly tiebreak: string
}

/**
 * A household's label (owner, 2026-10-05), wherever the page names households to tell them apart.
 * Null while the server sends none or a blank one (it defaults both fields to ""): each place then
 * keeps what it showed before #3025.
 */
export function labelOf(
  card: { label?: string | undefined; label_tiebreak?: string | undefined } | undefined
): HouseholdLabel | null {
  const text = card?.label?.trim() ?? ''
  return text === '' ? null : { text, tiebreak: card?.label_tiebreak?.trim() ?? '' }
}

export function householdLabel(
  page: ApiAidHouseholdPage,
  householdCmId: number
): HouseholdLabel | null {
  return labelOf(page.households.find((h) => h.household_cm_id === householdCmId))
}

/** A label as an <option>'s plain text: "Pat Garcia · Riverside, CA" (an option can't grey a part). */
export function labelWords(label: HouseholdLabel): string {
  return label.tiebreak === '' ? label.text : `${label.text} · ${label.tiebreak}`
}

/**
 * What a household CHIP says (O3): the short name, else the family name. `||`, not `??`: the server
 * defaults short_name to "" so `??` would never fall back. The band and sentences keep householdName.
 */
export function householdChipName(page: ApiAidHouseholdPage, householdCmId: number): string {
  const short = page.households.find((h) => h.household_cm_id === householdCmId)?.short_name
  return (short !== undefined && nonEmpty(short) ? short : '') || householdName(page, householdCmId)
}

export function householdChip(page: ApiAidHouseholdPage, householdCmId: number): number | null {
  return page.households.find((h) => h.household_cm_id === householdCmId)?.chip ?? null
}

export const multiHousehold = (page: ApiAidHouseholdPage): boolean => page.households.length > 1

const requestOf = (page: ApiAidHouseholdPage, requestId: string) =>
  page.requests.find((r) => r.row.request_id === requestId)

const firstName = (name: string) => name.split(' ')[0] ?? name

/** Which shares a household pays: "60% of Emma, all of Samuel" (household-totals.html). */
export function cardShares(card: ApiAidHouseholdCard, page: ApiAidHouseholdPage): string {
  return card.request_ids
    .map((requestId) => {
      const request = requestOf(page, requestId)
      if (request === undefined) return null
      const who =
        request.row.camper_name === ''
          ? 'the household request'
          : firstName(request.row.camper_name)
      const share = request.shares.find((s) => s.household_cm_id === card.household_cm_id)
      // A household with no payer-share line pays nothing: if it applied, say so and claim no share.
      // (The server already supplies an implied 100% line when a request has no shares at all.)
      if (share === undefined) {
        return request.row.household_cm_id === card.household_cm_id ? `applied for ${who}` : null
      }
      return share.share_pct === 100 ? `all of ${who}` : `${String(share.share_pct)}% of ${who}`
    })
    .filter((words): words is string => words !== null)
    .join(', ')
}

/** "applied by" on a request card, only when several households are on the page (D32). */
export function appliedBy(
  request: ApiAidHouseholdRequest,
  page: ApiAidHouseholdPage
): { chip: number; name: string } | null {
  if (!multiHousehold(page)) return null
  const id = request.row.household_cm_id
  return { chip: householdChip(page, id) ?? 0, name: householdChipName(page, id) }
}

/**
 * The cost in a card's header. O6 (ruled 10-04 late, a number's meaning): a cancelled request still
 * shows the session's price, though the server leaves the row's cost out (it is excluded from the
 * band's totals, which keep "—"). The price is the one its receipt priced it at, the figure the
 * sentence already says ("of $3,600"). Nothing else borrows a cost.
 */
export function cardCost(request: ApiAidHouseholdRequest): number | null {
  if (request.row.cost !== null) return request.row.cost
  if (request.row.cancellation === null) return null
  const step = latestReceipt(request)?.trace.find((s) => s.key === 'cost')
  const value = step === undefined || step.value === null ? NaN : Number(step.value)
  return Number.isFinite(value) ? value : null
}

/** A card's name: the camper, or for a household-level request the household's label, as Requests reads it. */
export function camperOf(request: ApiAidHouseholdRequest): string {
  return camperLabel(request.row)
}

/** "Ada", "Ada and Ben", "Ada, Ben and Cy": a list in words (the campers in one slot, the forms, the answers). */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`
}

type RequestHold = ApiAidHouseholdRequest['row']['holds'][number]

/** One banner: a hold and the requests it covers (one, unless the problem is shared). */
export interface HoldGroup {
  /** Stable across a refetch: the first member's request, the code, and which of its code's holds. */
  key: string
  hold: RequestHold
  requests: ApiAidHouseholdRequest[]
  /** What exactly is wrong, beside the server's message (the forms' figures); null for none. */
  detail: string | null
  /** The forms-disagree banner (NOD-FD-1 = B): whether an income answer is still open; null on every other banner. */
  forms: { incomeOpen: boolean } | null
}

/** A banner's detail for one request's hold: null for none. */
export type HoldDetail = (request: ApiAidHouseholdRequest, hold: RequestHold) => string | null

const NO_DETAIL: HoldDetail = () => null

/**
 * The forms disagreeing (NOD-FD-1 = B, owner 12-08): the income conflict and the other-answer
 * conflict are one household problem, so every request holding either is one banner per household.
 */
export const FORMS_CODES: ReadonlySet<string> = new Set([
  'household_income_conflict',
  'household_answer_conflict',
])

/** Never grouped: the manual hold is lifted per request, a revived duplicate links to its own twin. */
const NEVER_GROUPED = new Set(['manual_hold', 'duplicate_survivor_withdrawn'])

/**
 * A hold whose banner actions do not depend on which camper it sits on: nothing to release (an
 * unreleasable code, or a warn) and no fix link into one request's card.
 */
function isShared(hold: RequestHold): boolean {
  if (NEVER_GROUPED.has(hold.code)) return false
  if (!UNRELEASABLE_CODES.has(hold.code) && hold.severity === 'hold') return false
  const link = fixLink(hold.code, '')
  return !link?.href.startsWith('#request-')
}

/**
 * The page's hold banners: one per (request × hold), except that a shared problem (`isShared`) with
 * the same code, message, severity and detail on several requests is one banner naming them all (two
 * households' different disagreements stay two), and the forms disagreeing is one banner per
 * household whatever its codes (`FORMS_CODES`). A group sits where its first member would have been.
 */
export function groupHolds(
  requests: readonly ApiAidHouseholdRequest[],
  detailOf: HoldDetail = NO_DETAIL
): HoldGroup[] {
  const groups: HoldGroup[] = []
  const byShape = new Map<string, HoldGroup>()
  for (const request of requests) {
    request.row.holds.forEach((hold, at) => {
      const detail = detailOf(request, hold)
      const forms = FORMS_CODES.has(hold.code)
      const income = hold.code === 'household_income_conflict'
      // Keyed by household, not by a member: a partial release must not remount the banner's form.
      const formsKey = `forms:${String(request.row.household_cm_id)}`
      const shape = forms
        ? formsKey
        : JSON.stringify([hold.code, hold.message, hold.severity, detail])
      const open = forms || isShared(hold) ? byShape.get(shape) : undefined
      if (open?.forms) {
        // Both forms codes on one request are the same banner, not a second one.
        if (!open.requests.includes(request)) open.requests.push(request)
        if (income) open.forms.incomeOpen = true
        return
      }
      // A request already in the group is a second identical hold on it, not another camper.
      if (open && !open.requests.includes(request)) {
        open.requests.push(request)
        return
      }
      const nth = request.row.holds
        .slice(0, at)
        .filter((earlier) => earlier.code === hold.code).length
      const group: HoldGroup = {
        key: forms ? formsKey : `${request.row.request_id}:${hold.code}:${String(nth)}`,
        hold,
        requests: [request],
        detail,
        forms: forms ? { incomeOpen: income } : null,
      }
      groups.push(group)
      if ((forms || isShared(hold)) && !open) byShape.set(shape, group)
    })
  }
  return groups
}

type RequestNote = NonNullable<ApiAidHouseholdRequest['row']['notes']>[number]

/**
 * The server's notes about the family's own answers (its income, expenses and dependents), not about one child's
 * request. The rules make each a note or a hold; as a hold it is a banner (`groupHolds`), never here.
 */
const FAMILY_NOTE_CODES: ReadonlySet<string> = new Set([
  ...FORMS_CODES,
  'income_above',
  'expense_above',
  'placeholder_income',
  'py_confirm_tier_change',
  'implausible_dependents',
])

const familyNoteKey = (request: ApiAidHouseholdRequest, note: RequestNote): string | null =>
  FAMILY_NOTE_CODES.has(note.code)
    ? JSON.stringify([request.row.household_cm_id, note.code, note.message])
    : null

/** One line a family's requests share, said once above their cards. */
export interface FamilyNote {
  readonly key: string
  readonly message: string
  readonly householdCmId: number
  /** The campers it is about, when another live, priced request of the family does not carry it; else empty. */
  readonly campers: readonly string[]
}

/**
 * Owner answer 138 (2026-12-24): "Lines about a family's income and expenses show once per family." A family note two
 * or more of one household's requests carry in the same words. One only one request carries stays on its card.
 */
export function familyNotes(page: ApiAidHouseholdPage): FamilyNote[] {
  const carriers = new Map<string, { note: RequestNote; requests: ApiAidHouseholdRequest[] }>()
  for (const request of page.requests) {
    for (const note of request.row.notes ?? []) {
      const key = familyNoteKey(request, note)
      if (key === null) continue
      const found = carriers.get(key)
      if (found === undefined) carriers.set(key, { note, requests: [request] })
      else if (!found.requests.includes(request)) found.requests.push(request)
    }
  }
  return [...carriers]
    .filter(([, { requests }]) => requests.length > 1)
    .map(([key, { note, requests }]) => {
      const householdCmId = (requests[0] as ApiAidHouseholdRequest).row.household_cm_id
      const everyone = page.requests.every(
        (r) =>
          r.row.household_cm_id !== householdCmId ||
          requests.includes(r) ||
          !isLiveRequest(r.row) ||
          r.row.cancellation !== null ||
          r.row.tier === null // never priced (match-only, say), so never checked: its silence says nothing
      )
      const campers = everyone ? [] : [...new Set(requests.map(camperOf))]
      return { key, message: note.message, householdCmId, campers }
    })
}

/**
 * The notes a request's own card draws: every one but those `familyNotes` says above the cards, each once (the server
 * raises the late grant line per grant, in the same words).
 */
export function cardNotes(
  request: ApiAidHouseholdRequest,
  page: ApiAidHouseholdPage
): RequestNote[] {
  const above = new Set(familyNotes(page).map((n) => n.key))
  const notes = request.row.notes ?? []
  return notes.filter((note, at) => {
    const key = familyNoteKey(request, note)
    if (key !== null && above.has(key)) return false
    return notes.findIndex((n) => n.code === note.code && n.message === note.message) === at
  })
}

/** CampMinder's person record, the one CampMinder link the app already uses. */
export function campMinderPersonUrl(personCmId: number, year: number): string {
  return `https://system.campminder.com/ui/person/Record#${String(personCmId)}:${String(year)}`
}

// ── The decision panel ──────────────────────────────────────────────────────

/** What a line's amount is (plan review number-meaning fix 3): the lock, the decided amount, or a pending one. */
export type RoundBasis = 'posted' | 'decided' | 'pending'

export interface RoundLine {
  readonly round: number
  readonly status: ApiAidRound['status']
  readonly basis: RoundBasis
  /**
   * Posted: the locked amount. Otherwise the decided amount. Never a pending one: the Total under
   * the column is `total_decided`, which leaves an unapproved Round 3 out (§5.3).
   */
  readonly amount: number | null
  /** A Round 3 amount waiting on finance, drawn amber beside the amounts as the grid does; else null. */
  readonly pending: number | null
  readonly decided: number | null
  /** The family's ask for this round and the day it came ("ask $1,200 · Apr 9"; I6). */
  readonly ask: number | null
  readonly askedOn: string | null
  readonly words: string
  /** The round line's own meaning tone (O1); the header's Stage pill keeps the grid's tone. */
  readonly stateTone: RoundStateTone
  /** "locked Mar 9 · Test User", "locked Mar 10 · matched in CampMinder"; null until posted. */
  readonly lock: string | null
  readonly posted: boolean
  readonly postedOn: string | null
  readonly accepted: boolean
  /**
   * The round's CampMinder check is pending (`cm_pending`): C1, money already in CampMinder in full
   * that tonight's tick posts, or V1, a hand tick tonight's sync checks. The grid offers Accepted on
   * it (ticks.ts acceptedTarget), so the page does too.
   */
  readonly cmPending: boolean
  /** The server's sentence for a pending round (`cm_pending_message`, as the grid's detail line shows it). */
  readonly cmPendingMessage: string | null
  /**
   * A posted round whose money CampMinder reversed (D54): its `posted` still carries the locked
   * amount, but the budget counts that money nowhere, so it never reads as standing posted money.
   */
  readonly clawedBack: boolean
  /**
   * What Undo Posted returns this posted round to, on today's rules (`undo_to`, UB-3020-0 / OD-27); null
   * when the server names none (an unposted round, a refused undo, a round that would not price).
   */
  readonly undoTo: number | null
  /** CLOSED-SEASONS-DONE (CSD-1): a closed season's round that was still waiting; it reads Closed, nothing to do. */
  readonly closed: boolean
  /** "incl. Riverbend Match $500": the camp's match inside this round's amount; null when none is (Round 1 only). */
  readonly matchPart: string | null
  /** A match recorded after Round 1 posted, as its own line under the round; null when there is none. */
  readonly lateMatch: LateMatchLine | null
  /**
   * "Riverbend Match $350 · posted in CampMinder": what CampMinder already holds of an unposted Round 1's match (a
   * converted match lock, or a match posted before the offer), never offered again; null when none.
   */
  readonly matchInCampminderWords: string | null
}

/** A late match's line: "Riverbend Match $500 · needs an offer", and what staff can do about it. */
export interface LateMatchLine {
  readonly amount: number
  /** `pending`: CampMinder already holds it and tonight's tick posts it, so there is no offer to make. */
  readonly state: 'needs_offer' | 'pending' | 'posted'
  readonly postedOn: string | null
  readonly words: string
}

/** A match recorded on a held Round 1, which prices none (the match waits with the hold); null otherwise. */
export function heldMatchWords(request: ApiAidHouseholdRequest): string | null {
  const round1 = request.row.rounds.find((r) => r.round === 1)
  const recorded = round1?.match_recorded ?? 0
  if (round1?.status !== 'held' || recorded <= 0) return null
  return `A match of ${formatMoney(recorded)} from ${matchFundWords(round1.match_recorded_fund_name)} is recorded. It is offered with Round 1, once the hold is lifted.`
}

/** The reason the walk stopped on a late match (short, undone, money to place), lowercased to follow the "·". */
const reasonWords = (label: string): string => label.charAt(0).toLowerCase() + label.slice(1)

function lateMatchLine(
  round: ApiAidRound,
  unticked: readonly ApiAidUnticked[]
): LateMatchLine | null {
  const late = round.late_match
  if (late === null || late === undefined) return null
  const state =
    late.status === 'posted' ? 'posted' : late.cm_pending === true ? 'pending' : 'needs_offer'
  const day = late.posted_on ? ` ${formatShortDate(late.posted_on)}` : ''
  // A match waiting with its own reason (the request is in Not reconciled) says that reason, in the grid's words.
  const reason = unticked.find((u) => u.round === round.round && u.match === true)
  const tail =
    state === 'posted'
      ? `posted${day}`
      : state === 'pending'
        ? 'pending in CampMinder'
        : reason !== undefined
          ? reasonWords(reason.label)
          : 'needs an offer'
  const inside = state === 'posted' ? ' · counted in Round 1' : ''
  return {
    amount: late.amount,
    state,
    postedOn: late.posted_on ?? null,
    words: `${matchFundWords(late.fund_name)} ${formatMoney(late.amount)} · ${tail}${inside}`,
  }
}

/** The round states still waiting on someone: on a closed season's request they read Closed (the server's Stage). */
const WAITING_ROUND: ReadonlySet<ApiAidRound['status']> = new Set([
  'held',
  'not_decided',
  'needs_offer',
  'pending_approval',
])

/**
 * O1 (ruled 10-04 late): the round line's pill carries what the state means, as the mock draws it
 * (Posted forest, Needs an offer sky, waiting on finance amber, On hold red; the rest stone). The
 * grid's per-round tones (`roundTone`) stay on the header's Stage pill, so it matches the grid row.
 */
export type RoundStateTone = 'posted' | 'offer' | 'finance' | 'hold' | 'stone'

const ROUND_STATE_TONE = {
  posted: 'posted',
  needs_offer: 'offer',
  pending_approval: 'finance',
  held: 'hold',
  not_decided: 'stone',
  refused: 'stone',
  not_rebuilt: 'stone',
} as const satisfies Record<ApiAidRound['status'], RoundStateTone>

/** The panel draws every live request as three round rows (O2): these are the ones not reached yet. */
export function unreachedRounds(request: ApiAidHouseholdRequest): number[] {
  const rounds = request.row.rounds
  if (rounds.length === 0 || requestStatusWords(request.row.request_status) !== null) return []
  return [1, 2, 3].filter((n) => !rounds.some((r) => r.round === n))
}

/** The round line's state word for a C1 round: the grid's pending word, sentence-cased. */
const PENDING_STATE_WORD = `${CM_PENDING_WORD.charAt(0).toUpperCase()}${CM_PENDING_WORD.slice(1)}`

export function roundLines(request: ApiAidHouseholdRequest): RoundLine[] {
  return [...request.row.rounds]
    .sort((a, b) => a.round - b.round)
    .map((r) => {
      const label = request.receipts.find((x) => x.round === r.round)?.label
      const posted = r.status === 'posted'
      const lockedOn = label?.locked_on ?? r.posted_on
      const byLedger = label?.lock_source === 'ledger' || r.lock_source === 'ledger'
      // B21 (ruled 10-04 late): the overnight tick is the normal path, worded as CampMinder's match.
      const who = byLedger ? 'matched in CampMinder' : (label?.ticked_by_name ?? null)
      const lock = posted
        ? [lockedOn ? `locked ${formatShortDate(lockedOn)}` : 'locked', who]
            .filter((part): part is string => part !== null)
            .join(' · ')
        : null
      const clawedBack = r.clawed_back ?? false
      const pending = r.status === 'pending_approval'
      const cmPending = r.cm_pending === true
      const closed = request.row.closed === true && WAITING_ROUND.has(r.status)
      return {
        round: r.round,
        status: r.status,
        basis: posted ? 'posted' : pending ? 'pending' : 'decided',
        amount: posted ? r.posted : pending ? null : r.decided,
        pending: pending ? r.pending_approval : null,
        decided: r.decided,
        ask: r.ask,
        askedOn: r.asked_on,
        // B21 (owner, sitting B): a C1 round reads for what it is, waiting on tonight's tick, and
        // keeps the grid's own word for it (a needs-offer status is only the server's pre-tick state).
        // Owner ruling 10-05: a posted round CampMinder reversed says both, "Posted · reversed"
        // (household only: the grid's Stage pill keeps ROUND_STATUS_WORDS as the server sends them).
        words: closed
          ? 'Closed'
          : cmPending && r.status === 'needs_offer'
            ? PENDING_STATE_WORD
            : clawedBack && posted
              ? `${ROUND_STATUS_WORDS.posted} · reversed`
              : ROUND_STATUS_WORDS[r.status],
        stateTone:
          closed || (cmPending && r.status === 'needs_offer')
            ? 'stone'
            : ROUND_STATE_TONE[r.status],
        lock,
        posted,
        postedOn: r.posted_on,
        accepted: r.accepted,
        cmPending,
        cmPendingMessage: cmPending ? (r.cm_pending_message ?? null) : null,
        clawedBack,
        undoTo: r.undo_to ?? null,
        closed,
        matchPart: matchPartWords(r),
        lateMatch: lateMatchLine(r, request.row.unticked ?? []),
        matchInCampminderWords:
          matchInCampminder(r) > 0
            ? `${matchFundWords(r.match_fund_name)} ${formatExactMoney(matchInCampminder(r))} · posted in CampMinder`
            : null,
      }
    })
}

// ── Receipts and shares ─────────────────────────────────────────────────────

/** The latest round's receipt shows under the card's sentence (Decision 35). */
export function latestReceipt(request: ApiAidHouseholdRequest): ApiAidReceipt | undefined {
  return request.receipts.reduce<ApiAidReceipt | undefined>(
    (latest, r) => (latest === undefined || r.round > latest.round ? r : latest),
    undefined
  )
}

export function earlierReceipts(request: ApiAidHouseholdRequest): ApiAidReceipt[] {
  const latest = latestReceipt(request)
  return request.receipts.filter((r) => r !== latest).sort((a, b) => a.round - b.round)
}

/** D34: the receipt opens by itself on a hold (owner Decision 1 dropped the would-change flag as a trigger). */
export function opensByItself(request: ApiAidHouseholdRequest): boolean {
  return request.row.holds.length > 0
}

/** A payer share's confirmation (D81), shaped for the kit's ConfirmationState; null until posted. */
export function shareConfirmation(share: ApiAidShareLine): ApiAidConfirmation | null {
  // No posted figure of its own (the shares don't split the posted total): the share carries the
  // request-wide CampMinder figure and state, which are not this payer's. Draw nothing (I2; D81).
  if (share.status === null || share.posted === null) return null
  // Short or over is against what the server expected of the share, as the band counts it: a round CampMinder already
  // holds is expected before tonight's tick puts it in Posted.
  const expected = share.expected ?? share.posted
  const inCampMinder = share.in_campminder ?? 0
  return {
    status: share.status,
    locked: expected,
    in_campminder: inCampMinder,
    gap: (toCents(inCampMinder) - toCents(expected)) / 100,
    on: null,
    reconciled: share.status === 'confirmed',
    family_unplaced: 0,
    shares: [],
  }
}

/**
 * Short words for the codes the calculator raises that the grid's map lacks. Each reads from the
 * engine's own message (calculator/engine.py); the banner still shows the server's message beside it.
 */
const HOLD_WORDS: Readonly<Record<string, string>> = {
  income_missing: 'Income missing',
  income_below_first_band: 'Income below first band',
  cost_unknown: 'Cost unknown',
  ask_missing: 'Ask missing',
  no_round1_table: 'No Round 1 table',
  rules_error: 'Rules error',
  unknown_program: 'Program not in the rules',
  program_closed: 'Program closed to aid',
  unknown_decision_type: 'Decision type not in the rules',
}

export function holdWords(code: string): string {
  return HOLD_WORDS[code] ?? codeWords(code)
}

/**
 * A request that isn't live says so (the page shows every request of its households, and a
 * non-live one keeps only its posted rounds). "Possible duplicate" is the grid's own phrase for
 * duplicate_pending (requests/attention.ts); the others name the server's status.
 */
const STATUS_WORDS: Readonly<Record<string, string>> = {
  duplicate_pending: 'Possible duplicate',
  duplicate: 'Duplicate',
  withdrawn: 'Withdrawn',
}

export function requestStatusWords(status: string | null): string | null {
  if (status === null || LIVE_REQUEST_STATUSES.includes(status)) return null
  return STATUS_WORDS[status] ?? codeWords(status)
}

const CANCEL_WORDS = new Map(CANCEL_REASON_OPTIONS.map((o) => [o.value, o.label] as const))

/** "Cancelled in the dashboard May 2 · declined: aid not enough / financial constraints" (D101, D141). */
export function cancellationWords(c: ApiAidCancellation): string {
  const where = c.by === 'kindred' ? 'Cancelled in the dashboard' : 'Cancelled in CampMinder'
  const on = c.on ? ` ${formatShortDate(c.on)}` : ''
  const reason =
    // D164 (owner 2026-10-14) makes the reason required; a CampMinder withdrawal still arrives with none, and
    // the card asks with Give a Reason… beside it, so the words stay a plain fact (2026's "not recorded").
    c.reason === null ? 'none recorded' : (CANCEL_WORDS.get(c.reason) ?? c.reason)
  return [`${where}${on}`, reason, c.note].filter(nonEmpty).join(' · ')
}

// ── Income, grants, postings, history ───────────────────────────────────────

const ANSWER_WORDS: Readonly<Record<string, string>> = {
  total_gross_income: 'Gross income',
  expected_gross_income: 'Expected gross income',
  total_adjusted_income: 'Adjusted income',
  income_confirmed: 'Prior-year confirmed income',
  total_medical_expenses: 'Medical expenses',
  total_edu_expenses: 'Education expenses',
  total_housing_expenses: 'Housing expenses',
  total_rent: 'Rent',
  non_retirement_savings: 'Savings (not retirement)',
  num_children: 'Children',
  // Correction-only: the server sends it once staff correct it (APPLICATION_CORRECTABLE).
  income_override: 'Income override',
}

export function answerWords(field: string): string {
  return ANSWER_WORDS[field] ?? codeWords(field)
}

const COUNT_FIELDS = new Set(['num_children'])
const NUMBER = /^-?\d+(\.\d+)?$/

const OVERRIDE_MODE_WORDS: Readonly<Record<string, string>> = {
  prior_year_only: 'Prior year only',
  current_year_only: 'Current year only',
  confirmed_prior_year: 'Confirmed from prior year',
}

/** The server's four override values: three modes, and "staff_entered:<amount>" (financial_aid_corrections.py). */
function incomeOverrideWords(value: string, money: typeof formatMoney): string {
  const entered = /^staff_entered:(-?\d+(\.\d+)?)$/.exec(value)
  if (entered?.[1] !== undefined) return `Staff entered ${money(Number(entered[1]))}`
  return OVERRIDE_MODE_WORDS[value] ?? value
}

/** An answer as staff read it: money, a count, Yes/No, or "—" when blank (spec principle 5). */
export function answerValue(
  field: string,
  value: string,
  money: typeof formatMoney = formatMoney
): string {
  if (value === '') return '—'
  if (value === 'true') return 'Yes'
  if (value === 'false') return 'No'
  if (field === 'income_override') return incomeOverrideWords(value, money)
  if (COUNT_FIELDS.has(field) || !NUMBER.test(value)) return value
  return money(Number(value))
}

/** `answerValue`'s money for answers shown beside each other: the cents only when they are all that differs. */
export const answersApart = (values: ReadonlyArray<string | number>): typeof formatMoney =>
  moneyApart(values.filter((v) => NUMBER.test(String(v))).map(Number))

const NOTE_WORDS: Readonly<Record<string, string>> = {
  special_circumstances: 'Special financial circumstances',
  other_support_expectations: 'Other support expected',
}

export function noteWords(key: string): string {
  return NOTE_WORDS[key] ?? codeWords(key)
}

// One entry per aid form question (who-pays spec §5: Expected keys on the question a fund answers), so a new kind on
// the server fails tsc here rather than borrowing a word (M3).
const EXPECTED_WORDS = {
  synagogue: 'Expected: synagogue grant',
  one_happy_camper: 'Expected: outside camper grant (family says it applied)',
} as const satisfies Record<ApiAidExpected['kind'], string>

/** D56's Expected chip, naming no funder (Decision 21). */
export function expectedWords(expected: ApiAidExpected): string {
  return [EXPECTED_WORDS[expected.kind], ...expected.camper_names].join(' · ')
}

/**
 * What the aid form says the family is applying to (D56; P-25), for Grants › Expected: the one grantor
 * carrying the kind when the server names it (`display_name`), else the generic words. The household
 * page's chip (`expectedWords`) is unchanged.
 */
export function expectedKindWords(expected: ApiAidExpected): string {
  const named = expected.display_name ?? ''
  return named === '' ? EXPECTED_WORDS[expected.kind] : `Expected: ${named}`
}

export interface CsvTable {
  readonly headers: string[]
  readonly rows: string[][]
}

/** The family's posting history (D127; §11, RPT-25): every line, live and reversed. */
export function postingsCsv(page: ApiAidHouseholdPage): CsvTable {
  return {
    headers: [
      'Posted on',
      'Household',
      'Amount',
      'Reversed on',
      'Source',
      'Person id',
      'Session id',
      'Program',
      'Note',
    ],
    rows: page.postings.map((p) => [
      campDay(p.post_date),
      String(p.household_cm_id),
      moneyCsv(p.amount),
      campDay(p.reversal_date),
      p.effective_source_key,
      p.attributed_person_cm_id > 0 ? String(p.attributed_person_cm_id) : '',
      p.attributed_session_cm_id > 0 ? String(p.attributed_session_cm_id) : '',
      p.program_family,
      p.transaction_note,
    ]),
  }
}

/** The family's history timeline (§6.3 item 7). */
export function historyCsv(page: ApiAidHouseholdPage): CsvTable {
  return {
    headers: ['When', 'Who', 'Action', 'Record', 'Reason', 'Operation'],
    rows: page.history.map((h) => [
      campDayTime(h.at),
      h.actor,
      h.action,
      `${h.entity} ${h.entity_id}`,
      h.reason,
      h.operation_id,
    ]),
  }
}

/** Decision 32: camperships-household-<id>-<postings|history|past-seasons>-<season>.csv. */
export function householdCsvName(
  page: ApiAidHouseholdPage,
  part: 'postings' | 'history' | 'past-seasons'
): string {
  return aidCsvFilename({
    surface: 'household',
    view: String(page.household_cm_id),
    filters: [part],
    season: page.year,
  })
}

/**
 * The card's decided figure: the server's `total_decided` plus a late match still owed its tick (needs an offer,
 * or waiting on CampMinder), as the household band counts it (`band_decided`). A ticked late match is inside the
 * lock already, so it is never added twice; a request no longer live or cancelled counts none.
 */
export function cardDecided(row: ApiAidHouseholdRequest['row']): number | null {
  if (row.total_decided === null) return null
  if (!isLiveRequest(row) || row.cancellation) return row.total_decided
  const owed = row.rounds.reduce(
    (sum, r) => (r.late_match?.status === 'needs_offer' ? sum + r.late_match.amount : sum),
    0
  )
  return Math.round((row.total_decided + owed) * 100) / 100
}

/**
 * What aid and grants leave of the cost while the family's share is not there yet: the bar's dashed piece. Each request
 * is floored at $0 before the sum, as the server floors the share, so what one is given past its cost never hides what
 * a sibling's still waits for. Only the requests the band counts (live, not cancelled).
 */
export function uncoveredCost(page: ApiAidHouseholdPage): number {
  return page.requests
    .filter(({ row }) => isLiveRequest(row) && row.cancellation === null)
    .reduce(
      (sum, { row, grants = 0 }) =>
        sum + Math.max((row.cost ?? 0) - (cardDecided(row) ?? 0) - grants, 0),
      0
    )
}
