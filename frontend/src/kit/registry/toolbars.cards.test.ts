import { describe, expect, it } from 'vitest'
import { KIT_REGISTRY } from './index'

// Card surfaces are the card family's (plan 02, kit Card). A toolbar row that sits in a card
// captures only its inner row; the call site draws the card with Card around it.
describe('toolbar rows hand their card surfaces to Card', () => {
  const toolbar = KIT_REGISTRY.filter((e) => e.family === 'toolbar')

  it('registers no toolbar row for a card surface', () => {
    const ids = toolbar.map((e) => e.id)
    for (const gone of [
      'toolbar.row-velocity-card',
      'toolbar.row-pipeline-card',
      'toolbar.row-parse-card',
      'toolbar.row-sync-card',
      'toolbar.row-audit-card',
    ]) {
      expect(ids).not.toContain(gone)
    }
  })

  it.each([
    ['toolbar.row-velocity-controls', 'card.lodge'],
    ['toolbar.row-pipeline-filters', 'card.tint-parchment'],
  ])('records %s as the row inside %s', (id, card) => {
    expect(toolbar.find((e) => e.id === id)?.nearest).toContain(card)
  })

  it("lists a page's own header row as final", () => {
    expect(toolbar.find((e) => e.export === 'KIT_TOOLBAR_PAGE')?.status).toBe('final')
  })

  it('counts 70 provisional toolbar entries', () => {
    expect(toolbar.filter((e) => e.status === 'provisional')).toHaveLength(70)
  })
})
