/** Shared disposition/status/confidence badge tones.
 *
 * Extracted from PipelineBatchList.tsx for reuse across
 * RequestReviewPanel and other components.
 */

import type { ChipTone } from '../kit/chipLooks'

// Confidence thresholds (must match backend config)
export const CONFIDENCE_AUTO_ACCEPT = 0.95
export const CONFIDENCE_RESOLVED = 0.85
export const CONFIDENCE_WARNING = 0.7

export const BADGE_TONE = {
  success: 'ok',
  warning: 'amber',
  danger: 'red',
  neutral: 'stone',
} as const satisfies Record<'success' | 'warning' | 'danger' | 'neutral', ChipTone>

export const RESOLVED_REASONS = new Set([
  'exact_match',
  'reciprocal_match',
  'high_confidence_match',
  'auto_resolved',
  'cross_session_satisfied',
  'directional_preference',
])

/** Why a match on a first name alone waits: the suggested camper is far off in grade, or of the other gender. */
const FIRST_NAME_REASONS = new Set(['first_name_grades_apart', 'first_name_boy_and_girl'])

export const PENDING_REASONS = new Set([
  'needs_review',
  ...FIRST_NAME_REASONS,
  'target_waitlisted',
  'undirected_preference',
  'only_named',
  'self_referential',
  'enrollment_change',
])

/**
 * Declined disposition reasons emitted by the pipeline rules engine
 * (`bunking/sync/bunk_request_processor/disposition/disposition_rules.py`) or
 * by Phase C enrollment reconciliation (`orchestrator/target_enrollment_reconcile.py`).
 *
 * Manual UI declines (RequestReviewPanel, AllCamperRequestsModal) intentionally
 * write `status: 'declined'` with **no** `disposition_reason`. The pipeline has
 * no opinion to record on a staff-initiated decline, and overloading the field
 * with a `staff_manual`-style sentinel would either lose the prior pipeline
 * reason (overwrite) or only partially populate (only-when-empty), neither of
 * which yields an accurate "staff-touched" signal. If that signal is ever
 * needed, add a dedicated `reviewed_by`/`reviewed_at` field instead. Empty
 * `disposition_reason` on a declined row is the correct shape for manual UI
 * declines (issue #1368, closed 2026-05-13).
 */
export const DECLINED_REASONS = new Set([
  'session_mismatch',
  'target_not_attending',
  'target_not_enrolled',
  'requester_not_attending',
  'stale_dated_note',
  'boy_and_girl',
])

/** The chip tone for a disposition reason badge. */
export function dispositionTone(reason: string): ChipTone {
  if (RESOLVED_REASONS.has(reason)) return BADGE_TONE.success
  if (PENDING_REASONS.has(reason)) return BADGE_TONE.warning
  if (DECLINED_REASONS.has(reason)) return BADGE_TONE.danger
  return BADGE_TONE.neutral
}

/** The chip tone for a status badge. Case-insensitive. */
export function statusTone(status: string): ChipTone {
  switch (status.toUpperCase()) {
    case 'RESOLVED':
      return BADGE_TONE.success
    case 'PENDING':
      return BADGE_TONE.warning
    case 'DECLINED':
      return BADGE_TONE.danger
    default:
      return BADGE_TONE.neutral
  }
}

/** The chip tone for a confidence value badge. */
export function confidenceTone(confidence: number): ChipTone {
  if (confidence >= CONFIDENCE_RESOLVED) return BADGE_TONE.success
  if (confidence >= CONFIDENCE_WARNING) return BADGE_TONE.warning
  return BADGE_TONE.danger
}

/** Friendly display names for disposition reasons. */
const DISPOSITION_DISPLAY_NAMES: Record<string, string> = {
  // Resolved
  exact_match: 'Matched',
  high_confidence_match: 'Matched',
  auto_resolved: 'Matched',
  reciprocal_match: 'Mutual match',
  cross_session_satisfied: 'Different sessions (neg)',
  directional_preference: 'Age preference',
  // Pending
  needs_review: 'Needs review',
  // The Status column holds one line of about 28 letters ("Enrollment changed — review")
  first_name_grades_apart: '2+ grades apart',
  first_name_boy_and_girl: 'Boy and girl',
  target_waitlisted: 'Waitlisted',
  undirected_preference: 'Unclear age preference',
  only_named: 'Only named: with or not?', // the camper's name is in the text, and nothing made a request of it
  self_referential: 'Self-reference — review',
  enrollment_change: 'Enrollment changed — review',
  // Declined
  session_mismatch: 'Different sessions',
  target_not_attending: 'Not attending',
  target_not_enrolled: 'Not enrolled',
  requester_not_attending: 'Requester not attending',
  stale_dated_note: 'Stale note (3+ yrs old)',
  boy_and_girl: 'Boy and girl', // outside all-gender sessions; the same words as above, there it waits
}

/** Format a disposition reason for display using friendly names. */
export function formatDispositionReason(reason: string): string {
  return DISPOSITION_DISPLAY_NAMES[reason] ?? reason.replace(/_/g, ' ')
}

/** Sort rank for disposition reasons: declined (0) < pending (1) < resolved (2) < unknown (3). */
export function getDispositionSortRank(reason: string): number {
  if (DECLINED_REASONS.has(reason)) return 0
  if (PENDING_REASONS.has(reason)) return 1
  if (RESOLVED_REASONS.has(reason)) return 2
  return 3
}

/** Alias of `formatDispositionReason` used by the new Status-cell reason line. */
export const formatReason = formatDispositionReason

/**
 * Whether the Status cell should render a reason line under the chip.
 *
 * - Resolved rows: never (chip alone; mutual-match badge lives elsewhere).
 * - Declined rows: only for canonical pipeline-declined reasons
 *   (DECLINED_REASONS). Manual UI declines leave the prior pipeline reason in
 *   place (intentional per #1368), so the field is often a stale resolved- or
 *   pending-family value — rendering it alongside "Declined" produces a
 *   contradictory display ("Declined · Matched"). Symmetric with the pending
 *   branch below. The all-camper audit modal renders full history via its own
 *   code path, unaffected by this predicate (issue #1447).
 * - Pending rows: only for triage reasons (PENDING_REASONS). Other pending
 *   rows stay chip-only.
 */
export function shouldShowReasonInStatus(
  status: string,
  reason: string | null | undefined
): boolean {
  if (!reason) return false
  const normalized = status.toLowerCase()
  if (normalized === 'resolved') return false
  if (normalized === 'declined') return DECLINED_REASONS.has(reason)
  if (normalized === 'pending') return PENDING_REASONS.has(reason)
  return false
}

/**
 * The words that say why a request is waiting or declined, or null when there is nothing to say.
 *
 * Staff edits leave the stored reason as it was, so "Unclear age preference" is dropped once it is
 * no longer true: they picked older or younger, or the request is not an age preference any more. So are
 * the two about a first name alone, once the suggested camper is taken off the request, and "Only named"
 * once staff made it a "not with".
 * The all-camper window keeps the stored reason, as `shouldShowReasonInStatus` explains.
 */
export function reasonInStatus(request: {
  status: string
  disposition_reason: string
  request_type: string
  age_preference_target?: string
  requestee_id?: number
}): string | null {
  const { status, disposition_reason: reason } = request
  if (!shouldShowReasonInStatus(status, reason)) return null
  if (
    reason === 'undirected_preference' &&
    (request.request_type !== 'age_preference' || request.age_preference_target)
  ) {
    return null
  }
  if (reason === 'only_named' && request.request_type !== 'bunk_with') return null
  if (FIRST_NAME_REASONS.has(reason) && !((request.requestee_id ?? 0) > 0)) return null
  return formatReason(reason)
}
