import { describe, expect, it } from 'vitest'
import { candidatePairs, classSet, jaccardDistance } from './fingerprint'

const set = (...t: string[]): ReadonlySet<string> => new Set(t)

describe('fingerprint', () => {
  it('collects class tokens from every element', () => {
    const html = '<div class="a b"><span class="b  c"></span><i></i></div>'
    expect([...classSet(html)].sort()).toEqual(['a', 'b', 'c'])
  })

  it('measures Jaccard distance, 0 for identical sets and 1 for disjoint ones', () => {
    expect(jaccardDistance(set('a', 'b'), set('a', 'b'))).toBe(0)
    expect(jaccardDistance(set('a'), set('b'))).toBe(1)
    expect(jaccardDistance(set(), set())).toBe(0)
    expect(jaccardDistance(set('a', 'b'), set('b', 'c'))).toBeCloseTo(1 - 1 / 3)
  })

  it('lists pairs within the threshold across families, nearest first', () => {
    const sets = new Map<string, ReadonlySet<string>>([
      ['tile.geo', set('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'm', 'n', 'o')],
      ['tile.kpi', set('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'm', 'n', 'k')],
      ['chip.x', set('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'k', 'z', 'y')],
      ['far.one', set('q', 'r', 's')],
    ])
    const pairs = candidatePairs(sets, 0.45)
    expect(pairs.map((p) => [p.a, p.b])).toEqual([
      ['tile.geo', 'tile.kpi'],
      ['chip.x', 'tile.kpi'],
    ])
    expect(pairs[0]!.distance).toBeLessThan(pairs[1]!.distance)
    expect(candidatePairs(sets, 0.1)).toEqual([])
  })

  it('reports what each side has that the other lacks', () => {
    const sets = new Map<string, ReadonlySet<string>>([
      ['a.one', set('x', 'p', 'q')],
      ['b.two', set('x', 'r')],
    ])
    const [pair] = candidatePairs(sets, 1)
    expect(pair).toMatchObject({ a: 'a.one', b: 'b.two', onlyA: ['p', 'q'], onlyB: ['r'] })
  })
})
