import { describe, it, expect } from 'vitest'
import { matchSessionInYear, matchStaleSession } from './resolveSessionForYear'
import { lineageMap } from '../test/lineageFixtures'
import type { MetricsSession } from '../hooks/useMetricsSessions'

const s = (cm_id: number, name: string): MetricsSession => ({
  cm_id,
  name,
  session_type: 'embedded',
  start_date: '2026-06-15',
  end_date: '2026-06-20',
})

// Session A (9100001, 2025) renamed Session B (9100002, 2026) and back to Session A (9100001)
// in 2027: one lineage. Session C keeps its id. Session D 2025 and a new Session D 2026 share a
// name and nothing else.
const LINEAGES = lineageMap([
  { year: 2025, cm_id: 9100001, type: 'embedded', key: 'SUM:ALPHA' },
  { year: 2026, cm_id: 9100002, type: 'embedded', key: 'SUM:ALPHA' },
  { year: 2027, cm_id: 9100001, type: 'embedded', key: 'SUM:ALPHA' },
  { year: 2025, cm_id: 9100003, type: 'embedded' },
  { year: 2026, cm_id: 9100003, type: 'embedded' },
  { year: 2025, cm_id: 9100004, type: 'embedded' },
  { year: 2026, cm_id: 9100005, type: 'embedded' },
])
const y2026 = [s(9100002, 'Session B'), s(9100003, 'Session C'), s(9100005, 'Session D')]
const y2025 = [s(9100001, 'Session A'), s(9100003, 'Session C'), s(9100004, 'Session D')]

describe('matchSessionInYear', () => {
  it('keeps a kept id', () => {
    expect(matchSessionInYear(y2026, LINEAGES, 2025, 9100003, 2026)).toBe(9100003)
  })
  it('maps a renamed session forward and back through its lineage', () => {
    expect(matchSessionInYear(y2026, LINEAGES, 2025, 9100001, 2026)).toBe(9100002)
    expect(matchSessionInYear(y2025, LINEAGES, 2026, 9100002, 2025)).toBe(9100001)
  })
  // Changed in session lineages PR3: same name, new id and no lineage row is no match.
  it('does not match by name', () => {
    expect(matchSessionInYear(y2026, LINEAGES, 2025, 9100004, 2026)).toBeNull()
  })
  it('returns null for a session the map does not hold, or one the year list lacks', () => {
    expect(matchSessionInYear(y2026, LINEAGES, 2025, 9199999, 2026)).toBeNull()
    expect(matchSessionInYear([], LINEAGES, 2025, 9100003, 2026)).toBeNull()
  })
})

describe('matchStaleSession (a ?session= id the viewed year lacks)', () => {
  it('maps the id from the nearest season that holds it', () => {
    // 9100001 is filed in 2025 and 2027; viewing 2026, either neighbour maps to Session B.
    expect(matchStaleSession(y2026, LINEAGES, 9100001, 2026)).toBe(9100002)
    expect(matchStaleSession(y2025, LINEAGES, 9100002, 2025)).toBe(9100001)
  })
  it('returns null when the id is unknown or its lineage has nothing in the year', () => {
    expect(matchStaleSession(y2026, LINEAGES, 9199999, 2026)).toBeNull()
    expect(matchStaleSession(y2026, LINEAGES, 9100004, 2026)).toBeNull()
  })
})
