import { describe, expect, it } from 'vitest'
import {
  buildSessionLineageMap,
  holdsSession,
  sameSessionIn,
  slotAsked,
  slotOf,
  type SessionLineageEntry,
} from './sessionLineage'

// Fictional entries as the server serves them (GET /api/metrics/session-lineages). The keys are
// opaque: the server already resolved rows, inheritance and the id-lineage type scope.
const entry = (
  year: number,
  cm_id: number,
  key: string,
  role: SessionLineageEntry['role'] = 'member',
  position = year
): SessionLineageEntry => ({ year, cm_id, key, role, position })

const MAP = buildSessionLineageMap([
  // Session A (2024-25) renamed Session B with a new id in 2026: one lineage.
  entry(2024, 9100001, 'SUM:ALPHA'),
  entry(2025, 9100001, 'SUM:ALPHA'),
  entry(2026, 9100002, 'SUM:ALPHA'),
  // A program run as one session, then as a parent and two routes, then as one again.
  entry(2024, 9100010, 'TLI:ONE'),
  entry(2025, 9100010, 'TLI:ONE', 'part'),
  entry(2025, 9100011, 'TLI:ONE', 'part'),
  entry(2025, 9100012, 'TLI:ONE', 'part'),
  entry(2026, 9100013, 'TLI:ONE'),
  // An empty shell and a second copy: never pair, never a target.
  entry(2025, 9100020, 'TEEN:RETREAT', 'placeholder'),
  entry(2025, 9100021, 'SUM:ALPHA', 'duplicate'),
  // A retreat filed a season late: position 2025, year 2026.
  entry(2024, 9100030, 'TEEN:WINTER'),
  entry(2026, 9100031, 'TEEN:WINTER', 'member', 2025),
  // Same name, unrelated ids: nothing joins them.
  entry(2025, 9100040, 'ID:9100040|main'),
  entry(2026, 9100041, 'ID:9100041|main'),
])

describe('sameSessionIn', () => {
  it('finds a renamed session in either direction', () => {
    expect(sameSessionIn(MAP, 2026, 9100002, 2025)).toEqual([9100001])
    expect(sameSessionIn(MAP, 2025, 9100001, 2026)).toEqual([9100002])
    expect(sameSessionIn(MAP, 2026, 9100002, 2024)).toEqual([9100001])
  })

  it('answers every part of a program in parts', () => {
    expect(sameSessionIn(MAP, 2026, 9100013, 2025)).toEqual([9100010, 9100011, 9100012])
    expect(sameSessionIn(MAP, 2025, 9100011, 2024)).toEqual([9100010])
  })

  it('reaches every part when asked from one part in its own season', () => {
    expect(sameSessionIn(MAP, 2025, 9100012, 2025)).toEqual([9100010, 9100011, 9100012])
  })

  it('gives nothing for a placeholder or a duplicate, and never returns one', () => {
    expect(sameSessionIn(MAP, 2025, 9100020, 2024)).toEqual([])
    expect(sameSessionIn(MAP, 2025, 9100021, 2026)).toEqual([])
    expect(sameSessionIn(MAP, 2026, 9100002, 2025)).not.toContain(9100021)
  })

  it('reads the position, not the filed year', () => {
    expect(sameSessionIn(MAP, 2024, 9100030, 2025)).toEqual([9100031])
    expect(sameSessionIn(MAP, 2026, 9100031, 2024)).toEqual([9100030])
    expect(sameSessionIn(MAP, 2024, 9100030, 2026)).toEqual([])
  })

  it('gives nothing for a session the map does not hold, or a season with no member', () => {
    expect(sameSessionIn(MAP, 2025, 9199999, 2024)).toEqual([])
    expect(sameSessionIn(MAP, 2026, 9100041, 2025)).toEqual([])
  })

  it('gives nothing from an empty map', () => {
    expect(sameSessionIn(buildSessionLineageMap([]), 2026, 9100002, 2025)).toEqual([])
  })
})

describe('slotAsked and slotOf', () => {
  it('match exactly when sameSessionIn would pair the two', () => {
    expect(slotAsked(MAP, 2026, 9100002, 2025)).toBe(slotOf(MAP, 2025, 9100001))
    expect(slotAsked(MAP, 2026, 9100013, 2025)).toBe(slotOf(MAP, 2025, 9100011))
    expect(slotAsked(MAP, 2026, 9100013, 2025)).not.toBe(slotOf(MAP, 2024, 9100010))
    expect(slotAsked(MAP, 2026, 9100041, 2025)).not.toBe(slotOf(MAP, 2025, 9100040))
  })

  it('are null for a session that never pairs', () => {
    expect(slotOf(MAP, 2025, 9100020)).toBeNull()
    expect(slotOf(MAP, 2025, 9100021)).toBeNull()
    expect(slotAsked(MAP, 2025, 9100021, 2024)).toBeNull()
    expect(slotOf(MAP, 2025, 9199999)).toBeNull()
  })
})

describe('holdsSession', () => {
  const map = buildSessionLineageMap([
    entry(2026, 9100001, 'SUM:A'),
    entry(2026, 9100002, 'SUM:B', 'placeholder'),
  ])

  it('says whether the map files a session under that season, whatever its role', () => {
    expect(holdsSession(map, 2026, 9100001)).toBe(true)
    expect(holdsSession(map, 2026, 9100002)).toBe(true)
  })

  it('is false for a session it does not hold, or the same id in another season', () => {
    expect(holdsSession(map, 2026, 9100003)).toBe(false)
    expect(holdsSession(map, 2025, 9100001)).toBe(false)
  })
})
