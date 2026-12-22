import { describe, expect, it } from 'vitest'
import { session, unlinked } from '../../test/explorerSession'
import { changedSessions } from './changedSessions'

const a = session(2026, 9100001, { prev: [], state: 'new' })
const b = session(2027, 9100001)
const ids = (before: Parameters<typeof changedSessions>[0], after: typeof before) =>
  changedSessions(before, after).map((s) => s.id)

describe('changedSessions', () => {
  it('is empty when a refetch brings the same sessions back', () => {
    expect(ids([a, b], [{ ...a }, { ...b, prev: [...b.prev] }])).toEqual([])
  })

  it('names a session whose link changed, as it is now', () => {
    const now = unlinked(2027, 9100001)
    expect(changedSessions([a, b], [a, now])).toEqual([now])
  })

  it('names one that was kept, marked, or moved to another season', () => {
    const check = session(2027, 9100001, { check: 'renamed' })
    expect(ids([check], [b])).toEqual([b.id])
    expect(ids([b], [{ ...b, kept: true, link: 'hand' }])).toEqual([b.id])
    expect(ids([b], [{ ...b, state: 'marker', marker: 'placeholder' }])).toEqual([b.id])
    expect(ids([b], [{ ...b, season: 2026 }])).toEqual([b.id])
  })

  it('says nothing for what a card does not show as a link, or for a session that came or went', () => {
    expect(ids([b], [{ ...b, key: 'SUM:x', role: 'part', order: 4, name: 'Session Z' }])).toEqual(
      []
    )
    expect(ids([a], [a, b])).toEqual([])
    expect(ids([a, b], [a])).toEqual([])
  })
})
