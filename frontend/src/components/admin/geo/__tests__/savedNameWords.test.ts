import { describe, expect, it } from 'vitest'

import type { SavedNameItem } from '../../../../types/api-generated'
import { savedLine, undoWords } from '../savedNameWords'

const MERGE: SavedNameItem = {
  id: 'ov1',
  kind: 'merge',
  name: 'Oakwood Academy',
  becomes: 'Oakwood Day School',
  year: 2027,
  counts_from: 2026,
  saved_at: '2026-03-02T06:05:00Z',
  saved_by: null,
  replaced: false,
  kept_from: null,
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

const kept = (kind: 'approval' | 'rejection', fields: Partial<SavedNameItem> = {}) => ({
  ...MERGE,
  kind,
  becomes: MERGE.name,
  changes: [{ seasons: [2027, 2026], moves: [] }],
  ...fields,
})

describe('savedLine', () => {
  it('says what was done, the camp day it was saved and its season', () => {
    // 06:05 UTC on Mar 2 is still Mar 1 at camp.
    expect(savedLine(MERGE)).toBe('Merged Mar 1, 2026 · from season 2026 on')
    expect(savedLine({ ...MERGE, kind: 'mapping', year: 2026, counts_from: 2025 })).toBe(
      'Mapped Mar 1, 2026 · from season 2025 on'
    )
    expect(savedLine({ ...MERGE, kind: 'rename' })).toBe(
      'Renamed Mar 1, 2026 · from season 2026 on'
    )
    expect(savedLine(kept('approval'))).toBe('Approved Mar 1, 2026 · from season 2026 on')
    expect(savedLine(kept('rejection'))).toBe('Rejected Mar 1, 2026 · from season 2026 on')
  })

  it('says who saved it when the log knows', () => {
    expect(savedLine({ ...MERGE, saved_by: 'Emma Johnson' })).toBe(
      'Merged Mar 1, 2026 by Emma Johnson · from season 2026 on'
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
      '“Oakwood Day School” was made by this rename. It leaves the known places and the map right away, and if anyone is still counted as it, it is among the names to match.'
    )
    expect(undoWords({ ...rename, drops_spot: false }).also[0]).toBe(
      '“Oakwood Day School” was made by this rename. It leaves the known places right away, and if anyone is still counted as it, it is among the names to match.'
    )
    expect(undoWords({ ...rename, drops_name: false }).also[0]).toBe(
      '“Oakwood Day School” leaves the map right away: this rename gave it its spot.'
    )
  })
})

describe('undoing an approval', () => {
  it('takes the name off the known places at once', () => {
    expect(undoWords(kept('approval', { drops_name: true, saved_by: 'Emma Johnson' }))).toEqual({
      title: 'Undo this approval?',
      what: '“Oakwood Academy” was approved on Mar 1, 2026 by Emma Johnson.',
      changes: [
        {
          when: 'Right away:',
          lines: [
            '“Oakwood Academy” is not a known place any more and is back among the names to match.',
            'Campers still count as it.',
          ],
        },
      ],
      also: ['What families wrote stays as it is. The undo goes in the Audit Log.'],
    })
  })

  it.each<[string, Partial<SavedNameItem>, string[]]>([
    [
      'its spots go with it',
      { drops_name: true, drops_spot: true },
      [
        '“Oakwood Academy” is not a known place any more and is back among the names to match.',
        'It leaves the map: the spot saved for it goes too.',
        'Campers still count as it.',
      ],
    ],
    [
      'the place list has it anyway',
      {},
      ['“Oakwood Academy” stays a known place: it is on the place list.'],
    ],
    [
      'another choice makes it a place too',
      { kept_from: 2025 },
      ['Nothing changes. Another saved choice keeps “Oakwood Academy” a known place.'],
    ],
    [
      'another choice keeps the name, but the spot was on this one',
      { kept_from: 2025, drops_spot: true },
      [
        'Another saved choice keeps “Oakwood Academy” a known place.',
        'It leaves the map: the spot saved for it goes too.',
      ],
    ],
    [
      'another choice makes it a place from a later season on',
      { kept_from: 2028, drops_name: true },
      [
        'In 2026 and 2027 “Oakwood Academy” is not a known place any more and is back among the names to match.',
        'From season 2028 on another saved choice keeps it a known place.',
        'Campers still count as it.',
      ],
    ],
    [
      'it was merged away since',
      { replaced: true, drops_name: true },
      ['Nothing changes. A later choice about “Oakwood Academy” counts instead.'],
    ],
    [
      'it was merged away since, and its spot goes',
      { replaced: true, drops_name: true, drops_spot: true },
      ['A later choice about “Oakwood Academy” counts instead.', 'The spot saved for it goes too.'],
    ],
  ])('%s', (_name, fields, lines) => {
    expect(undoWords(kept('approval', fields)).changes).toEqual([{ when: 'Right away:', lines }])
  })
})

describe('undoing a rejection', () => {
  it('brings the name back to the page with the next sync', () => {
    expect(undoWords(kept('rejection', { unchanged_seasons: [2024, 2025] }))).toEqual({
      title: 'Undo this rejection?',
      what: '“Oakwood Academy” was rejected on Mar 1, 2026.',
      changes: [
        {
          when: 'After the next sync, in 2027 and 2026:',
          lines: ['“Oakwood Academy” is back on this page, if campers still count as it.'],
        },
      ],
      also: [
        '2024 and 2025 are closed and keep the names they have.',
        'What families wrote stays as it is. The undo goes in the Audit Log.',
      ],
    })
    expect(undoWords(kept('rejection', { unchanged_seasons: [2025] })).also[0]).toBe(
      // It may still be on that page: a rejection saved for 2026 reaches a closed 2025 only when Normalize Geo is run.
      '2025 is closed and keeps the names it has.'
    )
  })

  it('says so when it was rejected twice', () => {
    expect(undoWords(kept('rejection', { kept_from: 2025 })).changes[0]?.lines).toEqual([
      'Nothing changes. “Oakwood Academy” was rejected another time too.',
    ])
  })

  it('says which seasons change when it was rejected again for a later one', () => {
    const changes = [2027, 2026].map((year) => ({ seasons: [year], moves: [] }))
    expect(undoWords(kept('rejection', { kept_from: 2027, changes })).changes).toEqual([
      {
        when: 'After the next sync, in 2027:',
        lines: ['Nothing changes. “Oakwood Academy” was rejected another time too.'],
      },
      {
        when: 'After the next sync, in 2026:',
        lines: ['“Oakwood Academy” is back on this page, if campers still count as it.'],
      },
    ])
  })
})
