import { describe, expect, it } from 'vitest'

import {
  adultRegWords,
  cardNames,
  cardView,
  NOT_OPEN,
  notOpenNames,
  resolveProgram,
  UNFILED,
  usesWeekendTable,
  weekendDates,
  withSeasonPrices,
  type CardRow,
} from './programsCostsModel'
import { SEASON, SEASON_GROUPS, SEASON_PRICES, seasonDoc } from './programsCostsSeasonFixtures'
import { storeSessionNames } from '../../../../test/sessionNames'

storeSessionNames()

const view = (doc = seasonDoc(), sessions = SEASON) =>
  cardView(withSeasonPrices(doc, SEASON_PRICES), SEASON_GROUPS, sessions, new Set())
const allRows = (v = view()): CardRow[] => [
  ...v.groups.flatMap((g) => [...g.running, ...g.notRunning]),
  ...v.notOpen,
  ...v.unfiled,
]
const row = (cmId: number, v = view()) => allRows(v).find((r) => r.session.cmId === cmId)
const words = (cmId: number, v = view()) => adultRegWords(row(cmId, v)!)

describe('Adult Reg on the Rules card (owner 2026-12-21)', () => {
  it('resolves one no program lists to its weekend’s program, as the server does', () => {
    const doc = seasonDoc()
    const weekend = { cmId: 1002203, type: 'family' }
    expect(resolveProgram(doc, 1002303, 'family_adult')).toBeNull()
    expect(resolveProgram(doc, 1002303, 'family_adult', weekend)).toBe('family_camp')
    // An explicit id still wins, as in lookup.py.
    expect(resolveProgram(doc, 1002301, 'family_adult', weekend)).toBe('womens_weekend')
  })

  it('draws no row for one paired with a weekend; it rides on the weekend’s', () => {
    for (const id of [1002301, 1002302, 1002303]) expect(row(id)).toBeUndefined()
    expect(row(1002201)?.adultRegs.map((a) => a.session.cmId)).toEqual([1002301])
  })

  it('says "same fee" only where that is true, else the fee Manage holds', () => {
    expect(words(1002201)).toEqual({ text: 'same fee', differs: false })
    expect(words(1002202)).toEqual({ text: '$450 on Manage', differs: true })
    // no fee of its own on file: it pays its weekend's
    expect(words(1002203)).toEqual({ text: 'same fee', differs: false })
    // no Adult Reg session at all
    expect(words(1002204)).toBeNull()
    expect(words(1002401)).toBeNull()
  })

  it('reads "$500" and "500.00" as one fee, and a fee where the weekend has none as a difference', () => {
    const at = (standard: string | null, own: string | null) =>
      adultRegWords({
        ...row(1002201)!,
        standard,
        adultRegs: [{ session: row(1002201)!.session, fees: own === null ? [] : [own] }],
      })
    expect(at('500', '500.00')?.differs).toBe(false)
    expect(at(null, '500')).toEqual({ text: '$500 on Manage', differs: true })
  })

  it('keeps a row for one that matches no weekend, marked', () => {
    expect(row(1002309)).toMatchObject({ group: 'weekend_pool', noWeekend: true, tuition: '480' })
    expect(row(1002401)?.noWeekend).toBe(false)
  })

  it('keeps a row when its weekend is one CampMinder no longer returns', () => {
    const sessions = SEASON.map((s) => (s.cmId === 1002201 ? { ...s, retired: true as const } : s))
    expect(row(1002301, view(seasonDoc(), sessions))?.noWeekend).toBe(true)
  })
})

describe('a session nobody has filed (owner 2026-12-21, option A)', () => {
  it('is its own list, never Not open to aid', () => {
    expect(view().unfiled.map((r) => [r.session.name, r.group, r.program])).toEqual([
      ['Winter Helpers Weekend', UNFILED, null],
    ])
    expect(view().notOpen.map((r) => r.session.cmId)).not.toContain(1002402)
    expect(view().notOpen.every((r) => r.group === NOT_OPEN)).toBe(true)
  })

  it('leaves out an Adult Reg its weekend answers for', () => {
    const doc = seasonDoc()
    doc.programs['family_camp']!.session_cm_ids = [1002201, 1002202, 1002204] // Family Camp 3 unfiled too
    expect(view(doc).unfiled.map((r) => r.session.cmId)).toEqual([1002203, 1002402])
  })
})

describe('names on the card', () => {
  it('uses the Camperships short names for camp and B*Mitzvah', () => {
    expect(cardNames(row(1002101)!)).toEqual({ name: 'Session 2', yearName: '', full: 'Session 2' })
    expect(cardNames(row(1002501)!)).toMatchObject({
      name: 'B*Mitzvah Y1 East Bay',
      full: "Camp's B*Mitzvah Program Year 1 - East Bay",
    })
    // apart, the two in-training sessions keep their own names (owner 2026-10-10)
    expect(cardNames(row(1002103)!).name).toBe('Counselor In-Training')
  })

  it('splits a weekend’s stable name from this year’s', () => {
    expect(cardNames(row(1002202)!)).toMatchObject({
      name: 'Family Camp 2',
      yearName: 'Pride LGBTQ+ Family Camp',
    })
    expect(cardNames(row(1002203)!)).toMatchObject({ name: 'Family Camp 3', yearName: '' })
    expect(cardNames(row(1002204)!)).toMatchObject({
      name: 'Prospective Families Weekend',
      yearName: '',
    })
    // An unmatched Adult Reg: the CampMinder name, the one to look for there.
    expect(cardNames(row(1002309)!)).toMatchObject({
      name: 'Adult Reg: Lakeside Weekend',
      yearName: '',
    })
  })

  it('names Not open to aid once per program', () => {
    expect(notOpenNames(view().notOpen).map((n) => n.name)).toEqual([
      'Hebrew 1',
      'Crew Kids at Camp',
    ])
  })

  it('writes a weekend’s dates without the year', () => {
    const dates = (startDate: string, endDate: string) =>
      weekendDates({ ...row(1002201)!.session, startDate, endDate })
    expect(dates('2027-05-28 07:00:00.000Z', '2027-05-31 07:00:00.000Z')).toBe('May 28–31')
    expect(dates('2027-09-30', '2027-10-02')).toBe('Sep 30 – Oct 2')
    expect(dates('2027-09-30', '2027-09-30')).toBe('Sep 30')
    expect(dates('2027-09-30', '')).toBe('Sep 30')
    expect(dates('', '')).toBe('')
  })

  it('lists weekends in the table and everything else in columns', () => {
    expect(usesWeekendTable(row(1002201)!)).toBe(true)
    expect(usesWeekendTable(row(1002401)!)).toBe(true)
    expect(usesWeekendTable(row(1002309)!)).toBe(true)
    expect(usesWeekendTable(row(1002501)!)).toBe(false)
    expect(usesWeekendTable(row(1002102)!)).toBe(false)
  })
})

describe('an Adult Reg session the rules hold apart from its weekend', () => {
  it('keeps a row of its own while its group differs, so staff can see it and move it', () => {
    const doc = seasonDoc()
    doc.programs['family_camp']!.session_cm_ids = [1002201, 1002203, 1002204]
    doc.programs['not_aided']!.session_cm_ids = [1002901, 1002902, 1002903, 1002202]
    expect(row(1002302, view(doc))).toMatchObject({
      group: 'weekend_pool',
      apart: true,
      noWeekend: false,
    })
    expect(row(1002202, view(doc))?.adultRegs).toEqual([])
    // the ones that agree still ride
    expect(row(1002301, view(doc))).toBeUndefined()
  })

  it('and while only one of the two is switched off', () => {
    const doc = seasonDoc()
    doc.cost.not_running_session_cm_ids = [1002201, 1002203, 1002303]
    expect(row(1002301, view(doc))).toMatchObject({ apart: true, notRunning: false })
    expect(row(1002303, view(doc))).toBeUndefined()
  })

  it('a different program in the same group is not apart', () => {
    expect(resolveProgram(seasonDoc(), 1002301, 'family_adult')).toBe('womens_weekend')
    expect(row(1002301)).toBeUndefined()
  })
})

describe('a missing Adult Reg fee the checks warn about', () => {
  const pins = new Set([1002303])
  it('is named on its weekend, never "same fee"', () => {
    expect(adultRegWords(row(1002203)!, pins)).toEqual({ text: 'no fee on Manage', differs: true })
    expect(adultRegWords(row(1002203)!)).toEqual({ text: 'same fee', differs: false })
    // a weekend with no fee either: the row's own "No fee yet" says it
    expect(adultRegWords({ ...row(1002203)!, standard: null }, pins)?.differs).toBe(false)
  })
})
