import { describe, it, expect } from 'vitest'
import { first, session, unlinked, TABS } from '../../test/explorerSession'
import { actionsFor, cardChips, statusSentence } from './cardFacts'

const text = (s: Parameters<typeof cardChips>[0], all: Parameters<typeof cardChips>[1], left = 0) =>
  cardChips(s, all, { left }).map((c) => c.text)

const older = session(2026, 9100001, { name: 'Session A', prev: [] })

describe('cardChips', () => {
  it('has nothing for a plain link by rule', () => {
    const s = session(2027, 9100001, { prev: [older.id] })
    expect(text(s, [older, s])).toEqual([])
  })

  it('"split from X" when several of this season link to the same prior', () => {
    const a = session(2027, 9100011, { name: 'A', prev: [older.id] })
    const b = session(2027, 9100012, { name: 'B', prev: [older.id] })
    expect(text(a, [older, a, b])).toEqual(['split from Session A'])
    expect(text(b, [older, a, b])).toEqual(['split from Session A'])
  })

  it('"merged from X + Y" when linked to more than one prior', () => {
    const other = session(2026, 9100002, { name: 'Session B', prev: [] })
    const s = session(2027, 9100011, { prev: [older.id, other.id] })
    expect(text(s, [older, other, s])).toEqual(['merged from Session A + Session B'])
  })

  it('"skips 2026" when the link reaches past a season', () => {
    const far = session(2025, 9100001, { name: 'Session A', prev: [] })
    const s = session(2027, 9100001, { prev: [far.id], gap: true })
    expect(text(s, [far, s])).toEqual(['skips 2026'])
  })

  it('names only the seasons nobody in a merge occupies', () => {
    const near = session(2026, 9100001, { name: 'Near', prev: [] })
    const far = session(2024, 9100002, { name: 'Far', prev: [] })
    const s = session(2027, 9100011, { prev: [near.id, far.id], gap: true })
    expect(text(s, [near, far, s])).toEqual(['merged from Near + Far', 'skips 2025'])
  })

  it('"19→12 nights" when the length changed, and not for a change inside the drift of a long session', () => {
    const long = session(2026, 9100005, { nights: 19, prev: [] })
    const s = session(2027, 9100005, { nights: 12, prev: [long.id] })
    expect(text(s, [long, s])).toEqual(['19→12 nights'])
    const big = session(2026, 9100006, { nights: 120, prev: [] })
    const bigNow = session(2027, 9100006, { nights: 122, prev: [big.id] })
    expect(text(bigNow, [big, bigNow])).toEqual([])
    const bigger = session(2027, 9100006, { nights: 123, prev: [big.id] })
    expect(text(bigger, [big, bigger])).toEqual(['120→123 nights'])
  })

  it('"New in 2027" for a session reviewed as new', () => {
    const s = unlinked(2027, 9100011, { state: 'new' })
    expect(text(s, [s])).toEqual(['New in 2027'])
  })

  it('"not 2026\'s Session A" for a new one whose id ran last season', () => {
    const s = unlinked(2027, 9100011, { state: 'new', not_same: 'Session A' })
    expect(text(s, [s])).toEqual(['New in 2027', "not 2026's Session A"])
  })

  it('"to check" for a renamed link nobody has looked at', () => {
    const s = session(2027, 9100001, { prev: [older.id], check: 'renamed', name: 'Session A Plus' })
    expect(text(s, [older, s])).toEqual(['to check'])
  })

  it('"filed under 2028" for a session counted toward the season before', () => {
    const s = session(2027, 9100001, { year: 2028, prev: [older.id] })
    expect(text(s, [older, s])).toEqual(['filed under 2028'])
  })

  it('names a marker row in words, and nothing else', () => {
    const p = session(2027, 9100001, { marker: 'placeholder', state: 'marker', prev: [] })
    const d = session(2027, 9100002, { marker: 'duplicate', state: 'marker', prev: [] })
    expect(text(p, [p])).toEqual(['placeholder, not a link'])
    expect(text(d, [d])).toEqual(['duplicate copy, not a link'])
  })

  it('says "not in 2027" of a left-page card nothing continues, and "skips 2027, back 2028" when it returns', () => {
    const l = session(2026, 9100001, { prev: [] })
    expect(text(l, [l], 2026)).toEqual(['not in 2027'])
    const back = session(2028, 9100001, { prev: [l.id], gap: true })
    expect(text(l, [l, back], 2026)).toEqual(['skips 2027, back 2028'])
  })

  it('leaves a card that the right page continues, and a marker, without an end chip', () => {
    const l = session(2026, 9100001, { prev: [] })
    const r = session(2027, 9100001, { prev: [l.id] })
    expect(text(l, [l, r], 2026)).toEqual([])
    const m = session(2026, 9100002, { marker: 'placeholder', state: 'marker', prev: [] })
    expect(text(m, [m], 2026)).toEqual(['placeholder, not a link'])
  })

  describe('a rename', () => {
    it('has no chip in either column', () => {
      const old = session(2026, 9100001, { name: 'Weekend 1', prev: [] })
      const now = session(2027, 9100001, { name: 'Family Camp 1', prev: [old.id] })
      expect(text(now, [old, now])).toEqual([])
      expect(text(old, [old, now], 2026)).toEqual([])
    })

    it('shows the old name as plain text only when the link skips a season to another name', () => {
      const far = session(2025, 9100001, { name: 'Weekend 1', prev: [] })
      const now = session(2027, 9100001, { name: 'Family Camp 1', prev: [far.id], gap: true })
      const chips = cardChips(now, [far, now], { left: 0 })
      expect(chips.map((c) => c.text)).toEqual(['Weekend 1 in 2025', 'skips 2026'])
      expect(chips[0]!.kind).toBe('was')
      const same = session(2027, 9100001, { name: 'Weekend 1', prev: [far.id], gap: true })
      expect(text(same, [far, same])).toEqual(['skips 2026'])
    })
  })

  describe('by hand', () => {
    it('draws no "set by hand" or "kept by hand" chip, in either column', () => {
      const left = session(2026, 9100001, { prev: [], link: 'hand' })
      const hand = session(2027, 9100001, { prev: [left.id], link: 'hand' })
      const kept = session(2027, 9100002, { prev: [left.id], link: 'hand', kept: true })
      const all = [left, hand, kept]
      for (const s of [hand, kept]) {
        expect(text(s, all).join(' ')).not.toMatch(/by hand/i)
      }
      expect(text(left, all, 2026).join(' ')).not.toMatch(/by hand/i)
    })
  })
})

describe('statusSentence (spec 4.10)', () => {
  const p = session(2026, 9100001, { name: 'Session A', prev: [] })
  const sentence = (s: Parameters<typeof statusSentence>[0], extra: Array<typeof p> = []) =>
    statusSentence(s, [p, s, ...extra])

  it('a link by rule through the same id', () => {
    const s = session(2027, 9100001, { prev: [p.id], via: 'same_id' })
    expect(sentence(s)).toBe('Continues Session A (2026). By rule: same CampMinder id as 2026.')
  })

  it('a link by rule through the id lineage', () => {
    const s = session(2027, 9100002, { prev: [p.id], via: 'id_lineage' })
    expect(sentence(s)).toBe(
      "Continues Session A (2026). By rule: it kept last season's CampMinder id, and that session's lineage continues here."
    )
  })

  it('a link set by hand', () => {
    const s = session(2027, 9100002, { prev: [p.id], link: 'hand', via: null })
    expect(sentence(s)).toBe('Continues Session A (2026). Set by hand.')
  })

  it('a kept link claims no check by a person', () => {
    const s = session(2027, 9100001, { prev: [p.id], link: 'hand', via: null, kept: true })
    expect(sentence(s)).toBe(
      'Continues Session A (2026). Same CampMinder id as 2026, and the link is saved.'
    )
    expect(sentence(s)).not.toMatch(/checked|confirmed|kept after/i)
  })

  it('a link that skips a season', () => {
    const far = session(2025, 9100003, { name: 'Far', prev: [] })
    const s = session(2027, 9100003, { prev: [far.id], gap: true, via: 'id_lineage' })
    expect(statusSentence(s, [far, s])).toBe(
      "Continues Far (2025), skipping 2026. By rule: it kept last season's CampMinder id, and that session's lineage continues here."
    )
  })

  it('a merge names both', () => {
    const q = session(2026, 9100002, { name: 'Session B', prev: [] })
    const s = session(2027, 9100009, { prev: [p.id, q.id], via: 'id_lineage' })
    expect(statusSentence(s, [p, q, s])).toMatch(
      /^Continues Session A \(2026\) and Session B \(2026\)\./
    )
  })

  it('to link', () => {
    expect(sentence(unlinked(2027, 9100004))).toBe(
      'Not linked to anything in 2026. Year-over-year numbers skip it until it is linked or marked new.'
    )
  })

  it('new, and new although its id ran last season', () => {
    expect(sentence(unlinked(2027, 9100004, { state: 'new' }))).toBe('Marked as new in 2027.')
    expect(sentence(unlinked(2027, 9100004, { state: 'new', not_same: 'Session A' }))).toBe(
      'Not the same session as Session A (2026), even with the same CampMinder id, so it counts as new in 2027.'
    )
  })

  it('to check, renamed', () => {
    const s = session(2027, 9100001, { prev: [p.id], check: 'renamed' })
    expect(sentence(s)).toBe(
      'Renamed since 2026 (was “Session A”) and still linked to it by the same CampMinder id. Nobody has checked it: keep the link, or say it is not the same session.'
    )
  })

  it('placeholder, duplicate and first season', () => {
    expect(
      sentence(session(2027, 9100005, { marker: 'placeholder', state: 'marker', prev: [] }))
    ).toBe(
      'A placeholder: an empty shell created in advance. It asks for nothing and is never a link target.'
    )
    expect(
      sentence(session(2027, 9100005, { marker: 'duplicate', state: 'marker', prev: [] }))
    ).toBe(
      'A duplicate: a second, empty copy of a session. It asks for nothing and is never a link target.'
    )
    expect(statusSentence(first(2022, 9100006), [first(2022, 9100006)])).toBe(
      '2022 is the first season shown here, so there is nothing earlier to link.'
    )
  })
})

describe('a link to a session the page leaves out', () => {
  const early = first(2022, 9100001, { name: 'Early' })
  const s = session(2027, 9100009, { prev: [], gap: true, link: 'hand', via: null })
  const all = [early, s]

  it('says so: it is from before the first season shown, or it was cancelled', () => {
    expect(statusSentence(s, all)).toBe('Continues a session that is not shown here. Set by hand.')
    const lastYears = session(2026, 9100002, { prev: [], via: 'same_id' })
    expect(statusSentence(lastYears, [early, lastYears])).toBe(
      'Continues a session that is not shown here. By rule: same CampMinder id as 2025.'
    )
  })

  it('has no "skips" chip, since the length of the gap is not known', () => {
    expect(text(s, all)).toEqual([])
  })

  it('offers the buttons of a link by hand', () => {
    expect(actionsFor(s, all).map((a) => a.label)).toEqual(['Change link', 'Unlink'])
  })
})

describe('a link that skips more than one season', () => {
  it('names the whole gap', () => {
    const far = session(2024, 9100003, { name: 'Far', prev: [] })
    const s = session(2027, 9100003, { prev: [far.id], gap: true, via: 'id_lineage' })
    expect(statusSentence(s, [far, s])).toMatch(/^Continues Far \(2024\), skipping 2025–2026\./)
    expect(text(s, [far, s])).toContain('skips 2025–2026')
  })
})

describe('to check on a link that has a row', () => {
  const p = session(2026, 9100001, { name: 'Session A', prev: [] })
  const hand = (over = {}) =>
    session(2027, 9100002, { prev: [p.id], link: 'hand', via: null, check: 'renamed', ...over })

  it('says the name changed since the link was saved, and claims no same id', () => {
    const s = hand()
    expect(statusSentence(s, [p, s])).toBe(
      'Renamed in CampMinder since its link to Session A (2026) was saved. Nobody has checked the new name: keep the link, or change it.'
    )
    expect(statusSentence(hand({ kept: true }), [p, hand({ kept: true })])).toMatch(
      /since its link to/
    )
  })

  it('offers Keep the link, Change link and Unlink, not "Not the same session"', () => {
    const s = hand()
    expect(actionsFor(s, [p, s]).map((a) => a.label)).toEqual([
      'Keep the link',
      'Change link',
      'Unlink',
    ])
  })

  it('keeps the usual buttons when the link is kept', () => {
    const s = hand({ kept: true })
    expect(actionsFor(s, [p, s]).map((a) => a.label)).toEqual([
      'Keep the link',
      'Change link',
      'Not the same session',
    ])
  })
})

describe('actionsFor (spec 4.10)', () => {
  const p = session(2026, 9100001, { name: 'Session A', prev: [] })
  const labels = (s: Parameters<typeof actionsFor>[0], all = [p, s]) =>
    actionsFor(s, all).map((a) => a.label)

  it('to link with a suggestion: Link to X, Pick a match, New this year', () => {
    const s = unlinked(2027, 9100002, { name: 'Session A' })
    expect(labels(s)).toEqual(['Link to Session A', 'Pick a match', 'New this year'])
    const link = actionsFor(s, [p, s])[0]!
    expect(link.request).toEqual({
      action: 'link',
      year: 2027,
      cm_id: 9100002,
      target: { year: 2026, cm_id: 9100001 },
    })
  })

  it('to link with no suggestion: Pick a match, New this year', () => {
    const s = unlinked(2027, 9100002, { name: 'Zzz qqq', start_date: '2027-12-01' })
    expect(labels(s)).toEqual(['Pick a match', 'New this year'])
  })

  it('new: Link to 2026 instead, Undo "new this year"; and "not the same" has its own undo', () => {
    const s = unlinked(2027, 9100002, { state: 'new' })
    expect(labels(s)).toEqual(['Link to 2026 instead', 'Undo “new this year”'])
    const n = unlinked(2027, 9100002, { state: 'new', not_same: 'Session A' })
    expect(labels(n)).toEqual(['Link to 2026 instead', 'Undo “not the same”'])
    expect(actionsFor(n, [p, n]).map((a) => a.request?.action)).toEqual([undefined, 'undo_new'])
  })

  it('never offers "Not the same session" on a new one', () => {
    for (const s of [
      unlinked(2027, 9100002, { state: 'new' }),
      unlinked(2027, 9100002, { state: 'new', not_same: 'Session A' }),
    ]) {
      expect(labels(s)).not.toContain('Not the same session')
    }
  })

  it('linked by hand: Change link, Unlink', () => {
    const s = session(2027, 9100002, { prev: [p.id], link: 'hand', via: null })
    expect(labels(s)).toEqual(['Change link', 'Unlink'])
    expect(actionsFor(s, [p, s])[1]!.request?.action).toBe('unlink')
  })

  // The server refuses to unlink it: without its row, its CampMinder id makes the same link again.
  it('linked by its own id and kept: Change link, Not the same session, never Unlink', () => {
    const s = session(2027, 9100001, { prev: [p.id], link: 'hand', via: null, kept: true })
    expect(labels(s)).toEqual(['Change link', 'Not the same session'])
    expect(actionsFor(s, [p, s])[1]!.request?.action).toBe('new')
  })

  // A link made by rule to another id, then kept: its row is the only one, and the rule makes the link again without it.
  it('linked to another id but the server refuses Unlink: the same two buttons as a kept link', () => {
    const s = session(2027, 9100002, {
      prev: [p.id],
      link: 'hand',
      via: null,
      can_unlink: false,
    })
    expect(labels(s)).toEqual(['Change link', 'Not the same session'])
    expect(actionsFor(s, [p, s])[1]!.request?.action).toBe('new')
    const renamed: typeof s = { ...s, check: 'renamed' }
    expect(labels(renamed)).toEqual(['Keep the link', 'Change link', 'Not the same session'])
  })

  it('linked by rule: Change link, Not the same session (a "new" request)', () => {
    const s = session(2027, 9100001, { prev: [p.id] })
    expect(labels(s)).toEqual(['Change link', 'Not the same session'])
    expect(actionsFor(s, [p, s])[1]!.request?.action).toBe('new')
  })

  it('to check: Keep the link, Change link, Not the same session', () => {
    const s = session(2027, 9100001, { prev: [p.id], check: 'renamed' })
    expect(labels(s)).toEqual(['Keep the link', 'Change link', 'Not the same session'])
  })

  it('"Keep the link" reads the same everywhere it is offered', () => {
    const s = session(2027, 9100001, { prev: [p.id], check: 'renamed' })
    const keep = actionsFor(s, [p, s])[0]!
    expect(keep.label).toBe('Keep the link')
    expect(keep.short).toBe('Keep the link')
  })

  it('a marker: Clear marker; the first season: nothing', () => {
    const m = session(2027, 9100005, { marker: 'placeholder', state: 'marker', prev: [] })
    expect(labels(m, [m])).toEqual(['Clear marker'])
    expect(labels(first(2022, 9100006), [])).toEqual([])
  })
})

void TABS
