import { describe, expect, it } from 'vitest'

import {
  buildContents,
  cardView,
  editKey,
  NOT_OPEN,
  resolveProgram,
  withSeasonPrices,
  type EditField,
} from './programsCostsModel'
import { SEASON, SEASON_GROUPS, SEASON_PRICES, seasonDoc } from './programsCostsSeasonFixtures'

const save = (edits: Array<[number, EditField, string]>, doc = seasonDoc()) =>
  buildContents(
    doc,
    cardView(withSeasonPrices(doc, SEASON_PRICES), SEASON_GROUPS, SEASON, new Set()),
    SEASON,
    new Map(edits.map(([id, f, v]) => [editKey(id, f), v]))
  ).contents

/**
 * What a save sends, written down from the card before it was redrawn (each case passed against the old card too): the
 * layout moved, the document did not (a weekend's own Adult Reg is the one exception, below). JSON text, not toEqual, so an id's place in a list counts.
 */
describe('a save sends what it always sent', () => {
  const bytes = (v: unknown) => JSON.stringify(v)

  it('nothing at all when nothing changed', () => {
    expect(save([])).toEqual({})
  })

  it('both SCIT sessions moved', () => {
    const programs = seasonDoc().programs
    programs['summer']!.session_cm_ids = [1002101, 1002102]
    programs['school']!.session_cm_ids = [1002501, 1002103, 1002104]
    expect(
      bytes(
        save([
          [1002103, 'g', 'school_pool'],
          [1002104, 'g', 'school_pool'],
        ])
      )
    ).toBe(bytes({ programs }))
  })

  it('an unfiled session put in a group beside one moved out of Not open to aid, in session order', () => {
    const programs = seasonDoc().programs
    programs['not_aided']!.session_cm_ids = [1002901, 1002902]
    programs['womens_weekend']!.session_cm_ids = [1002401, 1002301, 1002302, 1002309, 1002402, 1002903] // prettier-ignore
    expect(
      bytes(
        save([
          [1002903, 'g', 'weekend_pool'],
          [1002402, 'g', 'weekend_pool'],
        ])
      )
    ).toBe(bytes({ programs }))
  })
})

/**
 * An Adult Reg session has no row of its own, so what staff do to its weekend is done to it too (owner's brief
 * 2026-12-21). Only in the save that touches the weekend: every other Adult Reg stays exactly as stored.
 */
describe('an Adult Reg session goes with its weekend', () => {
  const ids = (doc: unknown, program: string) =>
    (doc as Record<string, { session_cm_ids: number[] }>)[program]?.session_cm_ids

  it('moved: its own listing is dropped, so the server reads it through the weekend', () => {
    const doc = seasonDoc()
    const programs = seasonDoc().programs
    programs['family_camp']!.session_cm_ids = [1002201, 1002203, 1002204]
    programs['womens_weekend']!.session_cm_ids = [1002401, 1002301, 1002309]
    programs['not_aided']!.session_cm_ids = [1002901, 1002902, 1002903, 1002202]
    const saved = save([[1002202, 'g', NOT_OPEN]], doc)
    expect(JSON.stringify(saved)).toBe(JSON.stringify({ programs }))
    const after = { ...doc, programs: saved.programs as typeof doc.programs }
    const weekend = { cmId: 1002202, type: 'family' }
    expect(resolveProgram(after, 1002302, 'family_adult', weekend)).toBe('not_aided')
  })

  it('moved where a program claims every Adult Reg by type: it is listed beside its weekend', () => {
    const doc = seasonDoc()
    doc.programs['womens_weekend']!.session_types = ['family_adult']
    const { programs } = save([[1002202, 'g', NOT_OPEN]], doc)
    expect(ids(programs, 'not_aided')).toEqual([1002901, 1002902, 1002903, 1002202, 1002302])
    expect(ids(programs, 'womens_weekend')).toEqual([1002401, 1002301, 1002309])
  })

  it('no weekend moved: another session moving leaves every Adult Reg listing alone', () => {
    const { programs } = save([[1002903, 'g', 'weekend_pool']])
    expect(ids(programs, 'womens_weekend')).toEqual([1002401, 1002301, 1002302, 1002309, 1002903])
  })

  it('switched off and on again with it', () => {
    expect(save([[1002201, 'nr', 'true']]).cost?.['not_running_session_cm_ids']).toEqual([
      1002201, 1002301, 1002203, 1002303,
    ])
    expect(save([[1002203, 'nr', 'false']]).cost?.['not_running_session_cm_ids']).toEqual([])
  })

  it('one the rules hold apart is staff’s own to move: its weekend’s save never overrides its pick', () => {
    const doc = seasonDoc()
    doc.programs['womens_weekend']!.session_cm_ids = [1002401, 1002301, 1002309]
    doc.programs['not_aided']!.session_cm_ids = [1002901, 1002902, 1002903, 1002302]
    const { programs } = save([[1002202, 'g', 'camp_pool']], doc)
    expect(programs).toBeUndefined() // no per-person program there: nothing moves
    const moved = save(
      [
        [1002202, 'g', NOT_OPEN],
        [1002302, 'g', 'weekend_pool'],
      ],
      doc
    ).programs
    expect(ids(moved, 'not_aided')).toEqual([1002901, 1002902, 1002903, 1002202])
    expect(ids(moved, 'womens_weekend')).toEqual([1002401, 1002301, 1002309, 1002302])
  })
})
