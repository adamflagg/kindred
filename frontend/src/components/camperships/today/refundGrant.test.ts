/**
 * Owner ruling 2026-12-21: a full-cost partner pays per camper who attends, so when that camper cancels the camp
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

  // Owner 2026-12-21: from Oct 1 the server says the refund is due soon; after Oct 30, overdue.
  const busy = [
    line('needs_offer', 1),
    line('grants', 1),
    line('waiting_on_family', 1, { overdue: true }),
    line('holds', 1),
    line('not_reconciled', 1),
    line('to_reverse', 1),
  ]
  const ranked = (over: Parameters<typeof line>[2]) => {
    const { top, rest } = rankLines([...busy, line('refund_grant', 1, over)], REGISTRAR_ORDER)
    return { top: top.map((l) => l.key), rest: rest.map((l) => l.key) }
  }

  it('keeps its fixed place, under Everything else on a busy day, until it is due soon', () => {
    expect(ranked({}).rest).toEqual(['to_reverse', 'refund_grant'])
  })

  it('rises into the top five once due soon, after the overdue lines, and the fifth line gives way', () => {
    expect(ranked({ due_soon: true })).toEqual({
      top: ['waiting_on_family', 'refund_grant', 'needs_offer', 'grants', 'holds'],
      rest: ['not_reconciled', 'to_reverse'],
    })
  })

  it('is among the overdue lines once overdue', () => {
    expect(ranked({ overdue: true }).top.slice(0, 2)).toEqual(['waiting_on_family', 'refund_grant'])
  })

  it('does not rise with nothing to refund', () => {
    const { top } = rankLines([line('refund_grant', 0, { due_soon: true })], REGISTRAR_ORDER)
    expect(top).toEqual([])
  })

  it('is worded with its deadline, and opens exactly the requests it counts', () => {
    expect(LINE_WORDS.refund_grant).toBe('Cancelled: refund by Oct 30')
    expect(openHref('refund_grant', VIEW)).toBe('/aid/requests?today=refund_grant&year=2027')
  })

  it('says in its Why how much to refund in all', () => {
    expect(reasonsLine(line('refund_grant', 2, { amount: 2500 }))).toBe('Refund $2,500')
    expect(reasonsLine(line('refund_grant', 0, { amount: 0 }))).toBe('')
  })
})
