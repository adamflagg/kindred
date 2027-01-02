import type { OpposedCamper, OpposedPair, OpposedSide } from '../services/solver'

const camper = (cm_id: number, name: string): OpposedCamper => ({
  cm_id,
  name,
  grade: 6,
  gender: 'M',
  cabin: null,
})

export const TOBIAS = camper(11, 'Tobias Jaramillo')
export const WALTER = camper(12, 'Walter Ravenscroft')

/** One request of Tobias about Walter, or what `over` says. */
export function makeSide(
  request_id: string,
  request_type: 'bunk_with' | 'not_bunk_with' | 'age_preference',
  source_field: string,
  over: Partial<OpposedSide> = {}
): OpposedSide {
  return {
    request_id,
    requester_cm_id: TOBIAS.cm_id,
    requestee_cm_id: WALTER.cm_id,
    request_type,
    source_field,
    source_fields: [source_field],
    direction: null,
    fragment: null,
    answers: [{ source_field, day: '2026-04-21', text: 'Walter Ravenscroft' }],
    unused: false,
    staff_touched: false,
    ...over,
  }
}

/** Tobias's own form asks for Walter, and staff's field on Tobias says no. */
export function makePair(over: Partial<OpposedPair> = {}): OpposedPair {
  return {
    campers: [TOBIAS, WALTER],
    sides: [
      makeSide('wish', 'bunk_with', 'bunk_request_form', {
        fragment: 'Walter R.',
        answers: [
          {
            source_field: 'bunk_request_form',
            day: '2026-04-21',
            text: 'Walter R. and Stellan, all in the same band',
          },
        ],
      }),
      makeSide('field', 'not_bunk_with', 'staff_not_bunk_with', {
        answers: [
          { source_field: 'staff_not_bunk_with', day: '2026-04-24', text: 'Walter Ravenscroft' },
        ],
      }),
    ],
    code: 'hard_apart',
    to_settle: true,
    friend_group: null,
    said: 'a'.repeat(64),
    left: null,
    ...over,
  }
}

/** Tobias's form asks for Walter, and a note on Walter says better not. */
export function makeNotePair(over: Partial<OpposedPair> = {}): OpposedPair {
  return makePair({
    sides: [
      makeSide('wish', 'bunk_with', 'bunk_request_form'),
      makeSide('note', 'not_bunk_with', 'bunking_notes', {
        requester_cm_id: WALTER.cm_id,
        requestee_cm_id: TOBIAS.cm_id,
        answers: [
          { source_field: 'bunking_notes', day: '2026-06-12', text: 'Ok to keep with Tobias' },
          { source_field: 'bunking_notes', day: '2025-04-07', text: 'Should not be with Tobias' },
          { source_field: 'bunking_notes', day: null, text: 'Ask again in June' },
        ],
      }),
    ],
    code: 'likely_together',
    to_settle: false,
    ...over,
  })
}
