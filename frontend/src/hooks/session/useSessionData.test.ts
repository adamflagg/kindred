import { describe, it, expect } from 'vitest'
import {
  extractBunkIds,
  filterAgBunks,
  deduplicateBunksByName,
  mergeCampers,
  BUNK_REQUESTS_COUNT_KEY_PREFIX,
} from './useSessionData'
import { queryKeys } from '../../utils/queryKeys'

describe('extractBunkIds', () => {
  it('extracts unique bunk IDs, filtering nulls', () => {
    const plans = [{ bunk: 'b1' }, { bunk: 'b2' }, { bunk: 'b1' }, { bunk: null }, { bunk: 'b3' }]
    expect(extractBunkIds(plans)).toEqual(['b1', 'b2', 'b3'])
  })

  it('returns empty array when all nulls', () => {
    expect(extractBunkIds([{ bunk: null }, { bunk: null }])).toEqual([])
  })

  it('returns empty array for empty input', () => {
    expect(extractBunkIds([])).toEqual([])
  })
})

describe('filterAgBunks', () => {
  const bunks = [{ name: 'B-1' }, { name: 'G-2' }, { name: 'AG-8' }, { name: 'AG-10' }]

  it('returns only AG bunks when includeAg is true', () => {
    const result = filterAgBunks(bunks, true)
    expect(result.map((b) => b.name)).toEqual(['AG-8', 'AG-10'])
  })

  it('returns only non-AG bunks when includeAg is false', () => {
    const result = filterAgBunks(bunks, false)
    expect(result.map((b) => b.name)).toEqual(['B-1', 'G-2'])
  })
})

describe('deduplicateBunksByName', () => {
  it('keeps first occurrence when names collide', () => {
    const bunks = [
      { id: '1', name: 'AG-8' },
      { id: '2', name: 'AG-8' },
      { id: '3', name: 'AG-10' },
    ]
    const result = deduplicateBunksByName(bunks)
    expect(result).toHaveLength(2)
    expect(result[0]?.id).toBe('1')
  })

  it('returns all when no duplicates', () => {
    const bunks = [
      { id: '1', name: 'B-1' },
      { id: '2', name: 'G-1' },
    ]
    expect(deduplicateBunksByName(bunks)).toHaveLength(2)
  })
})

describe('mergeCampers', () => {
  it('merges without duplicates by id', () => {
    const main = [
      { id: 'c1', name: 'Alice' },
      { id: 'c2', name: 'Bob' },
    ]
    const additional = [
      { id: 'c2', name: 'Bob' },
      { id: 'c3', name: 'Charlie' },
    ]
    const result = mergeCampers(main, additional)
    expect(result).toHaveLength(3)
    expect(result.map((c) => c.id)).toEqual(['c1', 'c2', 'c3'])
  })

  it('returns main campers when additional is empty', () => {
    const main = [{ id: 'c1', name: 'Alice' }]
    expect(mergeCampers(main, [])).toEqual(main)
  })
})

// ============================================================================
// Tab badge key alignment: count query must share prefix with list query
// ============================================================================
// Regression test for: "Requests tab number is stale without refresh"
// Root cause: useBunkRequestsCount used a separate top-level key
// ('bunk-requests-count') that was never invalidated when request
// mutations fired invalidateQueries({ queryKey: ['bunk-requests'] }).
// Fix: the count key must start with 'bunk-requests' so React Query
// prefix-matching picks it up in every existing invalidation.

describe('bunk-requests-count query key alignment', () => {
  it('BUNK_REQUESTS_COUNT_KEY_PREFIX is derived from queryKeys.bunkRequestsCount factory prefix (not a separate hardcoded string)', () => {
    // This is the invariant that matters: the constant must equal the first element
    // of the factory key so React Query prefix-match invalidation covers the count.
    // If either the factory prefix or the constant drifts, this test will catch it.
    expect(BUNK_REQUESTS_COUNT_KEY_PREFIX).toBe(queryKeys.bunkRequestsCount('session_x', 2026)[0])
  })

  it('queryKeys.bunkRequestsCount starts with "bunk-requests"', () => {
    const key = queryKeys.bunkRequestsCount('1000001', 2025)
    expect(key[0]).toBe('bunk-requests')
  })

  it('queryKeys.bunkRequestsCount second element is "count" to distinguish from list query', () => {
    const key = queryKeys.bunkRequestsCount('1000001', 2025)
    expect(key[1]).toBe('count')
  })
})
