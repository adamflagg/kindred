import { describe, it, expect } from 'vitest'
import {
  FRIENDLY_REASON_LABELS,
  REASON_NOTES,
  friendlyReasonLabel,
  reasonAdvice,
} from './reasonHints'

// Ruled Jan 1, 2027 (461, "Mix"): the same words in Pre-Check, Check Bunking and its PDF.
describe('what Pre-Check says about a reason', () => {
  it.each([
    ['target_not_in_solver', 'Friend not in this session', 'See if Ravi is still coming.'],
    ['grade_compatibility', 'Grades too far apart', 'Ask the family for another friend.'],
    ['pair_no_shared_bunk', 'Boy and girl', 'Ask the family for another friend.'],
    ['cross_session', 'One is in all-gender', 'Ask the family for another friend.'],
    ['age_pref_no_eligible_grade', 'No older or younger kids', 'Nothing to do.'],
    ['malformed', 'No camper named', 'Ask the family who they mean.'],
  ] as const)('%s', (code, name, advice) => {
    expect(friendlyReasonLabel(code)).toBe(name)
    expect(reasonAdvice(code, 'Ravi')).toBe(advice)
    expect(REASON_NOTES[code]).toMatch(/\.$/)
  })

  it('calls a form against itself by the name of the check that lists it', () => {
    expect(friendlyReasonLabel('self_conflict')).toBe('Together and apart')
  })

  it('knows no name for a friend: says so without one', () => {
    expect(reasonAdvice('target_not_in_solver', '')).toBe('See if the friend is still coming.')
  })
})

describe('friendlyReasonLabel', () => {
  it('returns the friendly label when present', () => {
    expect(friendlyReasonLabel('grade_compatibility')).toBe(
      FRIENDLY_REASON_LABELS.grade_compatibility
    )
  })

  it('falls back to the raw code for unknown values', () => {
    expect(friendlyReasonLabel('totally_unknown')).toBe('totally_unknown')
  })
})
