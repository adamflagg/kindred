import { describe, expect, it } from 'vitest'

import { CATALOG, GROUPS, pcDoc } from './programsCostsFixtures'
import { buildContents, cardView, editKey, NOT_OPEN, rowsOf } from './programsCostsModel'
import { storeSessionNames } from '../../../../test/sessionNames'

storeSessionNames()

// Owner, 377: Manage > Registration is the one place that marks a cancelled session. The catalog leaves it out
// (useAidSessionCatalog), so the card has no row for it, and the rules hold no second list.
describe('cancelled sessions on Programs and costs', () => {
  it('draws a session that runs, though an older version of the rules called it not running', () => {
    const doc = pcDoc()
    doc.cost.not_running_session_cm_ids = [1000102]
    const camp = cardView(doc, GROUPS, CATALOG).groups[0]
    expect(camp?.running.map((r) => r.session.cmId)).toContain(1000102)
  })

  it('keeps a cancelled session’s group in the rules through a save that moves another one', () => {
    const doc = pcDoc()
    const sessions = CATALOG.filter((s) => s.cmId !== 1000102)
    const view = cardView(doc, GROUPS, sessions)
    expect(rowsOf(view).map((r) => r.session.cmId)).not.toContain(1000102)
    const edits = new Map([[editKey(1000104), NOT_OPEN]])
    const { contents } = buildContents(doc, view, sessions, edits)
    const programs = contents.programs as typeof doc.programs
    expect(programs['not_aided']?.session_cm_ids).toContain(1000104)
    expect(programs['summer']?.session_cm_ids).toContain(1000102)
    expect(contents.cost).toBeUndefined()
  })
})
