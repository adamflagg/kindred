/**
 * Owner ruling 2026-12-16: a grant that arrives after the offer and takes the family past the cost lowers the posted
 * award by just the extra. Today names those requests on the registrar's own line, beside the other grant lines.
 */
import { describe, expect, it } from 'vitest'

import { line } from './todayFixtures'
import { LINE_WORDS, rankLines, reasonsLine, REGISTRAR_ORDER } from './todayModel'
import { openHref } from './TodayTodos'

const VIEW = { year: 2027, asOf: { kind: 'live' } } as const

describe("today's lower-the-award line", () => {
  it('sits with the late grant line, ahead of To place', () => {
    expect(REGISTRAR_ORDER.indexOf('lower_award')).toBe(
      REGISTRAR_ORDER.indexOf('late_outside_grant') + 1
    )
    expect(REGISTRAR_ORDER.indexOf('lower_award')).toBeLessThan(REGISTRAR_ORDER.indexOf('to_place'))
    const { top } = rankLines([line('lower_award', 1)], REGISTRAR_ORDER)
    expect(top.map((l) => l.key)).toEqual(['lower_award'])
  })

  it('is worded as the to-do, and opens exactly the requests it counts', () => {
    expect(LINE_WORDS.lower_award).toBe('Over the cost: lower the award')
    expect(openHref('lower_award', VIEW)).toBe('/aid/requests?today=lower_award&year=2027')
  })

  it('says in its Why how much to lower in all, as To place says its money', () => {
    expect(reasonsLine(line('lower_award', 1, { amount: 500 }))).toBe('Lower by $500')
    expect(reasonsLine(line('lower_award', 0, { amount: 0 }))).toBe('')
  })
})
