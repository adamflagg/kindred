import { describe, expect, it } from 'vitest'
import { historyGapNotes } from './velocityHistoryGap'

describe('historyGapNotes', () => {
  it('speaks of one camper in the singular', () => {
    expect(historyGapNotes([{ year: 2027, unseen_count: 1 }], 3, 2027)).toEqual([
      {
        n: 3,
        text: "1 cancellation this season is a camper with no boy/girl answer, so it's in the total but not in these lines.",
      },
    ])
  })

  it('names the season when only the compared one has a gap', () => {
    const notes = historyGapNotes(
      [
        { year: 2027, unseen_count: 0 },
        { year: 2026, unseen_count: 4 },
      ],
      1,
      2027
    )
    expect(notes.map((note) => note.text)).toEqual([
      "2026: 4 cancellations this season are campers with no boy/girl answer, so they're in the total but not in these lines.",
    ])
  })
})
