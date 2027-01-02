// What the app calls each reason a request can't be done, in Pre-Check, Check Bunking and its PDF (ruled Jan 1, 2027).
//
// Typed against the shared ReasonCode union so a new code without words is a compile error: the gap that 931045ca's
// self_conflict fix patched at runtime.

export type ReasonCode =
  | 'target_not_in_solver'
  | 'grade_compatibility'
  | 'cross_session'
  | 'pair_no_shared_bunk'
  | 'age_pref_no_eligible_grade'
  | 'malformed'
  | 'self_conflict'

/** The reasons Pre-Check lists as "Can't be done". A form against itself stands with the pairs instead. */
export type DeadReason = Exclude<ReasonCode, 'self_conflict'>

export const FRIENDLY_REASON_LABELS: Record<ReasonCode, string> = {
  target_not_in_solver: 'Friend not in this session',
  grade_compatibility: 'Grades too far apart',
  pair_no_shared_bunk: 'Boy and girl',
  cross_session: 'One is in all-gender',
  age_pref_no_eligible_grade: 'No older or younger kids',
  malformed: 'No camper named',
  self_conflict: 'Together and apart',
}

/** The sentence beside the name in Pre-Check. */
export const REASON_NOTES: Record<DeadReason, string> = {
  target_not_in_solver: 'Not enrolled here. They may be in another session.',
  grade_compatibility: 'A cabin holds two grades, one right after the other.',
  pair_no_shared_bunk:
    'Only an all-gender cabin holds both. Staff approved it by hand: from a form it is declined at once.',
  cross_session: 'The all-gender session has its own cabins.',
  age_pref_no_eligible_grade: 'Nobody of the age they asked for is here.',
  malformed: "The request is approved, but doesn't say for whom.",
}

/** What staff can do for a camper who gets nothing. `friend`: the first name, when one is known. */
export function reasonAdvice(code: DeadReason, friend: string): string {
  switch (code) {
    case 'target_not_in_solver':
      return `See if ${friend || 'the friend'} is still coming.`
    case 'age_pref_no_eligible_grade':
      return 'Nothing to do.'
    case 'malformed':
      return 'Ask the family who they mean.'
    default:
      return 'Ask the family for another friend.'
  }
}

// Severity for impossibility reasons folded into the post-check.
// Red = the family asked for something that conflicts with how we bunk (worth a call).
// Amber = unfulfillable for data/enrollment reasons (FYI, nothing to do).
export const REASON_SEVERITY: Record<ReasonCode, 'red' | 'amber'> = {
  grade_compatibility: 'red',
  pair_no_shared_bunk: 'red',
  self_conflict: 'red',
  target_not_in_solver: 'amber',
  malformed: 'amber',
  cross_session: 'amber', // auto-declined upstream — rarely reaches post-check
  age_pref_no_eligible_grade: 'amber',
}

// `code` came off the wire as an arbitrary string, so the lookup can miss. A partial string-keyed record says so without
// a cast, and the map above stays exhaustive (#2669).

export function friendlyReasonLabel(code: string): string {
  const labels: Partial<Record<string, string>> = FRIENDLY_REASON_LABELS
  return labels[code] ?? code
}
