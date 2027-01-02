/**
 * The needs-attention cell's items for a grid row (§4.4; D24, D31; slice 1 Decision 7). Each is a
 * pill (why, in a word or two) and a fact (the long form). A check's or hold's fact is always the
 * server's own message. The four queue items the row's own fields say (to reverse, pending
 * approval, not reconciled, waiting on the family) are worded here.
 */
import type { ApiAidGridRow, ApiAidQueue } from '../../../types/api-types'
import { formatShortDate, parseIsoDay } from '../../../kit/dates'
import { formatGap } from '../money/formatGap'
import { formatExactMoney, formatMoney } from '../../../kit/money'
import type { AttentionItem } from './NeedsAttentionCell'
import { lateMatchOwed, matchFundWords } from './matchWords'
import { ROUND_STATUS_WORDS } from './stage'

/** Short words per check and hold code; an unknown code reads as its own words. */
const CODE_WORDS: Readonly<Record<string, string>> = {
  household_income_conflict: 'Income conflict',
  household_answer_conflict: 'Forms disagree',
  placeholder_income: 'Placeholder income',
  payer_shares_incomplete: 'Payer shares',
  py_confirm_tier_change: 'Tier change',
  family_cost_missing: 'Family Camp cost',
  full_cost_share_missing: 'Full cost share missing',
  implausible_dependents: 'Dependents',
  award_above_cost: 'Above cost',
  ask_above_cost: 'Ask above cost',
  appeal_above_ask: 'Appeal above ask',
  income_above: 'High income',
  expense_above: 'High expenses',
  multiple_grants: 'Several grants',
  unmatched_session: 'Session unclear',
  session_not_running: 'Session cancelled',
  duplicate_survivor_withdrawn: 'Duplicate revived',
  awaiting_approved_rules: 'Awaiting rules',
  no_approved_rules: 'No approved rules',
  not_priceable: 'Not priceable',
  manual_hold: 'On hold',
  // CS-30: a grant the family had before its Round 1 offer sits on no one (the row's stage already says "On hold").
  grant_not_attached: 'Grant needs a camper',
  // Raw code words used to leak through as "No round1 table" and the like.
  no_round1_table: 'No Round 1 table',
  round3_not_allowed: 'No Round 3',
  round3_not_eligible: 'Round 3 not eligible',
  r2_cap_negative: 'Round 2 cap',
  unknown_override_reason: 'Unknown reason',
  // Already in CampMinder, not yet ticked here (owner ruling O4): the next step is to tick Posted.
  in_campminder_not_ticked: 'Mark Posted',
}

export function codeWords(code: string): string {
  const words = CODE_WORDS[code]
  if (words !== undefined) return words
  const plain = code.replaceAll('_', ' ')
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'is', 'are', 'was', 'were', 'of', 'to', 'and'])

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && !STOP_WORDS.has(word))
}

/** True when the text says nothing its pill does not: every word of it is already a word of the pill (O1). */
export function pillCoversFact(pill: string, fact: string): boolean {
  const covered = new Set(words(pill))
  return words(fact).every((word) => covered.has(word))
}

const DAY_MS = 86_400_000

/** Whole days from one YYYY-MM-DD (or a timestamp's day) to another, read by parts, never through a time zone. */
export function daysBetween(from: string, to: string): number | null {
  const a = parseIsoDay(from.slice(0, 10))
  const b = parseIsoDay(to.slice(0, 10))
  if (a === null || b === null) return null
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS
  )
}

/** When the oldest posted, unaccepted, not clawed-back round was posted: the server's `_waiting_since`. */
export function waitingSince(row: Pick<ApiAidGridRow, 'rounds'>): string | null {
  const days = row.rounds
    .filter((r) => r.status === 'posted' && !r.accepted && r.clawed_back !== true)
    .map((r) => r.posted_on)
    .filter((day): day is string => day !== null)
  return days.length === 0 ? null : days.reduce((a, b) => (b < a ? b : a))
}

/**
 * The opened row's next step (batch 4): a link to where it is done (the household page, at its
 * income section, its grants or the request's card), or plain words where nothing can be done in Kindred.
 * The labels are round 6's mock (grid-layout-options.html nextAction), owner-APPROVED in title case
 * (10-03); plain-words steps stay sentence case. Two kinds are buttons, both of writes the grid
 * already has (#2951, no new write path): `tick` is the row's own Accepted tick, and `markPosted`
 * is the hand Posted tick for one round (#2996), built from an `unticked[]` entry the server marks
 * `mark_posted`.
 */
export type NextStep =
  | { readonly kind: 'link'; readonly label: string; readonly at: 'income' | 'request' | 'grants' }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tick'; readonly label: string }
  | {
      readonly kind: 'markPosted'
      readonly label: string
      readonly round: number
      /** A late match's reason: the tick is the match's own, at the late match's amount. */
      readonly match?: true
    }
  | { readonly kind: 'toPlace'; readonly label: string }

const toRequest = (label: string): NextStep => ({ kind: 'link', label, at: 'request' })
const say = (text: string): NextStep => ({ kind: 'text', text })

/** The mock's fallback, and the step for a row that needs nothing. */
export const OPEN_REQUEST = toRequest('Open the Request')

/**
 * Owner ruling C (10-06): "'Place It in Money › To Place ›' on the grid pill and the household
 * page". The step of a Not reconciled row whose `unticked[]` entry is family-level money (`code`
 * `family_level`, "Money to place"): CampMinder holds money for the family that no request
 * explains, and it is attached in Money › To place, filtered to the family (`?household=`).
 */
export const TO_PLACE_STEP = {
  kind: 'toPlace',
  label: 'Place It in Money › To Place',
} as const satisfies NextStep

export interface GridAttention {
  readonly item: AttentionItem
  /**
   * Why, in fixed words: the pill without its amount, day count or share count ("Short" for "Short
   * $50", "Waiting on the family" for "Waiting 12 days"), so a group heading built from it is one
   * group per reason, never one per figure (owner rulings 10-04 late (grid follow-up)).
   */
  readonly reason: string
  /** The Requests view this item belongs to; null for a note that has none. */
  readonly queue: ApiAidQueue | null
  /**
   * Its next step for the detail line. The hand "Mark Posted" is a `markPosted` step on a Not
   * reconciled row whose `unticked[]` entry says `mark_posted`; family-level money ("Money to
   * place") is `TO_PLACE_STEP` (ruling C); other unticked entries have no step.
   */
  readonly next: NextStep | null
}

const ENTER_INCOME: NextStep = { kind: 'link', label: 'Enter the Income', at: 'income' }
const PAYER_SHARES = toRequest('Check the Payer Shares')
const PICK_SESSION = toRequest('Pick the Session')
const KEEP_ONE = toRequest('Choose Which to Keep')
/** D164: the household page's cancelled request card answers it with this button, so the step names it. */
const GIVE_A_REASON = toRequest('Give a Reason…')
/** The server's to-dos (TodoOut): a cancellation with no reason, from 2027 (D164). */
const TODO_CANCEL_REASON = 'cancel_reason_missing'
/**
 * Owner ruling 2026-12-16: a later grant took the posted award past the cost, so it is lowered by just the extra. The
 * registrar does that in CampMinder; nothing here is the fix, and the to-do clears once the sync reads it.
 */
export const TODO_LOWER_AWARD = 'lower_award'
const LOWER_IN_CAMPMINDER = say('Lower it in CampMinder; it clears after the next sync')
/**
 * Owner ruling 2026-12-21: a full-cost partner's grant sits on a camper who cancelled, so the camp refunds the
 * partner by Oct 30 of the season. The refund and the line's reversal happen outside Kindred; the to-do clears once the
 * sync reads the line reversed or offset.
 */
export const TODO_REFUND_GRANT = 'refund_grant'
const REFUND_THEN_REVERSE = say(
  'Refund it, then reverse the line in CampMinder; it clears after the next sync'
)
/** A camper who switched sessions still attends, so the partner's line moves with them (owner 2026-12-21). */
const MOVE_OR_REFUND = say(
  'Move the line in CampMinder, or refund it and reverse it; it clears after the next sync'
)

const STEP_BY_CODE: Readonly<Record<string, NextStep | null>> = {
  household_income_conflict: ENTER_INCOME,
  placeholder_income: ENTER_INCOME,
  // OD-30: settled on the Income tab, as the household banner's "Choose Which Form ↓" says.
  household_answer_conflict: { kind: 'link', label: 'Choose Which Form', at: 'income' },
  payer_shares_incomplete: PAYER_SHARES,
  // Owner ruling (10-04 late): a manual hold is lifted, the household page's "Lift…" button.
  manual_hold: toRequest('Lift the Hold…'),
  unmatched_session: PICK_SESSION,
  duplicate_survivor_withdrawn: KEEP_ONE,
  // Owner ruling (10-04 late): no award editor exists by design; the hold clears by correcting the
  // cost, the grants or the amount, on the request's card (holds.py UNRELEASABLE).
  // The hand "Mark Posted" is not here: it rides `unticked[].mark_posted`, so
  // `in_campminder_not_ticked` stays null.
  award_above_cost: toRequest('Fix Cost or Grants'),
  // CS-30 D3: it clears only by attaching the grant, on the household's Grants tab, whose banner names the way
  // (Place on a Camper… for an outside line, To place for the camp's match).
  grant_not_attached: { kind: 'link', label: 'Attach the Grant', at: 'grants' },
  in_campminder_not_ticked: null,
}

const stepFor = (code: string): NextStep | null => {
  const step = STEP_BY_CODE[code]
  return step === undefined ? OPEN_REQUEST : step
}

function holdQueue(code: string): ApiAidQueue {
  if (code === 'unmatched_session') return 'session_not_settled'
  if (code === 'duplicate_survivor_withdrawn') return 'duplicates'
  return 'holds'
}

/**
 * A grid item. The fact is dropped when the pill already says all of it (O1), and so are its opening words when they
 * are the pill ("Late grant" before "Late grant: not taken off Round 1"); the server's message itself is untouched,
 * since the household page and a release's saved fact read it.
 */
function gridItem(level: AttentionItem['level'], pill: string, fact: string): AttentionItem {
  const opening = `${pill}: `
  const rest = fact.startsWith(opening) ? fact.slice(opening.length) : fact
  return { level, pill, fact: pillCoversFact(pill, rest) ? '' : rest }
}

/** Why a To reverse row is here, when nothing else on it says so (F1a, F1b; O2). */
function toReversePrefix(row: ApiAidGridRow, cancelledOnShown: boolean): string {
  if (row.request_status === 'withdrawn') return 'Withdrawn: '
  if (row.request_status === 'duplicate') return 'Duplicate: '
  // Still signed up: its session was cancelled, and the row's hold says so (423).
  if (cancelledOnShown || !row.cancellation) return ''
  const on = row.cancellation.on
  return `Cancelled${on ? ` ${formatShortDate(on)}` : ''}: `
}

/** A note item; `reason` defaults to the pill, for a pill that carries no figure. */
const note = (
  pill: string,
  fact: string,
  queue: ApiAidQueue | null,
  next: NextStep | null,
  reason: string = pill
): GridAttention => ({
  item: gridItem('note', pill, fact),
  reason,
  queue,
  next,
})

/** The first letter up: the cell's pills are in sentence case (owner rulings 10-04 late). */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

const CHECK_POSTING = toRequest('Check the Posting')
/** The mock's "Tick Accepted", in plain words (10-05): the row's own Accepted box (owner, title case). */
const TICK_ACCEPTED: NextStep = { kind: 'tick', label: 'Check Accepted' }

function reconciliation(row: ApiAidGridRow): GridAttention | null {
  const c = row.confirmation
  if (!c || c.reconciled) return null
  switch (c.status) {
    case 'short':
    case 'over':
      // "Short $50" in the pill; formatGap stays lower case for the mid-sentence CM ✓ detail.
      return note(
        sentence(formatGap(c.locked, c.in_campminder) ?? c.status),
        `CampMinder shows ${formatExactMoney(c.in_campminder)}.`,
        'not_reconciled',
        CHECK_POSTING,
        sentence(c.status)
      )
    case 'not_in_campminder':
      return note(
        // Owner ruling V1 (10-03): one vocabulary with the back end's "Short in CM".
        'Missing in CM',
        `Posted ${formatExactMoney(c.locked)}; the last sync found nothing for it.`,
        'not_reconciled',
        CHECK_POSTING
      )
    case 'awaiting_sync':
      // No exception (owner V1, #2996): CM ✓ says pending, in the server's words. Retired: the
      // "awaiting tonight's sync" pill and its "Nothing to do" step.
      return null
    case 'reversed':
      // Always reconciled, so never reached; it has nothing posted that is live, and would read $0.
      return null
    case 'confirmed': {
      // Confirmed as a request, but a payer share isn't (D59, D81).
      const open = c.shares.filter((share) => share.status !== 'confirmed').length
      if (open === 0) return null
      return note(
        open === 1 ? 'A share unconfirmed' : `${String(open)} shares unconfirmed`,
        'Check the payer shares on the household page.',
        'not_reconciled',
        PAYER_SHARES,
        'Shares unconfirmed'
      )
    }
  }
}

/** Every item the row needs, most pressing first (Decision 7's order). `money` words an award: the CSV passes the exact one. */
export function attentionItems(
  row: ApiAidGridRow,
  today: string,
  cancelledOnShown = false,
  money: typeof formatMoney = formatMoney
): GridAttention[] {
  // CLOSED-SEASONS-DONE (CSD-5): a closed season's row needs nothing; the column stays empty.
  if (row.closed === true) return []
  const items: GridAttention[] = row.holds.map((hold) => ({
    item: gridItem('hold', codeWords(hold.code), hold.message),
    reason: codeWords(hold.code),
    queue: holdQueue(hold.code),
    next: stepFor(hold.code),
  }))
  if (row.to_reverse === true) {
    // The server's To reverse means live ledger lines remain, so the amount is what CampMinder
    // holds, not the lock (plan review, number-meaning fix 2). It comes with the row, as a round not marked
    // Posted yet has no confirmation.
    const live = row.reverse_amount ?? row.confirmation?.in_campminder ?? null
    items.push(
      note(
        'Reverse posting',
        `${toReversePrefix(row, cancelledOnShown)}${
          live !== null
            ? `${formatExactMoney(live)} still live in CampMinder: reverse it there; the row clears on the next sync.`
            : 'Reverse the posting in CampMinder; the row clears on the next sync.'
        }`,
        'to_reverse',
        say('Reverse it in CampMinder; nothing to do here')
      )
    )
  }
  // D164: only the to-dos this client knows have a pill; one it doesn't know draws nothing.
  if ((row.todos ?? []).some((todo) => todo.code === TODO_CANCEL_REASON)) {
    items.push(note('Give a reason', 'No reason recorded', 'cancel_reason', GIVE_A_REASON))
  }
  const lower = (row.todos ?? []).find((todo) => todo.code === TODO_LOWER_AWARD)
  if (lower !== undefined) {
    items.push(
      note(
        `Lower award ${formatExactMoney(lower.amount)}`,
        lower.message,
        null,
        LOWER_IN_CAMPMINDER,
        'Lower the award'
      )
    )
  }
  const refund = (row.todos ?? []).find((todo) => todo.code === TODO_REFUND_GRANT)
  if (refund !== undefined) {
    items.push(
      note(
        // A camper who switched sessions still attends, so the grant moves with them: no sum is owed back yet.
        refund.moved === true ? 'Move grant' : `Refund ${formatExactMoney(refund.amount)}`,
        refund.message,
        null,
        refund.moved ? MOVE_OR_REFUND : REFUND_THEN_REVERSE,
        'Refund the grant'
      )
    )
  }
  const pending = row.rounds.find((r) => r.status === 'pending_approval')
  if (pending !== undefined) {
    items.push(
      note(
        ROUND_STATUS_WORDS.pending_approval,
        `R${String(pending.round)} ${money(pending.pending_approval)} is above the registrar's limit: finance approves it from Today › Pending approval.`,
        'pending_approval',
        // Finance approves on the request's card (the household page's round actions).
        toRequest(`Approve Round ${String(pending.round)} (Finance)`)
      )
    )
  }
  // From the request's own status, so the view is never empty when the rules only warn about it (or
  // turn the check off): the server's membership is `request_status`, not the check's severity.
  if (
    row.request_status === 'unmatched_session' &&
    !row.holds.some((hold) => hold.code === 'unmatched_session')
  ) {
    items.push(
      note(
        codeWords('unmatched_session'),
        'Resolve it on the household page.',
        'session_not_settled',
        PICK_SESSION
      )
    )
  }
  if (row.request_status === 'duplicate_pending') {
    items.push(
      note(
        'Possible duplicate',
        `Same ${row.camper_name === '' ? 'family' : 'camper'} and session as another request: keep one on the household page.`,
        'duplicates',
        KEEP_ONE
      )
    )
  }
  const reconcile = reconciliation(row)
  if (reconcile !== null) items.push(reconcile)
  // #2996 direction (b): CampMinder holds money for a round the overnight tick refused. Why, as the
  // server says it: the pill (`label`) and the words beside it (`message`). Where the server says a hand
  // tick is the way through (`mark_posted`), the step is Mark Posted on that round (owner, title case);
  // family-level money is placed in Money › To place, the family's lines (ruling C).
  for (const stop of row.unticked ?? []) {
    items.push(
      note(
        stop.label,
        stop.message,
        'not_reconciled',
        stop.mark_posted
          ? stop.match === true
            ? { kind: 'markPosted', label: 'Mark Posted', round: stop.round, match: true }
            : { kind: 'markPosted', label: 'Mark Posted', round: stop.round }
          : stop.code === 'family_level'
            ? TO_PLACE_STEP
            : null
      )
    )
  }
  // A match recorded after Round 1 posted is its own offer: before the wait on the family, as the strip's stages run.
  const late = (row.queues?.includes('needs_offer') ?? false) ? lateMatchOwed(row) : null
  if (late !== null) {
    items.push(
      note(
        'Late match',
        `${sentence(matchFundWords(late.round.late_match?.fund_name))} ${money(late.amount)} was recorded after Round 1 posted, so it needs its own offer.`,
        'needs_offer',
        // Mark Posted for the match is on the request's card.
        OPEN_REQUEST
      )
    )
  }
  if (row.queues?.includes('waiting_on_family') ?? false) {
    // A C1 round (#2996, `cm_pending`) waits before tonight's tick gives it a posting date: no count.
    const since = waitingSince(row)
    const waited = since === null ? null : (daysBetween(since, today) ?? 0)
    items.push(
      note(
        waited === null
          ? 'Waiting on the family'
          : `Waiting ${String(waited)} ${waited === 1 ? 'day' : 'days'}`,
        "The family hasn't replied: follow up, then check Accepted.",
        'waiting_on_family',
        TICK_ACCEPTED,
        'Waiting on the family'
      )
    )
  }
  for (const issue of row.notes ?? []) {
    items.push(note(codeWords(issue.code), issue.message, null, stepFor(issue.code)))
  }
  return items
}

/** The one item the cell shows: a queue view's own item first, else the first that matters (D24). */
export function attentionFor(
  row: ApiAidGridRow,
  view: 'all' | ApiAidQueue,
  today: string,
  cancelledOnShown = false,
  money: typeof formatMoney = formatMoney
): GridAttention | null {
  const items = attentionItems(row, today, cancelledOnShown, money)
  const own = view === 'all' ? undefined : items.find((item) => item.queue === view)
  return own ?? items[0] ?? null
}
