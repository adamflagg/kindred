/** Requests' `?today=`: the requests one Today line counted, from the ids the server sends on the line (D21). */
import { describe, expect, it } from 'vitest'

import { line, REGISTRAR_TODAY } from '../today/todayFixtures'
import { LISTED_CHIPS, LISTED_LINES, parseTodayLine, todayRequestIds } from './todayFilter'

describe('parseTodayLine', () => {
  it('reads the lines that name their own requests, and nothing else', () => {
    for (const key of LISTED_LINES) expect(parseTodayLine(key)).toBe(key)
    // A queue line has its own view, and an unknown key is no filter, as an unreadable ?op= is none.
    for (const raw of ['needs_offer', 'late_match', 'grants', 'nonsense', '', null])
      expect(parseTodayLine(raw)).toBeNull()
  })
})

describe('LISTED_CHIPS', () => {
  it('names each line in a word or two for its toolbar chip (owner 2026-12-24)', () => {
    expect(LISTED_CHIPS).toEqual({
      late_outside_grant: 'Late grant',
      lower_award: 'Over cost',
      refund_grant: 'Refund due',
      ohc_both: 'Grant + match',
      intake: 'Intake',
    })
  })
})

describe('todayRequestIds', () => {
  const today = {
    ...REGISTRAR_TODAY,
    casework: [line('lower_award', 2, { request_ids: ['reqemma00000001', 'reqliam00000002'] })],
    finance: [line('intake', 1, { request_ids: ['reqolivia000003'] })],
  }

  it("is the line's own ids, a registrar's or finance's", () => {
    expect(todayRequestIds(today, 'lower_award')).toEqual(
      new Set(['reqemma00000001', 'reqliam00000002'])
    )
    expect(todayRequestIds(today, 'intake')).toEqual(new Set(['reqolivia000003']))
  })

  it('is null when this Today has no such line', () => {
    expect(todayRequestIds({ ...today, casework: null }, 'lower_award')).toBeNull()
  })
})
