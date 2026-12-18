import { describe, expect, it } from 'vitest'
import type { PriorYearSessionSummary } from '../types/velocity'
import { buildPriorSessionMap } from './mergePriorSummaries'

const sum = (over: Partial<PriorYearSessionSummary>): PriorYearSessionSummary => ({
  year: 2025,
  session_name: 'Session A',
  session_cm_id: 9100001,
  current_session_cm_id: 9100010,
  enrolled_at_current_week: 10,
  final_enrolled: 20,
  ...over,
})

describe('buildPriorSessionMap', () => {
  it('keeps one summary per current session and never adds two together', () => {
    const first = sum({ session_cm_id: 9100001, final_enrolled: 30, enrolled_at_current_week: 3 })
    const map = buildPriorSessionMap(
      [
        first,
        sum({ session_cm_id: 9100002, final_enrolled: 12, enrolled_at_current_week: 2 }),
        sum({ session_cm_id: 9100003, final_enrolled: 8, enrolled_at_current_week: 1 }),
      ],
      2025
    )
    expect(map.size).toBe(1)
    expect(map.get(9100010)).toEqual(first)
  })

  it('leaves a key seen once unchanged and ignores other years', () => {
    const only = sum({ current_session_cm_id: 9100011 })
    const map = buildPriorSessionMap(
      [only, sum({ year: 2024, current_session_cm_id: 9100011 })],
      2025
    )
    expect(map.get(9100011)).toEqual(only)
  })

  it('skips a summary with no match id: a session is never paired by its name', () => {
    const map = buildPriorSessionMap(
      [sum({ current_session_cm_id: null, session_name: 'Session B', final_enrolled: 9 })],
      2025
    )
    expect(map.size).toBe(0)
  })
})
