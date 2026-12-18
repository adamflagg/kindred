import { describe, expect, it } from 'vitest'
import type { PriorYearSessionSummary } from '../types/velocity'
import { buildPriorSessionMap, mergePriorSummaries } from './mergePriorSummaries'

const sum = (over: Partial<PriorYearSessionSummary>): PriorYearSessionSummary => ({
  year: 2025,
  session_name: 'Session A',
  session_cm_id: 9100001,
  current_session_cm_id: 9100010,
  enrolled_at_current_week: 10,
  final_enrolled: 20,
  ...over,
})

describe('mergePriorSummaries', () => {
  it("adds the counts and keeps the first summary's name and ids", () => {
    const merged = mergePriorSummaries(
      sum({
        session_name: 'Parent',
        session_cm_id: 9100001,
        enrolled_at_current_week: 5,
        final_enrolled: 30,
      }),
      sum({
        session_name: 'Route 1',
        session_cm_id: 9100002,
        enrolled_at_current_week: 7,
        final_enrolled: 12,
      })
    )
    expect(merged.final_enrolled).toBe(42)
    expect(merged.enrolled_at_current_week).toBe(12)
    expect(merged.session_name).toBe('Parent')
    expect(merged.session_cm_id).toBe(9100001)
  })

  it('keeps a missing at-current-week figure missing only when both are missing', () => {
    const none = mergePriorSummaries(
      sum({ enrolled_at_current_week: null }),
      sum({ enrolled_at_current_week: null })
    )
    expect(none.enrolled_at_current_week).toBeNull()
    const one = mergePriorSummaries(
      sum({ enrolled_at_current_week: null }),
      sum({ enrolled_at_current_week: 4 })
    )
    expect(one.enrolled_at_current_week).toBe(4)
  })
})

describe('buildPriorSessionMap', () => {
  it('sums a parent and two routes that all point at one current session', () => {
    const map = buildPriorSessionMap(
      [
        sum({ session_cm_id: 9100001, final_enrolled: 30, enrolled_at_current_week: 3 }),
        sum({ session_cm_id: 9100002, final_enrolled: 12, enrolled_at_current_week: 2 }),
        sum({ session_cm_id: 9100003, final_enrolled: 8, enrolled_at_current_week: 1 }),
      ],
      2025
    )
    expect(map.size).toBe(1)
    expect(map.get(9100010)?.final_enrolled).toBe(50)
    expect(map.get(9100010)?.enrolled_at_current_week).toBe(6)
  })

  it('leaves a key seen once unchanged and ignores other years', () => {
    const only = sum({ current_session_cm_id: 9100011 })
    const map = buildPriorSessionMap(
      [only, sum({ year: 2024, current_session_cm_id: 9100011 })],
      2025
    )
    expect(map.get(9100011)).toEqual(only)
  })

  it('still keys by the canonical name when there is no match id', () => {
    const map = buildPriorSessionMap(
      [sum({ current_session_cm_id: null, session_name: 'Session B', final_enrolled: 9 })],
      2025
    )
    expect(map.get('Session B')?.final_enrolled).toBe(9)
  })

  it('merges only by match id: a name-keyed summary stays the object it was, the last one winning', () => {
    // The pace card claims summaries by object identity, so a merged copy would leave both name-keyed
    // originals unclaimed and list them again under "not offered" (or fold them twice).
    const first = sum({ current_session_cm_id: null, session_name: 'Session B', final_enrolled: 9 })
    const last = sum({ current_session_cm_id: null, session_name: 'Session B', final_enrolled: 4 })
    const map = buildPriorSessionMap([first, last], 2025)
    expect(map.get('Session B')).toBe(last)
  })
})
