/**
 * Owner ruling 2026-12-21: a full-cost partner pays per camper who attends, so when that camper doesn't attend the camp
 * refunds the partner by Oct 30 of the season. Today names those requests on the registrar's own line, beside To
 * reverse, the other money a cancellation sends back.
 */
import { describe, expect, it } from 'vitest'

import { line } from './todayFixtures'
import { LINE_WORDS, rankLines, reasonsLine, REGISTRAR_ORDER } from './todayModel'
import { openHref } from './TodayTodos'

const VIEW = { year: 2027, asOf: { kind: 'live' } } as const

describe("today's refund-the-grant line", () => {
  it('sits right after To reverse, ahead of To place', () => {
    expect(REGISTRAR_ORDER.indexOf('refund_grant')).toBe(REGISTRAR_ORDER.indexOf('to_reverse') + 1)
    expect(REGISTRAR_ORDER.indexOf('refund_grant')).toBeLessThan(
      REGISTRAR_ORDER.indexOf('to_place')
    )
    const { top } = rankLines([line('refund_grant', 1)], REGISTRAR_ORDER)
    expect(top.map((l) => l.key)).toEqual(['refund_grant'])
  })

  it('is worded with its deadline, and opens Requests', () => {
    expect(LINE_WORDS.refund_grant).toBe("Didn't attend: refund the grant by Oct 30")
    expect(openHref('refund_grant', VIEW)).toBe('/aid/requests?year=2027')
  })

  it('says in its Why how much to refund in all', () => {
    expect(reasonsLine(line('refund_grant', 2, { amount: 2500 }))).toBe('Refund $2,500')
    expect(reasonsLine(line('refund_grant', 0, { amount: 0 }))).toBe('')
  })
})
