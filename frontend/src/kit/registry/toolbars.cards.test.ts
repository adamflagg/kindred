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

  it("lists a page's own header row as final", () => {
    expect(toolbar.find((e) => e.export === 'KIT_TOOLBAR_PAGE')?.status).toBe('final')
  })

  it('has one row above a list, one box for ticked rows and two search boxes, all settled', () => {
    for (const id of [
      'toolbar.row-list',
      'toolbar.row-list-card',
      'toolbar.row-list-dialog',
      'toolbar.row-hero-band',
      'toolbar.row-picked',
      'toolbar.search-small',
      'toolbar.search-big',
    ]) {
      expect(toolbar.find((e) => e.id === id)?.status, id).toBe('final')
    }
    expect(toolbar.filter((e) => e.export === 'ToolbarSearch')).toHaveLength(2)
  })

  it('counts 21 provisional toolbar entries', () => {
    expect(toolbar.filter((e) => e.status === 'provisional')).toHaveLength(21)
  })
})
