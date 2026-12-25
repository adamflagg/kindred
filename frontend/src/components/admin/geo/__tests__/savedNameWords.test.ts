import { describe, expect, it } from 'vitest'

import type { SavedNameItem } from '../../../../types/api-generated'
import { savedLine, undoWords } from '../savedNameWords'

const MERGE: SavedNameItem = {
  id: 'ov1',
  kind: 'merge',
  name: 'Oakwood Academy',
  becomes: 'Oakwood Day School',
  year: 2026,
  saved_at: '2026-03-02T06:05:00Z',
  replaced: false,
  changes: [
    {
      seasons: [2026],
      moves: [{ name: 'Oakwood Academy', now: 'Oakwood Day School', after: null }],
    },
  ],
  unchanged_seasons: [],
  stays: [],
  drops_name: false,
  drops_spot: false,
}

describe('savedLine', () => {
  it('says what was done, the camp day it was saved and its season', () => {
    // 06:05 UTC on Mar 2 is still Mar 1 at camp.
    expect(savedLine(MERGE)).toBe('Merged Mar 1, 2026 · from season 2026 on')
    expect(savedLine({ ...MERGE, kind: 'mapping', year: 2025 })).toBe(
      'Mapped Mar 1, 2026 · from season 2025 on'
    )
    expect(savedLine({ ...MERGE, kind: 'rename' })).toBe(
      'Renamed Mar 1, 2026 · from season 2026 on'
    )
  })
})

describe('undoWords', () => {
  it('asks about the one choice and says when the name goes back', () => {
    expect(undoWords(MERGE)).toEqual({
      title: 'Undo this merge?',
      what: '“Oakwood Academy” was merged into “Oakwood Day School” on Mar 1, 2026.',
      changes: [
        {
          when: 'After the next sync, in 2026:',
          lines: [
            '“Oakwood Academy” stops counting as “Oakwood Day School” and goes back to what it was before.',
          ],
        },
      ],
      also: ['What families wrote stays as it is. The undo goes in the Audit Log.'],
    })
  })

  it.each([
    ['mapping', 'Undo this mapping?', '“Oakwood Academy” was mapped to “Oakwood Day School”'],
    ['rename', 'Undo this rename?', '“Oakwood Academy” was renamed to “Oakwood Day School”'],
  ] as const)('names a %s for what it is', (kind, title, what) => {
    const words = undoWords({ ...MERGE, kind })
    expect(words.title).toBe(title)
    expect(words.what).toBe(`${what} on Mar 1, 2026.`)
  })

  it('names both seasons, and the closed ones that stay', () => {
    const words = undoWords({
      ...MERGE,
      changes: [{ ...MERGE.changes[0]!, seasons: [2026, 2025] }],
      unchanged_seasons: [2023, 2024],
    })
    expect(words.changes[0]?.when).toBe('After the next sync, in 2026 and 2025:')
    expect(words.also[0]).toBe('2023 and 2024 are closed and keep the names they have.')
  })

  it.each([
    [[2024], '2024 is closed and keeps the names it has.'],
    [[2021, 2022, 2023, 2024], '2021 to 2024 are closed and keep the names they have.'],
  ])('says it for closed seasons %s', (unchanged_seasons, line) => {
    expect(undoWords({ ...MERGE, unchanged_seasons }).also[0]).toBe(line)
  })

  it('says which other choice a name goes to', () => {
    const words = undoWords({
      ...MERGE,
      changes: [
        {
          seasons: [2026],
          moves: [{ name: 'The Oaks', now: 'Oakwood Day School', after: 'Oakwood Academy' }],
        },
      ],
    })
    expect(words.changes[0]?.lines).toEqual([
      '“The Oaks” counts as “Oakwood Academy” instead of “Oakwood Day School”, by another saved choice.',
    ])
  })

  it('says when another choice decides, season by season', () => {
    const words = undoWords({
      ...MERGE,
      changes: [
        { seasons: [2026], moves: [] },
        { seasons: [2025], moves: MERGE.changes[0]!.moves },
      ],
    })
    expect(words.changes.map((c) => [c.when, c.lines.length])).toEqual([
      ['After the next sync, in 2026:', 1],
      ['After the next sync, in 2025:', 1],
    ])
    expect(words.changes[0]?.lines).toEqual([
      // Not "a later choice": an older one can give the same name.
      'Nothing changes. Another saved choice decides what “Oakwood Academy” counts as.',
    ])
  })

  it.each([
    [['The Oaks'], '“The Oaks” still counts as “Oakwood Day School”: it has its own saved choice.'],
    [
      ['The Oaks', 'Oakwd', 'OA'],
      '“The Oaks”, “Oakwd” and “OA” still count as “Oakwood Day School”: they have their own saved choices.',
    ],
  ])('names what stays: %s', (stays, line) => {
    expect(undoWords({ ...MERGE, stays }).also[0]).toBe(line)
  })

  it('says a place the rename made goes with it', () => {
    const rename: SavedNameItem = { ...MERGE, kind: 'rename', drops_name: true, drops_spot: true }
    expect(undoWords(rename).also[0]).toBe(
      '“Oakwood Day School” was made by this rename. It leaves the known places and the map right away, and anyone still counted as it shows under Unresolved.'
    )
    expect(undoWords({ ...rename, drops_spot: false }).also[0]).toBe(
      '“Oakwood Day School” was made by this rename. It leaves the known places right away, and anyone still counted as it shows under Unresolved.'
    )
    expect(undoWords({ ...rename, drops_name: false }).also[0]).toBe(
      '“Oakwood Day School” leaves the map right away: this rename gave it its spot.'
    )
  })
})
