import { describe, it, expect } from 'vitest'
import { session, unlinked } from '../../test/explorerSession'
import type {
  LineageMove,
  LineagePlanRequest,
  LineagePlanResponse,
  LineageRowOp,
} from '../../types/api-generated'
import { editWords } from './editWords'

const ROW: LineageRowOp = {
  op: 'upsert',
  year: 2027,
  session_cm_id: 9100002,
  lineage_key: 'SUM:A',
  role: 'member',
  lineage_season: null,
  note: '',
  reviewed_name: 'Session B',
  expect: null,
}
function plan(over: Partial<LineagePlanResponse> = {}): LineagePlanResponse {
  return {
    rows: [ROW],
    revision: '3:x',
    also_moves: [],
    price_moves: [],
    also_reviewed: [],
    pairs: [[2026, 2027]],
    ...over,
  }
}
const move = (over: Partial<LineageMove> = {}): LineageMove => ({
  id: '2027:9100050',
  before: [],
  after: [],
  joins: [],
  words: '',
  ...over,
})
const link = (over: Partial<LineagePlanRequest> = {}): LineagePlanRequest => ({
  action: 'link',
  year: 2027,
  cm_id: 9100002,
  target: { year: 2026, cm_id: 9100001 },
  ...over,
})

const a = session(2026, 9100001, { name: 'Session A', prev: [] })
const b = unlinked(2027, 9100002, { name: 'Session B' })
const other = session(2027, 9100050, { name: 'Session C', prev: ['2026:9100050'], link: 'hand' })
const otherRule = { ...other, link: 'rule' as const }
const otherOld = session(2026, 9100050, { name: 'Session C', prev: [] })
const all = [a, b, other, otherOld]

describe('editWords: toasts (spec 4.9)', () => {
  it('link', () => {
    const w = editWords(link(), plan(), all)
    expect(w.toast).toBe('Linked Session B (2027) to Session A (2026).')
    expect(w.change).toBe('Session B (2027) will continue Session A (2026).')
  })

  it('a link that skips a season', () => {
    const far = session(2025, 9100001, { name: 'Session A', prev: [] })
    const w = editWords(link({ target: { year: 2025, cm_id: 9100001 } }), plan(), [far, b])
    expect(w.toast).toBe(
      'Linked Session B (2027) to Session A (2025) as a skip-a-season link, past 2026.'
    )
    expect(w.change).toBe('Session B (2027) will continue Session A (2025), skipping 2026.')
  })

  it('a skip of more than one season names the whole gap', () => {
    const far = session(2024, 9100001, { name: 'Session A', prev: [] })
    const w = editWords(link({ target: { year: 2024, cm_id: 9100001 } }), plan(), [far, b])
    expect(w.change).toBe('Session B (2027) will continue Session A (2024), skipping 2025–2026.')
    expect(w.toast).toBe(
      'Linked Session B (2027) to Session A (2024) as a skip-a-season link, past 2025–2026.'
    )
  })

  it('copes with a session linked from before the first season shown', () => {
    const early = session(2027, 9100002, { name: 'Session B', prev: [], gap: true, link: 'hand' })
    const w = editWords({ action: 'unlink', year: 2027, cm_id: 9100002 }, plan(), [early])
    expect(w.toast).toBe('Unlinked Session B (2027) from another session.')
    expect(`${w.change} ${w.also.join(' ')}`).not.toMatch(/undefined/)
  })

  it('new this year, and not the same session', () => {
    expect(editWords({ action: 'new', year: 2027, cm_id: 9100002 }, plan(), all).toast).toBe(
      'Marked Session B as new in 2027.'
    )
    const linked = session(2027, 9100002, { name: 'Session B', prev: [a.id] })
    const w = editWords({ action: 'new', year: 2027, cm_id: 9100002 }, plan(), [a, linked])
    expect(w.toast).toBe(
      'Session B (2027) is not the same session as Session A (2026). It counts as new in 2027.'
    )
  })

  it('says "even with the same CampMinder id" only when the link came from the id', () => {
    const last = session(2026, 9100002, { name: 'Session A', prev: [] })
    const request = { action: 'new', year: 2027, cm_id: 9100002 } as const
    const byId = session(2027, 9100002, { name: 'Session B', prev: [last.id] })
    expect(editWords(request, plan(), [last, byId])).toMatchObject({
      change:
        'Session B (2027) will no longer continue Session A (2026), even with the same CampMinder id. It counts as new in 2027.',
      verb: 'Not the same session',
    })
    const byHistory = session(2027, 9100002, {
      name: 'Session B',
      prev: [a.id],
      via: 'id_lineage',
    })
    expect(editWords(request, plan(), [a, byHistory])).toMatchObject({
      change:
        'Session B (2027) will no longer continue Session A (2026). It counts as new in 2027.',
      verb: 'Not the same session',
    })
    // Its row says "hand", but the server refuses Unlink, so the button pressed was "Not the same session".
    const ruled = session(2027, 9100002, {
      name: 'Session B',
      prev: [a.id],
      link: 'hand',
      can_unlink: false,
    })
    expect(editWords(request, plan(), [a, ruled])).toMatchObject({
      change:
        'Session B (2027) will no longer continue Session A (2026). It counts as new in 2027.',
      toast:
        'Session B (2027) is not the same session as Session A (2026). It counts as new in 2027.',
      verb: 'Not the same session',
    })
    // Offered as "New this year" at the foot of the picker.
    const byHand = session(2027, 9100002, { name: 'Session B', prev: [a.id], link: 'hand' })
    expect(editWords(request, plan(), [a, byHand])).toMatchObject({
      change:
        'Session B (2027) will no longer continue Session A (2026). It counts as new in 2027.',
      toast: 'Session B (2027) no longer continues Session A (2026). It counts as new in 2027.',
      verb: 'New this year',
    })
  })

  it('undoing "not the same" says which session it continues again', () => {
    const request = { action: 'undo_new', year: 2027, cm_id: 9100002 } as const
    const n = unlinked(2027, 9100002, { name: 'Session B', state: 'new', not_same: 'Session A' })
    expect(editWords(request, plan(), [n])).toMatchObject({
      change: 'Session B (2027) will continue Session A (2026) again.',
      toast: 'Linked Session B (2027) to Session A (2026) again.',
      verb: 'Undo “not the same”',
    })
    // The row's season goes with it, so the session may land too far from that one to continue it.
    const moved = { ...n, year: 2028, id: '2028:9100002' }
    expect(editWords({ ...request, year: 2028 }, plan(), [moved]).change).toMatch(
      /will no longer be marked as new\.$/
    )
  })

  it('names every session it was linked to', () => {
    const c = session(2026, 9100003, { name: 'Session C', prev: [] })
    const both = session(2027, 9100002, { name: 'Session B', prev: [a.id, c.id] })
    const me = { year: 2027, cm_id: 9100002 }
    const all2 = [a, c, both]
    const gone = editWords({ action: 'new', ...me }, plan(), all2)
    expect(gone.change).toContain('no longer continue Session A (2026) + Session C (2026).')
    expect(gone.toast).toContain('not the same session as Session A (2026) + Session C (2026).')
    const kept = editWords({ action: 'keep', ...me }, plan(), all2)
    expect(kept.change).toContain('keeps its link to Session A (2026) + Session C (2026), and')
    expect(kept.toast).toBe('Kept Session B (2027) linked to Session A (2026) + Session C (2026).')
  })

  it('unlink and undo new', () => {
    const linked = session(2027, 9100002, { name: 'Session B', prev: [a.id], link: 'hand' })
    expect(
      editWords({ action: 'unlink', year: 2027, cm_id: 9100002 }, plan(), [a, linked]).toast
    ).toBe('Unlinked Session B (2027) from Session A.')
    const n = unlinked(2027, 9100002, { name: 'Session B', state: 'new' })
    expect(
      editWords({ action: 'undo_new', year: 2027, cm_id: 9100002 }, plan(), [a, n]).toast
    ).toBe('Session B (2027) is no longer marked as new.')
  })

  it('keep, marker and winter season', () => {
    const c = session(2027, 9100002, { name: 'Session B', prev: [a.id], check: 'renamed' })
    expect(editWords({ action: 'keep', year: 2027, cm_id: 9100002 }, plan(), [a, c]).toast).toBe(
      'Kept Session B (2027) linked to Session A (2026), renamed.'
    )
    expect(
      editWords({ action: 'mark_placeholder', year: 2027, cm_id: 9100002 }, plan(), all).toast
    ).toBe('Marked Session B (2027) as a placeholder. It asks for nothing.')
    const m = { ...b, marker: 'duplicate' as const, state: 'marker' as const }
    expect(
      editWords({ action: 'clear_marker', year: 2027, cm_id: 9100002 }, plan(), [m]).toast
    ).toBe('Session B (2027) is no longer a duplicate.')
    const winter = session(2027, 9100002, { name: 'Session B', year: 2027, season: 2027, prev: [] })
    expect(
      editWords(
        { action: 'set_season', year: 2027, cm_id: 9100002, lineage_season: 2026 },
        plan(),
        [winter]
      ).toast
    ).toBe('Session B (filed under 2027) now counts toward 2026.')
    expect(
      editWords(
        { action: 'set_season', year: 2027, cm_id: 9100002, lineage_season: null },
        plan(),
        [winter]
      ).toast
    ).toBe('Session B now counts toward 2027, where it is filed.')
  })

  it('never prints "undefined" when a session of the edit is not on the page', () => {
    const c = session(2027, 9100002, {
      name: 'Session B',
      prev: ['2026:9100001'],
      check: 'renamed',
    })
    for (const request of [
      { action: 'keep', year: 2027, cm_id: 9100002 },
      { action: 'new', year: 2027, cm_id: 9100002 },
      { action: 'unlink', year: 2027, cm_id: 9100002 },
      { action: 'set_season', year: 2027, cm_id: 9100002, lineage_season: 2026 },
    ] as const) {
      for (const page of [[c], []]) {
        const w = editWords(request, plan(), page)
        expect(`${w.change} ${w.toast}`).not.toMatch(/undefined|NaN/)
      }
    }
  })

  it('an edit that is already true saves nothing and claims no change', () => {
    const w = editWords(link(), plan({ rows: [], pairs: [] }), all)
    expect(w.nothing).toBe(true)
    expect(w.confirm).toBe('none')
    expect(w.toast).toBe('Nothing to change: it already is that way.')
    expect(w.toast).not.toMatch(/linked|marked|unlinked/i)
  })
})

describe('editWords: how much to ask', () => {
  it('asks nothing when only the newest pair changes and nothing else moves', () => {
    const w = editWords(link(), plan(), all)
    expect(w).toMatchObject({ confirm: 'none', also: [], older: null, screens: [] })
  })

  it('small when only also_moves is not empty', () => {
    const w = editWords(
      link(),
      plan({ also_moves: [move({ before: ['2026:9100050'], after: [] })] }),
      all
    )
    expect(w.confirm).toBe('small')
    expect(w.also).toEqual(['Session C (2027) loses its link to Session C (2026).'])
  })

  it('small when only also_reviewed is not empty', () => {
    const w = editWords(link(), plan({ also_reviewed: ['2027:9100050'] }), all)
    expect(w.confirm).toBe('small')
    expect(w.also).toHaveLength(1)
    expect(w.also[0]!).toContain('Session C (2027)')
  })

  it('strong when any pair is older than the newest', () => {
    const w = editWords(
      link(),
      plan({
        pairs: [
          [2024, 2025],
          [2026, 2027],
        ],
      }),
      all
    )
    expect(w.confirm).toBe('strong')
    expect(w.older).toBe(
      '2024–2025 is an older pair, not the newest (2026–2027). Staff have already read numbers that compare those seasons, and some may change.'
    )
    expect(w.screens).toEqual([
      'Overview, Day 1, Velocity, Today, Forecast, Cancellations, Waitlist and Retention: their 2024–2025 and 2026–2027 comparisons',
      'The solver, Check Bunking and the weekend boards: what they read from the season before, for 2025 and 2027',
    ])
    // The dialog draws the part before ": " as the screens' name, so there is only one.
    for (const line of w.screens) expect(line.split(': ')).toHaveLength(2)
  })

  it('names Manage › Registration only when a price moves', () => {
    const p = plan({
      pairs: [[2024, 2025]],
      price_moves: [{ id: '2027:9100050', listed: false }],
    })
    const w = editWords({ action: 'mark_placeholder', year: 2027, cm_id: 9100002 }, p, all)
    expect(w.screens).toHaveLength(3)
    expect(w.screens[2]!).toBe(
      'Manage › Registration: the 2027 price table, where a marked session is left off'
    )
    const without = editWords(link(), plan({ pairs: [[2024, 2025]] }), all)
    expect(without.screens.some((s) => s.includes('Manage › Registration'))).toBe(false)
  })

  it('says each session that comes off or goes on the price table', () => {
    const w = editWords(
      { action: 'mark_placeholder', year: 2027, cm_id: 9100002 },
      plan({
        price_moves: [
          { id: '2027:9100002', listed: false },
          { id: '2027:9100050', listed: true },
        ],
      }),
      all
    )
    expect(w.also).toEqual([
      'Session B (2027) comes off the 2027 price table.',
      'Session C (2027) goes on the 2027 price table.',
    ])
  })
})

describe('editWords: sessions that count together', () => {
  const words = 'Session C (2027) will count together with Session B as parts of one session'

  it.each([
    ['linked by hand', other],
    ['not linked by hand', otherRule],
  ])('asks first when the other session was %s', (_name, o) => {
    const w = editWords(
      link(),
      plan({
        also_moves: [
          move({
            words,
            joins: ['2027:9100002'],
            before: ['2026:9100050'],
            after: ['2026:9100050'],
          }),
        ],
      }),
      [a, b, o, otherOld]
    )
    expect(w.confirm).not.toBe('none')
    expect(w.also).toEqual([words])
  })

  it('shows the planner words unshortened, and before the plain moves', () => {
    const w = editWords(
      link(),
      plan({
        also_moves: [
          move({ id: '2027:9100050', before: ['2026:9100050'], after: [] }),
          move({
            id: '2027:9100051',
            words: 'Another (2027) will be compared with Session A year over year again.',
          }),
        ],
      }),
      all
    )
    expect(w.also).toEqual([
      'Another (2027) will be compared with Session A year over year again.',
      'Session C (2027) loses its link to Session C (2026).',
    ])
    expect(w.confirm).toBe('small')
  })

  it('shows a lost comparison as given, too', () => {
    const lost =
      "Session C (2027) stays linked to Session A (2024), but the two won't be compared year over year any more, because they'd be more than one season apart."
    const w = editWords(link(), plan({ also_moves: [move({ words: lost })] }), all)
    expect(w.also).toEqual([lost])
  })

  it('keeps the plain move when a session with words also changes its link', () => {
    const w = editWords(
      link(),
      plan({
        also_moves: [
          move({
            words: 'Session C (2027) will count together with X as parts of one session',
            before: ['2026:9100050'],
            after: [],
          }),
        ],
      }),
      all
    )
    expect(w.also).toHaveLength(2)
    expect(w.also[0]!).toMatch(/will count together/)
    expect(w.also[1]!).toBe('Session C (2027) loses its link to Session C (2026).')
  })
})

describe('editWords: seasons come from the refs', () => {
  it('names the older session by the season it counts toward, not the one before', () => {
    const far = session(2024, 9100060, { name: 'Far Back', prev: [] })
    const c = session(2027, 9100050, { name: 'Session C', prev: [far.id], gap: true })
    const w = editWords(
      link(),
      plan({
        also_moves: [move({ before: [far.id], after: ['2026:9100060'] })],
        pairs: [[2026, 2027]],
      }),
      [a, b, c, far, session(2026, 9100060, { name: 'Near', prev: [] })]
    )
    expect(w.also).toEqual(['Session C (2027) moves from Far Back (2024) to Near (2026).'])
  })

  it('reads a season off the ref when the session is not on the page', () => {
    const w = editWords(
      link(),
      plan({ also_moves: [move({ id: '2025:9100099', before: ['2024:9100098'], after: [] })] }),
      all
    )
    expect(w.also[0]!).toContain('2025')
    expect(w.also[0]!).toContain('2024')
  })

  it('says a session gets a link', () => {
    const w = editWords(
      link(),
      plan({ also_moves: [move({ before: [], after: ['2026:9100001'] })] }),
      all
    )
    expect(w.also).toEqual(['Session C (2027) is now linked to Session A (2026).'])
  })
})

describe('editWords: what an unlink loses', () => {
  const linked = (over = {}) =>
    session(2027, 9100002, { name: 'Session B', prev: [a.id], link: 'hand', ...over })
  const unlink: LineagePlanRequest = { action: 'unlink', year: 2027, cm_id: 9100002 }

  it('says nothing extra for a session with neither a season setting nor a note', () => {
    const w = editWords(unlink, plan(), [a, linked()])
    expect(w.also).toEqual([])
    expect(w.confirm).toBe('none')
  })

  it('never answers "none" for a session that counts toward another season, and names it', () => {
    const s = linked({ year: 2028, season: 2027 })
    const w = editWords(unlink, plan(), [a, s])
    expect(w.confirm).not.toBe('none')
    expect(w.also.join(' ')).toContain('counts toward 2027')
    expect(w.also.join(' ')).toContain('2028')
  })

  it('never answers "none" for a session with a note, and shows the note whole', () => {
    const note = 'Moved here after the flood: two cabins, kept apart on purpose.'
    const w = editWords(unlink, plan(), [a, linked({ note })])
    expect(w.confirm).not.toBe('none')
    expect(w.also.join(' ')).toContain(note)
  })

  it('does the same for undo new', () => {
    const n = unlinked(2027, 9100002, { name: 'Session B', state: 'new', note: 'Keep this note.' })
    const w = editWords({ action: 'undo_new', year: 2027, cm_id: 9100002 }, plan(), [a, n])
    expect(w.confirm).not.toBe('none')
    expect(w.also.join(' ')).toContain('Keep this note.')
  })

  it('never answers "none" when an unlink or undo new moves a price', () => {
    const w = editWords(unlink, plan({ price_moves: [{ id: '2027:9100002', listed: true }] }), [
      a,
      linked(),
    ])
    expect(w.confirm).not.toBe('none')
    expect(w.also).toEqual(['Session B (2027) goes on the 2027 price table.'])
  })

  describe('a price that moves with no question asked', () => {
    const me = { year: 2027, cm_id: 9100002 }
    const off = [{ id: '2027:9100002', listed: false }]

    it('is said in the toast, as nothing else on the page says it', () => {
      const w = editWords({ action: 'mark_placeholder', ...me }, plan({ price_moves: off }), all)
      expect(w.confirm).toBe('none')
      expect(w.toast).toBe(
        'Marked Session B (2027) as a placeholder. It asks for nothing. Session B (2027) comes off the 2027 price table.'
      )
    })

    it('is said when it goes back on, each session in turn', () => {
      const w = editWords(
        { action: 'clear_marker', ...me },
        plan({
          price_moves: [
            { id: '2027:9100002', listed: true },
            { id: '2027:9100050', listed: true },
          ],
        }),
        all
      )
      expect(w.toast).toMatch(
        / Session B \(2027\) goes on the 2027 price table\. Session C \(2027\) goes on the 2027 price table\.$/
      )
    })

    it('is left to the question when one is asked', () => {
      const w = editWords(
        { action: 'mark_placeholder', ...me },
        plan({ price_moves: off, pairs: [[2024, 2025]] }),
        all
      )
      expect(w.confirm).toBe('strong')
      expect(w.also).toEqual(['Session B (2027) comes off the 2027 price table.'])
      expect(w.toast).not.toContain('price table')
    })
  })

  it('does not ask for a link or a keep because of a note', () => {
    const w = editWords(link(), plan(), [a, { ...b, note: 'A note.' }])
    expect(w.confirm).toBe('none')
  })
})

describe('editWords: the words on the confirm itself', () => {
  const me = { year: 2027, cm_id: 9100002 }
  const linked = session(2027, 9100002, { name: 'Session B', prev: ['2026:9100001'] })
  const verb = (request: LineagePlanRequest, s = b) => editWords(request, plan(), [a, s]).verb

  it('names what its button does, as the button that asked did', () => {
    expect(verb(link())).toBe('Link')
    expect(verb({ action: 'new', ...me })).toBe('New this year')
    expect(verb({ action: 'new', ...me }, linked)).toBe('Not the same session')
    expect(verb({ action: 'unlink', ...me }, linked)).toBe('Unlink')
    expect(verb({ action: 'undo_new', ...me })).toBe('Undo “new this year”')
    expect(verb({ action: 'keep', ...me }, linked)).toBe('Keep the link')
    expect(verb({ action: 'mark_placeholder', ...me })).toBe('Mark placeholder')
    expect(verb({ action: 'mark_duplicate', ...me })).toBe('Mark duplicate')
    expect(verb({ action: 'clear_marker', ...me })).toBe('Clear marker')
    expect(verb({ action: 'set_season', lineage_season: 2026, ...me })).toBe('Count it toward 2026')
    expect(verb({ action: 'set_season', lineage_season: null, ...me })).toBe('Count it toward 2027')
  })

  it('says "Undo “not the same”" for a session that was said not to be the same', () => {
    const apart = session(2027, 9100002, { prev: [], state: 'new', not_same: 'Session A' })
    expect(verb({ action: 'undo_new', ...me }, apart)).toBe('Undo “not the same”')
  })

  it('asks about every pair it changes, the newest one too', () => {
    expect(editWords(link(), plan({ pairs: [[2024, 2025]] }), all).title).toBe(
      'Change how 2024 and 2025 link?'
    )
    const pairs: Array<[number, number]> = [
      [2024, 2025],
      [2026, 2027],
    ]
    expect(editWords(link(), plan({ pairs }), all).title).toBe(
      'Change links across 2024–2025 and 2026–2027?'
    )
  })
})
