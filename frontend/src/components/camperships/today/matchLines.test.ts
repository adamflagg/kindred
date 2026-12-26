/** Today names the late match and the outside-grant-plus-match flag: ranked with the registrar's lines, opened, worded. */
import { describe, expect, it } from 'vitest'

import { REQUEST_VIEWS } from '../requests/views'
import { line } from './todayFixtures'
import { LINE_WORDS, rankLines, reasonsLine, REGISTRAR_ORDER } from './todayModel'
import { openHref } from './TodayTodos'

const VIEW = { year: 2027, asOf: { kind: 'live' } } as const

describe('today names the late match line', () => {
  it('ranks the late match and the two-sources flag among the registrar lines, ahead of To place', () => {
    expect(REGISTRAR_ORDER).toContain('late_match')
    expect(REGISTRAR_ORDER).toContain('ohc_both')
    expect(REGISTRAR_ORDER.indexOf('late_match')).toBeLessThan(REGISTRAR_ORDER.indexOf('to_place'))
    expect(REGISTRAR_ORDER.indexOf('ohc_both')).toBeLessThan(REGISTRAR_ORDER.indexOf('to_place'))
    const { top } = rankLines([line('late_match', 1), line('ohc_both', 2)], REGISTRAR_ORDER)
    expect(top.map((l) => l.key)).toEqual(['late_match', 'ohc_both'])
  })

  it('opens the late match in Needs an offer, and the flag at exactly the requests it counts', () => {
    const needsOffer = REQUEST_VIEWS.find((v) => v.key === 'needs_offer')?.slug ?? ''
    expect(needsOffer).not.toBe('')
    expect(openHref('late_match', VIEW)).toBe(`/aid/requests?view=${needsOffer}&year=2027`)
    expect(openHref('ohc_both', VIEW)).toBe('/aid/requests?today=ohc_both&year=2027')
  })

  it('words the two lines, and the late match as a Needs an offer reason', () => {
    expect(LINE_WORDS.late_match).toBe('Late match needs an offer')
    expect(LINE_WORDS.ohc_both).toBe('An outside grant and the match on one camper')
    const needs = line('needs_offer', 2, {
      reasons: [{ code: 'late_match', items: 1, families: 1 }],
    })
    expect(reasonsLine(needs)).toBe('Late match 1')
  })
})
