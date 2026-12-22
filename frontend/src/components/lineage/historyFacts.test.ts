import { describe, it, expect } from 'vitest'
import { first, session, unlinked } from '../../test/explorerSession'
import { historyOf, lineageIds } from './historyFacts'

// One session through six seasons, renamed twice and then back, with the last link set by hand.
function chain() {
  const names = ['Alpha', 'Alpha', 'Beta', 'Beta', 'Gamma', 'Alpha']
  return names.map((name, i) => {
    const year = 2022 + i
    return i === 0
      ? first(year, 9100001, { name })
      : session(year, 9100001, { name, prev: [`${year - 1}:9100001`] })
  })
}

describe('historyOf', () => {
  it('builds the facts line over the whole history', () => {
    const all = chain()
    all[5] = { ...all[5]!, link: 'hand', via: null }
    // renamed Alpha -> Beta, Beta -> Gamma, Gamma -> Alpha: three renames, and the last returns to an earlier name
    expect(historyOf(all[5], all).facts).toBe(
      '6 seasons, 2022 to 2027, renamed 3 times, then back, a link set by hand'
    )
  })

  it('says "renamed once" and leaves out "then back" when it did not return', () => {
    const a = first(2025, 9100001, { name: 'Alpha' })
    const b = session(2026, 9100001, { name: 'Beta', prev: [a.id] })
    expect(historyOf(b, [a, b]).facts).toBe('2 seasons, 2025 to 2026, renamed once')
  })

  it('copes with a link from before the first season shown', () => {
    const s = session(2027, 9100002, { prev: [], gap: true, link: 'hand', via: null })
    const h = historyOf(s, [s])
    expect(h.facts).toBe('2027 only, a link set by hand')
    expect(h.rows).toHaveLength(1)
  })

  it('says "2027 only" for one season', () => {
    const s = session(2027, 9100002, { prev: [] })
    expect(historyOf(s, [s]).facts).toBe('2027 only')
  })

  it('says what needs doing and what happened to the shape', () => {
    const o = session(2025, 9100003, { name: 'Whole', prev: [] })
    const a = session(2026, 9100011, { name: 'Whole', prev: [o.id], gap: false })
    const b = session(2026, 9100012, { name: 'Whole', prev: [o.id] })
    const u = unlinked(2027, 9100013, { name: 'New' })
    expect(historyOf(a, [o, a, b]).facts).toBe('2 seasons, 2025 to 2026, split')
    expect(historyOf(u, [u]).facts).toBe('2027 only, needs a link')
    const far = session(2024, 9100020, { prev: [] })
    const skip = session(2026, 9100020, { prev: [far.id], gap: true })
    expect(historyOf(skip, [far, skip]).facts).toBe('2 seasons, 2024 to 2026, skipped a season')
    const m = session(2026, 9100021, { prev: [o.id, a.id] })
    expect(historyOf(m, [o, a, m]).facts).toContain('merged')
  })

  it('does not call a kept link "set by hand"', () => {
    const o = session(2026, 9100001, { prev: [] })
    const s = session(2027, 9100001, { prev: [o.id], link: 'hand', via: null, kept: true })
    expect(historyOf(s, [o, s]).facts).not.toMatch(/by hand/)
  })

  it('names a rename waiting to be checked', () => {
    const o = session(2026, 9100001, { name: 'Weekend 1', prev: [] })
    const s = session(2027, 9100001, { name: 'Family Camp 1', prev: [o.id], check: 'renamed' })
    expect(historyOf(s, [o, s]).facts).toBe(
      '2 seasons, 2026 to 2027, a rename to check, renamed once'
    )
  })

  it('has one row per season, newest first, and a season with nothing is a row', () => {
    const o = session(2024, 9100001, { prev: [] })
    const s = session(2027, 9100001, { prev: [o.id], gap: true })
    const { rows } = historyOf(s, [o, s])
    expect(rows.map((r) => [r.season, r.gap])).toEqual([
      [2027, false],
      [2026, true],
      [2025, true],
      [2024, false],
    ])
  })

  it('marks the open session, the current season and what needs linking', () => {
    const o = session(2026, 9100001, { prev: [] })
    const s = session(2027, 9100001, { prev: [o.id] })
    const rows = historyOf(o, [o, s]).rows
    expect(rows[0]!.items[0]!).toMatchObject({ badge: 'now', open: false })
    expect(rows[1]!.items[0]!).toMatchObject({ badge: 'open', open: true })
    const u = unlinked(2027, 9100002)
    expect(historyOf(u, [u]).rows[0]!.items[0]!.badge).toBe('to_link')
  })

  it('includes the other parts of this season, found by what they link to, not by order', () => {
    const o = session(2026, 9100001, { prev: [], name: 'Whole' })
    const a = session(2027, 9100011, { prev: [o.id], order: 0, name: 'Part 1', group: 'Whole' })
    const between = session(2027, 9100012, { prev: [], order: 1, name: 'Between' })
    const b = session(2027, 9100013, { prev: [o.id], order: 2, name: 'Part 2', group: 'Whole' })
    const rows = historyOf(a, [o, a, between, b]).rows
    expect(rows[0]!.items.map((i) => i.session.name)).toEqual(['Part 1', 'Part 2'])
    expect(rows[0]!.items[0]!.first).toBe(true)
    expect(rows[0]!.items[1]!.first).toBe(false)
  })

  it('draws no end chip on a row', () => {
    const o = session(2026, 9100001, { prev: [] })
    const s = session(2027, 9100001, { prev: [o.id] })
    expect(historyOf(s, [o, s]).rows[1]!.items[0]!.chips).toEqual([])
  })
})

describe('lineageIds', () => {
  it('is the session, everything it came from and everything that came from it, never its sibling parts', () => {
    const a = session(2025, 9100001, { prev: [] })
    const b = session(2026, 9100001, { prev: [a.id] })
    const part1 = session(2027, 9100011, { prev: [b.id] })
    const part2 = session(2027, 9100012, { prev: [b.id] })
    const all = [a, b, part1, part2]
    expect([...lineageIds(part1, all)].sort()).toEqual([a.id, b.id, part1.id])
    expect(lineageIds(b, all).size).toBe(4)
  })
})
