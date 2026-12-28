import { describe, it, expect } from 'vitest'
import { resolveWeekOffset } from './resolveWeekOffset'
import type { Opening, WeekOption } from '../types/forecast'

function makeOption(week: number, isToday = false): WeekOption {
  return {
    week_number: week,
    day_offset: isToday ? week * 7 - 3 : week * 7 - 1, // today has exact offset
    label: `Week ${week}`,
    is_today: isToday,
  }
}

describe('resolveWeekOffset', () => {
  it('returns undefined when no new options', () => {
    expect(resolveWeekOffset(null, [], null)).toBeUndefined()
  })

  it('returns undefined when on Today and new year has Today', () => {
    const options = [makeOption(19, true), makeOption(18), makeOption(17)]
    expect(resolveWeekOffset(null, options, 19)).toBeUndefined()
  })

  it('maps Today to equivalent week in past season', () => {
    // Past season (no Today), todayWeek=19 from current season
    const options = [makeOption(41), makeOption(20), makeOption(19), makeOption(18), makeOption(1)]
    // Should map to week 19
    expect(resolveWeekOffset(null, options, 19)).toBe(options[2]!.day_offset)
  })

  it('maps Today to closest week when exact week missing in past season', () => {
    // todayWeek=42 but past season caps at 41
    const options = [makeOption(41), makeOption(40), makeOption(39)]
    expect(resolveWeekOffset(null, options, 42)).toBe(options[0]!.day_offset)
  })

  it('returns undefined when todayWeek not yet loaded (waits)', () => {
    // Past season, todayWeek still null → don't remap yet
    const options = [makeOption(41), makeOption(40), makeOption(39)]
    expect(resolveWeekOffset(null, options, null)).toBeUndefined()
  })

  it('returns undefined when dayOffset matches an existing option', () => {
    const options = [makeOption(19, true), makeOption(18), makeOption(17)]
    // day_offset for week 18 = 18*7-1 = 125
    expect(resolveWeekOffset(125, options, 19)).toBeUndefined()
  })

  it('returns closest week offset when dayOffset has no exact match', () => {
    // Past season with weeks 41,40,39 — user had dayOffset=154 (Today exact for week 22)
    const options = [makeOption(41), makeOption(40), makeOption(39)]
    // dayOffset 154 → week ~22 → closest to 39
    expect(resolveWeekOffset(154, options, 19)).toBe(options[2]!.day_offset)
  })

  it('returns closest week for mid-range mismatch', () => {
    const options = [makeOption(41), makeOption(20), makeOption(10), makeOption(1)]
    // dayOffset 132 → week ~19 → closest to 20
    expect(resolveWeekOffset(132, options, 19)).toBe(options[1]!.day_offset)
  })
})

describe('a week that is the one today is in', () => {
  // A past season lists the whole week, so its last day is what coming from today lands on there
  const lastDay = makeOption(19).day_offset

  it('goes back to Today in the live season, mid-week', () => {
    const live = [makeOption(19, true), makeOption(18), makeOption(17)]
    expect(resolveWeekOffset(lastDay, live, 19)).toBeNull()
  })

  it("goes back to Today on the week's last day, when the two days are the same", () => {
    const live = [{ ...makeOption(19, true), day_offset: lastDay }, makeOption(18)]
    expect(resolveWeekOffset(lastDay, live, 19)).toBeNull()
  })

  it('goes to Today from a week the live season has not reached', () => {
    const live = [makeOption(19, true), makeOption(18)]
    expect(resolveWeekOffset(makeOption(40).day_offset, live, 19)).toBeNull()
  })
})

describe('a season with nothing to pick from', () => {
  it('drops a week or an opening picked in another season', () => {
    expect(resolveWeekOffset(34, [], null)).toBeNull()
    expect(resolveWeekOffset('early', [], null)).toBeNull()
  })
})

function makeWeek0Option(): WeekOption {
  return {
    week_number: 0,
    day_offset: -1,
    label: 'Week 0 · Nov 5–11 (Pre-Reg)',
    is_today: false,
  }
}

describe('Week 0 support', () => {
  it('preserves day_offset -1 when Week 0 option exists', () => {
    const options = [makeOption(19, true), makeOption(18), makeOption(1), makeWeek0Option()]
    expect(resolveWeekOffset(-1, options, 19)).toBeUndefined()
  })

  it('maps to Week 1 when switching to year without Week 0', () => {
    const options = [makeOption(41), makeOption(20), makeOption(1)]
    const result = resolveWeekOffset(-1, options, 19)
    expect(result).toBe(options[2]!.day_offset)
  })

  it('keeps Week 1 when switching to year with Week 0', () => {
    const options = [makeOption(19, true), makeOption(1), makeWeek0Option()]
    expect(resolveWeekOffset(6, options, 19)).toBeUndefined()
  })
})

describe('Day 1 of an opening', () => {
  const dayOne = (opening: Opening, day_offset: number): WeekOption => ({
    week_number: Math.floor(day_offset / 7) + 1,
    day_offset,
    label: `${opening} Day 1`,
    is_today: false,
    opening,
  })
  const past = [
    dayOne('open', 15),
    dayOne('early', 8),
    makeOption(20),
    makeOption(3),
    makeOption(2),
  ]

  it('stays on the same opening in another season', () => {
    expect(resolveWeekOffset('early', past, 19)).toBeUndefined()
  })

  it('goes to Today when a live season has not reached that opening', () => {
    const live = [makeOption(2, true), dayOne('priority', 1), makeOption(1)]
    expect(resolveWeekOffset('open', live, 2)).toBeNull()
  })

  it("goes to the week today is in when a past season never had that opening, once that's known", () => {
    expect(resolveWeekOffset('priority', past, null)).toBeUndefined()
    expect(resolveWeekOffset('priority', past, 19)).toBe(makeOption(20).day_offset)
  })

  it('never lands a week on Day 1 of an opening', () => {
    // The week's end is not on this list, though an opening's Day 1 is on that day and in that week
    expect(resolveWeekOffset(15, past, 19)).toBe(makeOption(3).day_offset)
    expect(resolveWeekOffset(null, past, 3)).toBe(makeOption(3).day_offset)
  })
})

describe('Final', () => {
  // As the server sends it: on the last week's number, with today's day
  const final: WeekOption = {
    week_number: 41,
    day_offset: 410,
    label: 'Final',
    is_today: false,
    is_final: true,
  }
  const past = [makeOption(41), makeOption(20), makeOption(19), final]

  it('stays picked in another season that is over', () => {
    expect(resolveWeekOffset('final', past, 19)).toBeUndefined()
  })

  it('goes to Today in the live season, which has no final yet', () => {
    expect(resolveWeekOffset('final', [makeOption(19, true), makeOption(18)], 19)).toBeNull()
  })

  it('is never what a week or Today lands on', () => {
    expect(resolveWeekOffset(null, past, 42)).toBe(makeOption(41).day_offset)
    expect(resolveWeekOffset(final.day_offset, past, 19)).toBe(makeOption(41).day_offset)
  })
})

describe('a season that has its own Today while a newer one signs up', () => {
  const older = [makeOption(54, true), makeOption(53), makeOption(20), makeOption(3), makeOption(1)]

  it("opens on the newest season's week, not on its own Today", () => {
    expect(resolveWeekOffset(null, older, 3, true)).toBe(makeOption(3).day_offset)
  })

  it('stays as it is while the week of the newest season is not known, or there is none', () => {
    expect(resolveWeekOffset(null, older, null, true)).toBeUndefined()
  })

  it('keeps Today when it is picked, and calls it by name', () => {
    expect(resolveWeekOffset('today', older, 3, true)).toBeUndefined()
    expect(resolveWeekOffset(makeOption(54).day_offset, older, 3, true)).toBe('today')
    expect(resolveWeekOffset(makeOption(58).day_offset, older, 3, true)).toBe('today')
    expect(resolveWeekOffset('final', older, 3, true)).toBe('today')
  })

  it('goes back to nothing picked in the newest season', () => {
    expect(resolveWeekOffset('today', [makeOption(3, true), makeOption(2)], 3)).toBeNull()
  })

  it("goes to the newest season's week for an opening it never had", () => {
    expect(resolveWeekOffset('early', older, 3, true)).toBe(makeOption(3).day_offset)
  })
})
