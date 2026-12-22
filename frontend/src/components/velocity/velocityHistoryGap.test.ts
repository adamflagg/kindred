import { describe, expect, it } from 'vitest'
import { historyGapNotes } from './velocityHistoryGap'

describe('historyGapNotes', () => {
  it('speaks of one camper in the singular', () => {
    expect(historyGapNotes([{ year: 2027, unseen_count: 1 }], 3)).toEqual([
      {
        n: 3,
        text: "1 cancellation this season is a camper with no boy/girl answer, so it's in the total but not in these lines.",
      },
    ])
  })
})
