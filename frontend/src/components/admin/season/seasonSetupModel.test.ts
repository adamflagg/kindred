import { describe, expect, it } from 'vitest'

import { setSessionNames } from '../../../utils/sessionNameBook'
import {
  applyEdit,
  buildRows,
  buildWrites,
  changeCount,
  dropCells,
  foldNames,
  priceWrites,
  seasonValue,
  setSeasonValue,
  setupNames,
  shownRows,
  type ConfigRow,
  type RowField,
  type SeasonEdits,
  type SetupFacts,
  type SetupRow,
  type SetupSession,
  type ShownRow,
} from './seasonSetupModel'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const session = (
  cm_id: number,
  name: string,
  session_type: string,
  section: SetupSession['section'],
  start_date: string,
  end_date: string,
  parent_id: number | null = null
): SetupSession => ({ cm_id, name, session_type, section, start_date, end_date, parent_id })

const SESSIONS: SetupSession[] = [
  session(1001, 'Starter Camp', 'main', 'summer', '2027-06-08', '2027-06-13'),
  session(1002, 'Session 2', 'main', 'summer', '2027-06-14', '2027-06-26'),
  session(1003, 'Session 2a', 'embedded', 'summer', '2027-06-14', '2027-06-22'),
  session(2001, 'AG Session 2', 'ag', 'summer', '2027-06-14', '2027-06-26', 1002),
  session(1004, 'Session 3', 'main', 'summer', '2027-07-01', '2027-07-20'),
  session(3001, 'Pine and Creek Quest', 'quest', 'quest', '2027-06-14', '2027-06-26'),
  session(3002, 'Summit Sprint Quest', 'quest', 'quest', '2027-07-01', '2027-07-13'),
  session(5001, 'Counselor In-Training', 'scit', 'teen', '2027-06-14', '2027-06-26'),
  session(5002, 'Specialist In-Training', 'scit', 'teen', '2027-06-14', '2027-06-26'),
  session(4001, 'Family Camp 1: Spring Weekend', 'family', 'family', '2027-05-28', '2027-05-31'),
  session(4002, 'Family Camp 2', 'family', 'family', '2027-08-20', '2027-08-23'),
  session(4003, 'Family Camp 3', 'family', 'family', '2027-09-10', '2027-09-12'),
  session(
    4101,
    'Adult Reg: Family Camp 1',
    'family_adult',
    'adult',
    '2027-05-28',
    '2027-05-31',
    4001
  ),
  session(
    4102,
    'Adult Reg: Family Camp 9',
    'family_adult',
    'adult',
    '2027-10-01',
    '2027-10-03',
    999
  ),
  session(6001, "Women's Weekend", 'adult', 'adult', '2027-10-15', '2027-10-18'),
  session(
    7001,
    'B*Mitzvah Year 1 East Bay',
    'bmitzvah',
    'downTheMountain',
    '2026-09-10',
    '2027-05-01'
  ),
  session(
    7002,
    'B*Mitzvah Year 2 East Bay',
    'bmitzvah',
    'downTheMountain',
    '2026-09-11',
    '2027-05-01'
  ),
  session(
    8001,
    'Hebrew 1 - Wednesdays at 4pm',
    'hebrew',
    'downTheMountain',
    '2026-09-15',
    '2027-05-01'
  ),
  session(
    8002,
    'Hebrew 1 - Wednesdays at 5:00pm',
    'hebrew',
    'downTheMountain',
    '2026-09-15',
    '2027-05-01'
  ),
]

type Price = SetupFacts['prices'][number]
const price = (cm_id: number, extra: Partial<Price> = {}): Price => ({
  cm_id,
  price: null,
  family_rate_standard: null,
  family_rate_infant: null,
  not_running: false,
  placeholder: false,
  inherits_from: null,
  ...extra,
})
const facts = (prices: Price[] = [], locked = false): SetupFacts => ({
  application_deadline: null,
  locked,
  prices,
})
const rates = (standard: number | null, infant: number | null) => ({
  family_rate_standard: standard,
  family_rate_infant: infant,
})

/** The server names the weekend whose fee an Adult Reg pays; 4102 matches none. */
const PAIRED = price(4101, { inherits_from: 4001 })
const rowsOf = (prices: Price[] = [], locked = false, records: ConfigRow[] = []): SetupRow[] =>
  buildRows(SESSIONS, records, records, facts([PAIRED, ...prices], locked), 2027)
const row = <R extends SetupRow>(rows: readonly R[], key: string): R => {
  const found = rows.find((r) => r.key === key)
  if (found === undefined) throw new Error(`no row ${key}`)
  return found
}
/** Type `value` into a box, as the card does. */
const type = (
  rows: SetupRow[],
  edits: SeasonEdits,
  key: string,
  field: Parameters<typeof applyEdit>[3],
  value: number | null
) => applyEdit(rows, edits, key, field, value)
const fee = (rows: SetupRow[], edits: SeasonEdits, key: string) => {
  const r: ShownRow = row(shownRows(rows, edits), key)
  return [r.values.price, r.filledFrom.price]
}

describe('setupNames', () => {
  it('calls a camp session by the name staff gave it, and a Hebrew class as CampMinder does', () => {
    const given = (cm_id: number, name: string, session_type: string, short_name: string) => ({
      year: 2028,
      cm_id,
      name,
      session_type,
      parent_id: 0,
      short_name,
      tiny_name: '',
    })
    const season = [
      given(1, 'Session 2', 'main', 'Second Session'),
      given(2, 'Hebrew 1', 'hebrew', 'Hebrew One'),
    ]
    setSessionNames(season)
    expect(season.map(setupNames(season, 2028)).map((n) => n.name)).toEqual([
      'Second Session',
      'Hebrew 1',
    ])
    storeSessionNames()
  })
})

describe('buildRows', () => {
  it('gives SCIT one row, B*Mitzvah one row, and a paired Adult Reg none', () => {
    const rows = rowsOf()
    expect(row(rows, 'type_scit').priceCmIds).toEqual([5001, 5002])
    expect(row(rows, 'type_bmitzvah')).toMatchObject({
      name: 'B*Mitzvah',
      sessions: 2,
      priceCmIds: [7001, 7002],
    })
    expect(rows.some((r) => r.key === 'session_4101')).toBe(false)
    expect(rows.filter((r) => r.hasAdultReg).map((r) => r.key)).toEqual(['session_4001'])
    expect(row(rows, 'session_4102')).toMatchObject({ noWeekend: true, section: 'adult' })
  })

  it('pairs an Adult Reg by what the server answers, never by its own parent link', () => {
    const rows = rowsOf([price(4101, { price: 300 }), price(4102, { inherits_from: 4002 })])
    expect(row(rows, 'session_4101')).toMatchObject({ noWeekend: true, stored: { price: 300 } })
    expect(rows.some((r) => r.key === 'session_4102')).toBe(false)
    expect(rows.filter((r) => r.hasAdultReg).map((r) => r.key)).toEqual(['session_4002'])
  })

  it('goes by its own parent link while the fees read does not list it yet (a sync just added it)', () => {
    const rows = buildRows(SESSIONS, [], [], facts(), 2027)
    expect(rows.some((r) => r.key === 'session_4101')).toBe(false)
    expect(row(rows, 'session_4001').hasAdultReg).toBe(true)
  })

  it("splits a weekend's stable name from this year's", () => {
    expect(row(rowsOf(), 'session_4001')).toMatchObject({
      name: 'Family Camp 1',
      yearName: 'Spring Weekend',
    })
  })

  it('says when the fees behind one box disagree', () => {
    const rows = rowsOf([
      price(5001, { price: 1500 }),
      price(5002, { price: 1600 }),
      price(7001, { price: 900 }),
      price(7002, { price: 900 }),
    ])
    expect(row(rows, 'type_scit').feesDiffer).toBe(true)
    expect(row(rows, 'type_bmitzvah').feesDiffer).toBe(false)
  })

  it.each([false, true])(
    'a shared box shows the first fee found when its first session has none (locked: %s)',
    (locked) => {
      const rows = rowsOf([price(7002, { price: 900 }), price(5002, { price: 1600 })], locked)
      for (const [key, fee] of [
        ['type_bmitzvah', 900],
        ['type_scit', 1600],
      ] as const)
        expect(row(rows, key)).toMatchObject({ stored: { price: fee }, feesDiffer: true })
      expect(priceWrites(shownRows(rows, {})).map((w) => [w.cm_id, w.price])).toEqual([
        [5001, 1600],
        [7001, 900],
      ])
    }
  )

  it('a shared box is blank, and does not differ, when none of its sessions holds a fee', () => {
    expect(row(rowsOf(), 'type_bmitzvah')).toMatchObject({
      stored: { price: null },
      feesDiffer: false,
    })
  })
})

const EARLY = {
  records: [{ id: 'e', config_key: 'early_reg_date', value: '2026-10-26' }],
  deadline: null,
}
describe('edits lie over the stored values', () => {
  it('an edit equal to the stored value is no change', () => {
    const rows = rowsOf([price(1002, { price: 4000 })])
    const edited = type(rows, {}, 'session_1002', 'price', 4200)
    expect(changeCount(rows, edited, STORED)).toBeGreaterThan(0)
    const sameAgain = type(rows, {}, 'session_1002', 'participant_goal', null)
    expect(changeCount(rows, sameAgain, STORED)).toBe(0)
  })

  it('a box put back to its stored value forgets its edit, so a value that lands later shows', () => {
    const goal = (participant_goal: number) => [
      { id: 'g', config_key: 'session_1002', value: { participant_goal } },
    ]
    let edits = type(rowsOf(), {}, 'session_1002', 'participant_goal', 90)
    edits = type(rowsOf(), edits, 'session_1002', 'participant_goal', null)
    edits = type(rowsOf(), edits, 'session_1002', 'price', 4000)
    edits = type(rowsOf(), edits, 'session_1002', 'price', null)
    // A Copy, or another person, then sets both.
    const after = rowsOf([price(1002, { price: 3800 })], false, goal(80))
    expect(row(shownRows(after, edits), 'session_1002').values).toMatchObject({
      participant_goal: 80,
      price: 3800,
    })
    expect(changeCount(after, edits, STORED)).toBe(0)
    expect(setSeasonValue({}, 'early_reg_date', '2026-10-26', EARLY)).toEqual({})
  })

  it('keeps an edit when the stored values are read again', () => {
    const edits = type(rowsOf([price(1002, { price: 4000 })]), {}, 'session_6001', 'price', 550)
    const again = rowsOf([price(1002, { price: 4100 })])
    expect(fee(again, edits, 'session_6001')[0]).toBe(550)
    expect(fee(again, edits, 'session_1002')[0]).toBe(4100)
  })

  it('ignores an edit on a fee that has since been locked, or a session no longer running', () => {
    const edits = type(rowsOf([price(6001, { price: 500 })]), {}, 'session_6001', 'price', 550)
    const locked = rowsOf([price(6001, { price: 500 })], true)
    expect(fee(locked, edits, 'session_6001')[0]).toBe(500)
    expect(changeCount(locked, edits, STORED)).toBe(0)
    const off = rowsOf([price(6001, { price: 500, not_running: true })])
    expect(changeCount(off, edits, STORED)).toBe(0)
  })
})

describe('fees by length', () => {
  it('fills the blank boxes of the same length in the same section, and names the source', () => {
    const rows = rowsOf()
    const edits = type(rows, {}, 'session_1002', 'price', 4000)
    expect(fee(rows, edits, 'session_1003')).toEqual([4000, 'Session 2']) // embedded, also 2 weeks
    expect(fee(rows, edits, 'session_1001')).toEqual([null, undefined]) // 1 week
    expect(fee(rows, edits, 'session_1004')).toEqual([null, undefined]) // 3 weeks
    expect(fee(rows, edits, 'session_3001')).toEqual([null, undefined]) // a quest of 2 weeks
    expect(fee(rows, edits, 'type_scit')).toEqual([null, undefined]) // teens never fill
    expect(changeCount(rows, edits, STORED)).toBe(2)
  })

  it('quests fill among themselves', () => {
    const rows = rowsOf()
    const edits = type(rows, {}, 'session_3001', 'price', 3900)
    expect(fee(rows, edits, 'session_3002')).toEqual([3900, 'Pine and Creek Quest'])
    expect(fee(rows, edits, 'session_1002')).toEqual([null, undefined])
  })

  it('Family Camp fills by number of nights, the fee and the infant fee each on its own', () => {
    const rows = rowsOf()
    let edits = type(rows, {}, 'session_4001', 'family_rate_standard', 500)
    edits = type(rows, edits, 'session_4001', 'family_rate_infant', 75)
    const shown = shownRows(rows, edits)
    expect(row(shown, 'session_4002')).toMatchObject({
      values: { family_rate_standard: 500, family_rate_infant: 75 },
      filledFrom: { family_rate_standard: 'Family Camp 1', family_rate_infant: 'Family Camp 1' },
    })
    expect(row(shown, 'session_4003').values.family_rate_standard).toBeNull() // two nights
  })

  it('changing one stored rate fills a blank weekend with both, never half a pair', () => {
    const rows = rowsOf([price(4001, rates(450, 70))])
    const shown = row(
      shownRows(rows, type(rows, {}, 'session_4001', 'family_rate_standard', 500)),
      'session_4002'
    )
    expect(shown.values).toMatchObject({ family_rate_standard: 500, family_rate_infant: 70 })
    expect(shown.problem).toBeNull()
  })

  it('follows the source as it is typed, and clearing the source clears it', () => {
    const rows = rowsOf()
    let edits = type(rows, {}, 'session_1002', 'price', 4)
    edits = type(rows, edits, 'session_1002', 'price', 40)
    expect(fee(rows, edits, 'session_1003')[0]).toBe(40)
    edits = type(rows, edits, 'session_1002', 'price', null)
    expect(fee(rows, edits, 'session_1003')).toEqual([null, undefined])
    expect(changeCount(rows, edits, STORED)).toBe(0)
  })

  it('leaves a stored fee, a typed one and a cleared one alone', () => {
    const stored = rowsOf([price(1003, { price: 3500 })])
    expect(fee(stored, type(stored, {}, 'session_1002', 'price', 4000), 'session_1003')).toEqual([
      3500,
      undefined,
    ])
    const rows = rowsOf()
    let typed = type(rows, {}, 'session_1003', 'price', 3500)
    typed = type(rows, typed, 'session_1002', 'price', 4000)
    expect(fee(rows, typed, 'session_1003')).toEqual([3500, undefined])
    let cleared = type(rows, {}, 'session_1002', 'price', 4000)
    cleared = type(rows, cleared, 'session_1003', 'price', null)
    cleared = type(rows, cleared, 'session_1002', 'price', 4100)
    expect(fee(rows, cleared, 'session_1003')).toEqual([null, undefined])
  })

  // Adam, 2026-12-23: a box typed over leaves the group, and the row typed in first stays the source.
  describe('typing over a filled fee', () => {
    const rows = buildRows(
      [...SESSIONS, session(1005, 'Session 2b', 'embedded', 'summer', '2027-06-16', '2027-06-26')],
      [],
      [],
      facts(),
      2027
    )
    const typeAll = (edits: SeasonEdits, ...typed: Array<[string, number | null]>) =>
      typed.reduce((held, [key, value]) => type(rows, held, key, 'price', value), edits)
    const [S2, S2A, S2B] = ['session_1002', 'session_1003', 'session_1005'] as const
    const filled = typeAll({}, [S2, 4000])
    const over = typeAll(filled, [S2A, 3], [S2A, 3500])

    it('changes only that box, keystroke by keystroke', () => {
      expect(fee(rows, over, S2A)).toEqual([3500, undefined])
      expect(fee(rows, over, S2B)).toEqual([4000, 'Session 2'])
      expect(fee(rows, over, S2)).toEqual([4000, undefined])
      expect(changeCount(rows, over, STORED)).toBe(3)
    })

    it('the source still changes the boxes that hold its fill, and only those', () => {
      const again = typeAll(over, [S2, 4200])
      expect(fee(rows, again, S2A)).toEqual([3500, undefined])
      expect(fee(rows, again, S2B)).toEqual([4200, 'Session 2'])
    })

    it('clearing the source takes back only its own fill, and typing in it again fills', () => {
      const cleared = typeAll(over, [S2, null])
      expect(fee(rows, cleared, S2A)).toEqual([3500, undefined])
      expect(fee(rows, cleared, S2B)).toEqual([null, undefined])
      expect(fee(rows, typeAll(cleared, [S2, 4100]), S2B)).toEqual([4100, 'Session 2'])
    })

    it('clearing the box typed over takes back nothing', () => {
      const cleared = typeAll(over, [S2A, null])
      expect(fee(rows, cleared, S2A)).toEqual([null, undefined])
      expect(fee(rows, cleared, S2B)).toEqual([4000, 'Session 2'])
      expect(fee(rows, typeAll(cleared, [S2, 4200]), S2A)).toEqual([null, undefined])
    })

    it('after a save every box is a stored fee and stands alone', () => {
      const saved = rowsOf([price(1002, { price: 4000 }), price(1003, { price: 4000 })])
      expect(fee(saved, type(saved, {}, S2, 'price', 4200), S2A)).toEqual([4000, undefined])
    })

    it('a weekend typed over keeps its own fee, and its infant fee stays with the source', () => {
      const weekends = rowsOf()
      let edits = type(weekends, {}, 'session_4001', 'family_rate_standard', 500)
      edits = type(weekends, edits, 'session_4001', 'family_rate_infant', 75)
      edits = type(weekends, edits, 'session_4002', 'family_rate_standard', 450)
      edits = type(weekends, edits, 'session_4001', 'family_rate_infant', 80)
      expect(row(shownRows(weekends, edits), 'session_4002')).toMatchObject({
        values: { family_rate_standard: 450, family_rate_infant: 80 },
        filledFrom: { family_rate_infant: 'Family Camp 1' },
      })
      expect(row(shownRows(weekends, edits), 'session_4001').values.family_rate_standard).toBe(500)
    })
  })

  it('a stored fee that lands under a filled box wins (Copy, or another person, set it)', () => {
    const edits = type(rowsOf(), {}, 'session_1002', 'price', 4000)
    const after = rowsOf([price(1003, { price: 3500 })])
    expect(fee(after, edits, 'session_1003')).toEqual([3500, undefined])
    expect(changeCount(after, edits, STORED)).toBe(1)
  })

  it('never fills a read-only, locked or AG row, nor from a fee that is not valid', () => {
    const rows = rowsOf([price(1003, { not_running: true }), price(3002, { not_running: true })])
    const camp = type(rows, {}, 'session_1002', 'price', 4000)
    expect(fee(rows, camp, 'session_1003')).toEqual([null, undefined])
    expect(row(shownRows(rows, camp), 'session_2001').filledFrom).toEqual({})
    expect(fee(rows, type(rows, {}, 'session_3001', 'price', 3900), 'session_3002')[0]).toBeNull()
    const open = rowsOf()
    expect(fee(open, type(open, {}, 'session_1002', 'price', 40.5), 'session_1003')[0]).toBeNull()
    expect(fee(open, type(open, {}, 'session_1002', 'price', -5), 'session_1003')[0]).toBeNull()
  })

  it('never fills adult weekends or B*Mitzvah', () => {
    const rows = rowsOf()
    const edits = type(rows, {}, 'session_6001', 'price', 550)
    expect(changeCount(rows, edits, STORED)).toBe(1)
    expect(changeCount(rows, type(rows, {}, 'type_bmitzvah', 'price', 900), STORED)).toBe(1)
  })

  it("an AG row shows its parent's fee as it is typed", () => {
    const rows = rowsOf()
    const edits = type(rows, {}, 'session_1002', 'price', 4000)
    expect(row(shownRows(rows, edits), 'session_2001').values.price).toBe(4000)
  })
})

describe('priceWrites', () => {
  const writes = (rows: SetupRow[], edits: SeasonEdits) =>
    priceWrites(shownRows(rows, edits)).map((w) => [
      w.cm_id,
      w.price ?? null,
      w.family_rate_standard ?? null,
      w.family_rate_infant ?? null,
    ])

  it('writes only what changed, filled boxes too, and never an AG fee', () => {
    const rows = rowsOf([price(1001, { price: 1200 })])
    expect(writes(rows, type(rows, {}, 'session_1002', 'price', 4000))).toEqual([
      [1002, 4000, null, null],
      [1003, 4000, null, null],
    ])
  })

  it('writes the B*Mitzvah box to every B*Mitzvah session', () => {
    const rows = rowsOf()
    expect(writes(rows, type(rows, {}, 'type_bmitzvah', 'price', 900))).toEqual([
      [7001, 900, null, null],
      [7002, 900, null, null],
    ])
  })

  it('a weekend writes its own two rates, and nothing for its Adult Reg', () => {
    const rows = rowsOf([price(4001, rates(450, 70)), price(4002, rates(450, 70))])
    expect(writes(rows, type(rows, {}, 'session_4001', 'family_rate_standard', 500))).toEqual([
      [4001, null, 500, 70],
    ])
    expect(writes(rows, {})).toEqual([])
  })

  // The server refuses cents, and one refused fee refuses the whole PUT: a repair nobody asked for must not stop a save.
  it('leaves a repair out when the stored fee has cents', () => {
    const scit = rowsOf([price(5001, { price: 1500.5 }), price(5002, { price: 1600 })])
    expect(row(scit, 'type_scit').feesDiffer).toBe(true)
    expect(writes(scit, {})).toEqual([])
  })
})

describe('priceWrites with a session marked cancelled', () => {
  const MARKED = [
    session(5003, 'Third Training', 'scit', 'teen', '2027-06-14', '2027-07-03'),
    session(5004, 'Fall Training', 'scit', 'downTheMountain', '2027-10-01', '2027-10-03'),
    session(1009, 'Session 9', 'main', 'summer', '2027-06-14', '2027-06-26'),
    session(7009, 'B*Mitzvah Year 9', 'bmitzvah', 'downTheMountain', '2026-09-09', '2027-05-01'),
  ]
  const withMarked = (prices: Price[] = [], locked = false) =>
    buildRows(SESSIONS, [], [], facts([PAIRED, ...prices], locked), 2027, MARKED)
  const scit = (rows: SetupRow[], edits: SeasonEdits) =>
    priceWrites(shownRows(rows, edits)).map((w) => [w.cm_id, w.price])

  it('writes a shared fee to the marked ones in its own box, and to no other', () => {
    const rows = withMarked([5001, 5002, 5003].map((id) => price(id, { price: 1500 })))
    expect(scit(rows, type(rows, {}, 'type_scit', 'price', 1600))).toEqual([
      [5001, 1600],
      [5002, 1600],
      [5003, 1600],
    ])
  })

  it('clears it there too', () => {
    const rows = withMarked([5001, 5002, 5003].map((id) => price(id, { price: 1500 })))
    expect(scit(rows, type(rows, {}, 'type_scit', 'price', null))).toEqual([
      [5001, null],
      [5002, null],
      [5003, null],
    ])
  })

  it('changes nothing on the card: no row, no count, no difference, no Save for it alone', () => {
    const prices = [
      price(5001, { price: 1500 }),
      price(5002, { price: 1500 }),
      price(5003, { price: 900 }),
    ]
    const rows = withMarked(prices)
    const same = rowsOf(prices)
    const seen = (r: SetupRow) => ({ ...r, cancelledCmIds: [] })
    expect(rows.map(seen)).toEqual(same.map(seen))
    expect(scit(rows, {})).toEqual([])
  })

  it('goes along when Save gives one fee to sessions that differ', () => {
    const rows = withMarked([price(5001, { price: 1500 }), price(5003, { price: 900 })])
    expect(scit(rows, {})).toEqual([
      [5002, 1500],
      [5003, 1500],
    ])
  })

  // The server refuses the whole PUT over a fee set before Round 1 posted. One that does not run is never written.
  it('leaves out one whose fee is locked, and one that does not run', () => {
    const locked = withMarked([price(5003, { price: 900 })], true)
    expect(scit(locked, type(locked, {}, 'type_scit', 'price', 1600))).toEqual([
      [5001, 1600],
      [5002, 1600],
    ])
    const off = withMarked([price(5003, { not_running: true })])
    expect(scit(off, type(off, {}, 'type_scit', 'price', 1600))).toEqual([
      [5001, 1600],
      [5002, 1600],
    ])
    const blank = withMarked([], true)
    expect(scit(blank, type(blank, {}, 'type_scit', 'price', 1600))).toContainEqual([5003, 1600])
  })
})

const STORED = { records: [] as ConfigRow[], deadline: null }

describe('the season line (dates, deadline, limited at)', () => {
  const record = (config_key: string, value: unknown, id = `r_${config_key}`): ConfigRow => ({
    id,
    config_key,
    value,
  })

  it('reads the stored value, 80 for a threshold never saved, and the edit over it', () => {
    const stored = { records: [record('priority_reg_date', '2026-10-19')], deadline: '2027-02-01' }
    expect(seasonValue('priority_reg_date', {}, stored)).toBe('2026-10-19')
    expect(seasonValue('aid_deadline', {}, stored)).toBe('2027-02-01')
    expect(seasonValue('limited_threshold', {}, stored)).toBe(80)
    const edits = setSeasonValue({}, 'limited_threshold', 85, stored)
    expect(seasonValue('limited_threshold', edits, stored)).toBe(85)
    expect(changeCount([], edits, stored)).toBe(1)
    expect(changeCount([], setSeasonValue({}, 'limited_threshold', 80, stored), stored)).toBe(0)
  })

  it('an emptied date or threshold is never a change: there is no Clear', () => {
    const stored = { records: [record('priority_reg_date', '2026-10-19')], deadline: '2027-02-01' }
    let edits = setSeasonValue({}, 'priority_reg_date', '', stored)
    edits = setSeasonValue(edits, 'aid_deadline', '', stored)
    edits = setSeasonValue(edits, 'limited_threshold', null, stored)
    expect(changeCount([], edits, stored)).toBe(0)
  })
})

describe('buildWrites', () => {
  // The server checks each write against the other figure it holds, so the pair must be good halfway too
  it('writes a lowered goal before the Max, and any other goal after it (#2942)', () => {
    const gradeRecords = [{ id: 'm', config_key: '1001', value: { capacity_override: 110 } }]
    const budgetRecords = [
      { id: 'g', config_key: 'session_1001', value: { participant_goal: 100 } },
    ]
    const rows = buildRows(SESSIONS, gradeRecords, budgetRecords, facts(), 2027)
    const written = (goal: number | null, max: number) => {
      const edits = type(
        rows,
        type(rows, {}, 'session_1001', 'participant_goal', goal),
        'session_1001',
        'capacity_override',
        max
      )
      const w = buildWrites({
        rows,
        edits,
        year: 2027,
        stored: { records: [], deadline: null },
        gradeRecords,
        budgetRecords,
        thresholdId: undefined,
      })
      return [w.loweredGoals.length, w.grades.length, w.goals.length]
    }
    expect(written(80, 90)).toEqual([1, 1, 0])
    expect(written(null, 90)).toEqual([1, 1, 0])
    expect(written(120, 130)).toEqual([0, 1, 1])
  })

  const grade = (config_key: string, value: unknown, id: string): ConfigRow => ({
    id,
    config_key,
    value,
  })

  it('writes only the rows and dates that changed, each to its own record', () => {
    const gradeRecords = [
      grade('1001', { min_grade: 2, max_grade: 4, capacity_override: null }, 'g1'),
      grade('1002', { min_grade: 4, max_grade: 9, capacity_override: null }, 'g2'),
    ]
    const budgetRecords = [grade('session_1001', { participant_goal: 60, session_fee: 9 }, 'b1')]
    const rows = buildRows(SESSIONS, gradeRecords, budgetRecords, facts(), 2027)
    let edits = type(rows, {}, 'session_1001', 'max_grade', 5)
    edits = type(rows, edits, 'session_1001', 'participant_goal', 66)
    edits = type(rows, edits, 'type_scit', 'participant_goal', 30)
    edits = setSeasonValue(edits, 'early_reg_date', '2026-10-26', STORED)
    const w = buildWrites({
      rows,
      edits,
      year: 2027,
      stored: { records: [], deadline: null },
      gradeRecords,
      budgetRecords,
      thresholdId: undefined,
    })
    expect(w.prices).toEqual([])
    expect(w.deadline).toBeNull()
    expect(w.threshold).toEqual([])
    expect(w.grades).toEqual([
      {
        id: 'g1',
        cells: [
          'session_1001.min_grade',
          'session_1001.max_grade',
          'session_1001.capacity_override',
        ],
        payload: {
          category: 'session_availability',
          subcategory: '2027',
          config_key: '1001',
          value: { min_grade: 2, max_grade: 5, capacity_override: null },
        },
      },
    ])
    expect(w.goals.map((g) => [g.id, g.payload['config_key'], g.payload['value']])).toEqual([
      ['b1', 'session_1001', { participant_goal: 66, session_fee: 9 }],
      [undefined, 'type_scit', { participant_goal: 30 }],
    ])
    expect(w.dates).toHaveLength(1)
    expect(w.dates[0]).toMatchObject({
      id: undefined,
      cells: ['early_reg_date'],
      payload: { category: 'registration', config_key: 'early_reg_date', value: '2026-10-26' },
    })
  })
})

describe('dropCells', () => {
  it('forgets what was saved and keeps what was typed since', () => {
    const rows = rowsOf()
    const saved = type(
      rows,
      type(rows, {}, 'session_6001', 'price', 550),
      'session_1001',
      'price',
      1200
    )
    const now = type(rows, saved, 'session_1001', 'price', 1300)
    const left = dropCells(now, saved, ['session_6001.price', 'session_1001.price'])
    expect(Object.keys(left)).toEqual(['session_1001.price'])
  })
})

describe('foldNames', () => {
  it('names each program once', () => {
    const rows = rowsOf().filter((r) => r.key.startsWith('session_800'))
    expect(foldNames(rows)).toBe('Hebrew 1')
  })
})

describe('problems', () => {
  const problem = (rows: SetupRow[], edits: SeasonEdits, key: string) =>
    row(shownRows(rows, edits), key).problem

  it('refuses a fee that is not above 0 or not whole, and half a Family Camp pair', () => {
    const rows = rowsOf()
    expect(problem(rows, type(rows, {}, 'session_6001', 'price', -5), 'session_6001')).toBe(
      'A fee must be more than 0'
    )
    expect(problem(rows, type(rows, {}, 'session_6001', 'price', 5.5), 'session_6001')).toBe(
      'A fee is whole dollars'
    )
    expect(
      problem(rows, type(rows, {}, 'session_4003', 'family_rate_standard', 450), 'session_4003')
    ).toBe('Family Camp needs a fee and an infant fee, or neither')
  })

  it('refuses a Max below the goal, whichever of the two was typed (#2942)', () => {
    const saved = (goal: number | null, max: number | null) =>
      rowsOf([], false, [
        { id: 'g', config_key: 'session_1001', value: { participant_goal: goal } },
        { id: 'm', config_key: '1001', value: { capacity_override: max } },
      ])
    const after = (rows: SetupRow[], field: RowField, value: number | null) =>
      problem(rows, type(rows, {}, 'session_1001', field, value), 'session_1001')
    const words = "Max can't be below the goal"
    expect(after(saved(100, 110), 'capacity_override', 99)).toBe(words)
    expect(after(saved(100, 110), 'participant_goal', 111)).toBe(words)
    expect(after(saved(100, 110), 'participant_goal', 110)).toBeNull()
    // A blank Max is always allowed, and so is a 0, which reads as blank
    expect(after(saved(100, 110), 'capacity_override', null)).toBeNull()
    expect(after(saved(100, 110), 'capacity_override', 0)).toBeNull()
    // A pair already wrong stops no other save
    expect(after(saved(100, 90), 'max_grade', 5)).toBeNull()
  })

  it('refuses a lowest grade above the highest, whichever of the two was picked', () => {
    const saved = (min_grade: number | null, max_grade: number | null) =>
      rowsOf([], false, [{ id: 'm', config_key: '1001', value: { min_grade, max_grade } }])
    const after = (rows: SetupRow[], field: RowField, value: number | null) =>
      problem(rows, type(rows, {}, 'session_1001', field, value), 'session_1001')
    const words = "The lowest grade can't be above the highest"
    expect(after(saved(3, 5), 'min_grade', 6)).toBe(words)
    expect(after(saved(3, 5), 'max_grade', 2)).toBe(words)
    expect(after(saved(3, 5), 'min_grade', 5)).toBeNull()
    // Either may stay blank
    expect(after(saved(3, null), 'min_grade', 12)).toBeNull()
    expect(after(saved(6, 5), 'max_grade', null)).toBeNull()
    // A pair already wrong stops no other save
    expect(after(saved(6, 5), 'capacity_override', 50)).toBeNull()
  })

  it("counts an all-gender cabin's Max of 0, which is no places (owner, 2026-12-26)", () => {
    const saved = (goal: number | null, max: number | null) =>
      rowsOf([], false, [
        { id: 'g', config_key: 'session_2001', value: { participant_goal: goal } },
        { id: 'm', config_key: '2001', value: { capacity_override: max } },
      ])
    const after = (rows: SetupRow[], field: RowField, value: number | null) =>
      problem(rows, type(rows, {}, 'session_2001', field, value), 'session_2001')
    const words = "Max can't be below the goal"
    expect(after(saved(8, null), 'capacity_override', 0)).toBe(words)
    expect(after(saved(null, 0), 'participant_goal', 8)).toBe(words)
    expect(after(saved(0, null), 'capacity_override', 0)).toBeNull()
    expect(after(saved(null, null), 'capacity_override', 0)).toBeNull()
  })

  it('a not-running row takes no edit, but an all-gender cabin takes its Max and goal', () => {
    const off = { not_running: true }
    const edited = (prices: Price[], key: string) => {
      const rows = rowsOf(prices)
      const edits = (
        ['min_grade', 'capacity_override', 'participant_goal'] as const
      ).reduce<SeasonEdits>((all, field) => type(rows, all, key, field, 4), {})
      const { values } = row(shownRows(rows, edits), key)
      return [values.min_grade, values.capacity_override, values.participant_goal]
    }
    expect(edited([price(1002, off)], 'session_1002')).toEqual([null, null, null])
    expect(edited([price(2001, off)], 'session_2001')).toEqual([null, 4, 4])
  })

  it('a fee of 0 reads as blank', () => {
    const rows = rowsOf()
    const edits = type(rows, {}, 'session_6001', 'price', 0)
    expect(fee(rows, edits, 'session_6001')[0]).toBeNull()
    // A goal of 0 is a goal.
    expect(
      row(shownRows(rows, type(rows, {}, 'session_1001', 'participant_goal', 0)), 'session_1001')
        .values.participant_goal
    ).toBe(0)
  })
})
