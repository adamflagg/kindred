import { describe, expect, it } from 'vitest'

import type { ApiAidWeekFeed } from '../../../types/api-types'
import { weekFeedMark } from './weekFeedMarks'

const MARKS: ReadonlyArray<[ApiAidWeekFeed['kind'], string, 'up' | 'info' | 'warn']> = [
  ['posted', '✓', 'up'],
  ['accepted', '↩', 'up'],
  ['approved', '✓', 'up'],
  ['grant', '＋', 'info'],
  ['overdue', '!', 'warn'],
  ['funder', '✎', 'up'],
  ['section', '✎', 'up'],
]

describe('weekFeedMark', () => {
  it.each(MARKS)('marks a %s line', (kind, glyph, tone) => {
    const item = { kind, at: '2026-07-01T00:00:00Z', words: 'x' } as ApiAidWeekFeed
    expect(weekFeedMark(item)).toEqual({ glyph, tone })
  })
})
