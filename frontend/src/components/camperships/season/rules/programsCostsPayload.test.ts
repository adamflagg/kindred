import { describe, expect, it } from 'vitest'

import {
  buildContents,
  cardView,
  editKey,
  NOT_OPEN,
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
 * layout moved, the document did not. JSON text, not toEqual, so an id's place in a list counts.
 */
describe('a save sends what it always sent', () => {
  const bytes = (v: unknown) => JSON.stringify(v)

  it('nothing at all when nothing changed', () => {
    expect(save([])).toEqual({})
  })

  it('a weekend switched off: the cost section, its Adult Reg session left alone', () => {
    expect(bytes(save([[1002201, 'nr', 'true']]))).toBe(
      bytes({ cost: { ...seasonDoc().cost, not_running_session_cm_ids: [1002201, 1002203] } })
    )
  })

  it('a weekend moved: the programs section, its Adult Reg session where it was listed', () => {
    const programs = seasonDoc().programs
    programs['family_camp']!.session_cm_ids = [1002201, 1002203, 1002204]
    programs['not_aided']!.session_cm_ids = [1002901, 1002902, 1002903, 1002202]
    expect(bytes(save([[1002202, 'g', NOT_OPEN]]))).toBe(bytes({ programs }))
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
