import { describe, it, expect } from 'vitest'
import { first, session, unlinked, TABS } from '../../test/explorerSession'
import { bestMatch, pickerSections, scoreMatch } from './suggest'

// A base where every term is zero: no likeness, other tab and type, dates far apart, lengths far apart, and the
// candidate is already continued by someone else. Each test then turns on exactly one term.
const S = unlinked(2027, 9100001, {
  name: 'Alpha',
  tab: 'summer',
  session_type: 'main',
  start_date: '2027-06-13',
  nights: 5,
})
const blocker = session(2027, 9100090, { name: 'Other', prev: ['2026:9100002'], tab: 'teen' })
function base(over = {}) {
  return session(2026, 9100002, {
    name: 'Zzzz',
    tab: 'teen',
    session_type: 'tli',
    start_date: '2026-09-20',
    nights: 12,
    ...over,
  })
}
const score = (c = base()) => scoreMatch(S, c, [S, c, blocker]).score

describe('scoreMatch, one term at a time', () => {
  it('starts at zero', () => expect(score()).toBeCloseTo(0))
  it('0.5 for name likeness', () => expect(score(base({ name: 'Alpha' }))).toBeCloseTo(0.5))
  it('0.16 for the same tab', () => {
    expect(score(base({ tab: 'summer' }))).toBeCloseTo(0.16)
  })
  it('0.04 for the same session type', () => {
    expect(score(base({ session_type: 'main' }))).toBeCloseTo(0.04)
  })
  it('0.16 times date closeness: within 7 days is 1', () => {
    expect(score(base({ start_date: '2026-06-18' }))).toBeCloseTo(0.16)
  })
  it('0.16 times 0.6 within 21 days', () => {
    expect(score(base({ start_date: '2026-06-28' }))).toBeCloseTo(0.096)
  })
  it('0.16 times 0.25 within 45 days', () => {
    expect(score(base({ start_date: '2026-07-20' }))).toBeCloseTo(0.04)
  })
  it('nothing for dates more than 45 days apart', () => {
    expect(score(base({ start_date: '2026-09-20' }))).toBeCloseTo(0)
  })
  it('0.08 for the same nights', () => expect(score(base({ nights: 5 }))).toBeCloseTo(0.08))
  it('0.04 for nights within one', () => expect(score(base({ nights: 6 }))).toBeCloseTo(0.04))
  it('0.06 when nothing continues it', () => {
    const c = base()
    expect(scoreMatch(S, c, [S, c]).score).toBeCloseTo(0.06)
  })
  it('blank dates score 0 on either side', () => {
    expect(score(base({ start_date: null }))).toBeCloseTo(0)
    const noDate = { ...S, start_date: null }
    const c = base({ start_date: '2026-06-13' })
    expect(scoreMatch(noDate, c, [noDate, c, blocker]).score).toBeCloseTo(0)
  })
})

describe('bestMatch', () => {
  const target = session(2026, 9100002, { name: 'Lakeside Week', start_date: '2026-06-13' })
  const want = unlinked(2027, 9100003, { name: 'Lakeside Week' })

  it('suggests a same-name session and says why', () => {
    const m = bestMatch(want, [target, want])
    expect(m?.target.id).toBe('2026:9100002')
    expect(m?.reason).toBe('same name, same type, same week')
  })

  it('says "similar name" for a near name', () => {
    const near = session(2026, 9100002, { name: 'Lakeside Weeks', start_date: '2026-06-13' })
    expect(bestMatch(want, [near, want])?.reason).toBe('similar name, same type, same week')
  })

  // 'abcdefgh' against 'abcdexyz' shares 5 of 9 bigrams (0.556); 'abcdefghij' against 'abcdefxyzw' shares 6 of 11 (0.545).
  it('suggests at name likeness 0.55 and not just under it', () => {
    const s = unlinked(2027, 9100003, { name: 'abcdefgh', tab: 'quest' })
    const at = session(2026, 9100002, { name: 'abcdexyz', tab: 'teen', start_date: '2026-11-01' })
    expect(scoreMatch(s, at, [s, at]).nameLikeness).toBeGreaterThanOrEqual(0.55)
    expect(bestMatch(s, [at, s])).not.toBeNull()

    const s2 = unlinked(2027, 9100003, { name: 'abcdefghij', tab: 'quest' })
    const under = session(2026, 9100002, {
      name: 'abcdefxyzw',
      tab: 'teen',
      start_date: '2026-11-01',
    })
    expect(scoreMatch(s2, under, [s2, under]).nameLikeness).toBeLessThan(0.55)
    expect(bestMatch(s2, [under, s2])).toBeNull()
  })

  // 'abcdefgh' against 'abcdwxyz' shares 4 of 9 (0.444): enough only with the same tab and a start within 10 days.
  it('suggests at 0.40 with the same tab within 10 days, and not otherwise', () => {
    const s = unlinked(2027, 9100003, { name: 'abcdefgh', start_date: '2027-06-13' })
    const mk = (over = {}) =>
      session(2026, 9100002, { name: 'abcdwxyz', start_date: '2026-06-20', ...over })
    expect(bestMatch(s, [mk(), s])).not.toBeNull()
    expect(bestMatch(s, [mk({ tab: 'teen' }), s])).toBeNull()
    expect(bestMatch(s, [mk({ start_date: '2026-06-30' }), s])).toBeNull()
  })

  it('does not suggest just under 0.40, even on the same tab and week', () => {
    // 'abcdefg' against 'abcxyzw' shares 3 of 8 bigrams: 0.375.
    const s = unlinked(2027, 9100003, { name: 'abcdefg', start_date: '2027-06-13' })
    const c = session(2026, 9100002, { name: 'abcxyzw', start_date: '2026-06-13' })
    expect(scoreMatch(s, c, [s, c]).nameLikeness).toBeLessThan(0.4)
    expect(bestMatch(s, [c, s])).toBeNull()
  })

  it('the hint wins, with its own reason', () => {
    const old = session(2023, 9100003, { name: 'Different Name', prev: [] })
    const s = unlinked(2027, 9100003, { name: 'Lakeside Week', hint: '2023:9100003' })
    const m = bestMatch(s, [old, target, s])
    expect(m?.target.id).toBe('2023:9100003')
    expect(m?.reason).toBe('same CampMinder id, ran in 2023')
  })

  it('the hint gives way when something later continues that session', () => {
    const old = session(2023, 9100003, { name: 'Different Name', prev: [] })
    const later = session(2025, 9100050, { name: 'Elsewhere', prev: ['2023:9100003'] })
    const s = unlinked(2027, 9100003, { name: 'Lakeside Week', hint: '2023:9100003' })
    expect(bestMatch(s, [old, later, target, s])?.target.id).toBe('2026:9100002')
  })

  it('does not offer a hint that has since become a marker', () => {
    const old = {
      ...session(2023, 9100003, { name: 'Different Name', prev: [] }),
      marker: 'placeholder' as const,
      state: 'marker' as const,
    }
    const s = unlinked(2027, 9100003, { name: 'Lakeside Week', hint: '2023:9100003' })
    expect(bestMatch(s, [old, target, s])?.target.id).toBe('2026:9100002')
  })

  it('never suggests a marker', () => {
    const marker = { ...target, marker: 'placeholder' as const, state: 'marker' as const }
    expect(bestMatch(want, [marker, want])).toBeNull()
  })

  it('never suggests a session another one already continues', () => {
    const taken = session(2027, 9100077, { name: 'Taken', prev: ['2026:9100002'] })
    expect(bestMatch(want, [target, taken, want])).toBeNull()
  })

  it('looks only at the season before', () => {
    const older = session(2025, 9100002, { name: 'Lakeside Week' })
    expect(bestMatch(want, [older, want])).toBeNull()
  })

  it('has nothing to offer a first-season session', () => {
    expect(bestMatch(first(2022, 9100003), [first(2022, 9100003)])).toBeNull()
  })
})

describe('pickerSections', () => {
  const s = unlinked(2027, 9100003, { name: 'Lakeside Week', nights: 5 })
  const same = [1, 2, 3, 4, 5].map((n) =>
    session(2026, 9100010 + n, { name: n === 1 ? 'Lakeside Week' : `Other ${n}`, order: n })
  )
  const teen = session(2026, 9100020, {
    name: 'Teen Trip',
    tab: 'teen',
    session_type: 'tli',
    order: 9,
  })
  const marker = session(2026, 9100021, {
    name: 'Lakeside Empty',
    marker: 'placeholder',
    state: 'marker',
    order: 10,
  })
  const skipOne = session(2025, 9100030, { name: 'Two Back', prev: [] })
  const skipTaken = session(2025, 9100031, { name: 'Two Back Taken', prev: [] })
  const continuer = session(2026, 9100040, { name: 'Cont', prev: ['2025:9100031'], tab: 'quest' })
  const all = [s, ...same, teen, marker, skipOne, skipTaken, continuer]

  it('gives the four likeliest same-tab sessions first, the best one tagged', () => {
    const { likely } = pickerSections(s, all, '', TABS)
    expect(likely).toHaveLength(4)
    expect(likely[0]!.target.name).toBe('Lakeside Week')
    expect(likely[0]!.best).toBe(true)
    expect(likely.slice(1).every((r) => !r.best)).toBe(true)
    expect(likely.every((r) => r.target.tab === 'summer')).toBe(true)
  })

  it('puts everything else after, the same tab first, and leaves markers out', () => {
    const { likely, rest } = pickerSections(s, all, '', TABS)
    const ids = rest.map((r) => r.target.id)
    expect(ids).not.toContain(marker.id)
    expect(ids).not.toContain(s.id)
    expect(likely.length + rest.length).toBe(same.length + 2) // the five, the teen trip, the continuer
    expect(rest[0]!.target.tab).toBe('summer')
  })

  it('offers a skip from two seasons back, same tab, not continued', () => {
    const { skip } = pickerSections(s, all, '', TABS)
    expect(skip.map((r) => r.target.id)).toEqual(['2025:9100030'])
  })

  it('marks the current link and says why in words', () => {
    const linked = { ...s, prev: ['2026:9100011'], state: 'linked' as const, link: 'hand' as const }
    const { likely } = pickerSections(linked, [linked, ...same], '', TABS)
    const cur = likely.find((r) => r.target.id === '2026:9100011')
    expect(cur?.current).toBe(true)
    expect(cur?.why).toBe('name 100% alike, same type, 5 nights, nothing in 2027 continues it yet')
  })

  it('searches by name and by tab label', () => {
    expect(pickerSections(s, all, 'teen trip', TABS).rest.map((r) => r.target.name)).toEqual([
      'Teen Trip',
    ])
    const byLabel = pickerSections(s, all, 'teen programs', TABS)
    expect([...byLabel.likely, ...byLabel.rest].map((r) => r.target.name)).toEqual(['Teen Trip'])
  })

  it('does not tag a best match while a search is typed', () => {
    expect(pickerSections(s, all, 'lakeside', TABS).likely.some((r) => r.best)).toBe(false)
  })
})
