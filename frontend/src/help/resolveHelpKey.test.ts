import { describe, expect, it } from 'vitest'
import entries from './helpKeys.json'
import { HELP_AREAS, resolveHelpKey } from './resolveHelpKey'

describe('resolveHelpKey', () => {
  it('maps a screen route to its key', () => {
    expect(resolveHelpKey('/aid/today', '')).toBe('aid.today')
  })
  it('resolves a path-segment tab to its screen when no tab entry exists', () => {
    expect(resolveHelpKey('/aid/money/ledger', '')).toBe('aid.money')
  })
  it('matches a ?tab= query entry over its parent screen', () => {
    // seeded only if such an entry exists; parent must still resolve
    expect(resolveHelpKey('/users', '?tab=roles')).toMatch(/^people\.users/)
  })
  it('ignores a trailing slash and route params', () => {
    expect(resolveHelpKey('/summer/session/1000001/board/', '')).toBe('summer.session')
  })
  it('falls back to the area key for an unknown route inside an area', () => {
    expect(resolveHelpKey('/summer/not-a-page', '')).toBe('summer')
  })
  it('falls back to people for an unknown route under any people-area prefix', () => {
    expect(resolveHelpKey('/campers/not-a-page', '')).toBe('people')
    expect(resolveHelpKey('/users/not-a-page', '')).toBe('people')
    expect(resolveHelpKey('/camper/1000001/not-a-page', '')).toBe('people')
  })
  it('resolves a weekend session ref to the session entry, not the area', () => {
    expect(resolveHelpKey('/weekend/1000001', '')).toBe('weekend.session')
  })
  it('keeps the literal weekend sessions route above the param route', () => {
    expect(resolveHelpKey('/weekend/sessions', '')).toBe('weekend.sessions')
  })
  it('maps Weekend › Setup to its own key, not to a weekend named "setup" (#3511)', () => {
    expect(resolveHelpKey('/weekend/setup', '')).toBe('weekend.setup')
    expect(resolveHelpKey('/weekend/setup/units', '')).toBe('weekend.setup')
    expect(resolveHelpKey('/weekend/setup/jotform', '?session=1000002')).toBe('weekend.setup')
  })
  it('maps Summer › Setup to its own key, not to the Summer area (#3511)', () => {
    expect(resolveHelpKey('/summer/setup', '')).toBe('summer.setup')
    expect(resolveHelpKey('/summer/setup/requests', '')).toBe('summer.setup')
  })
  it('maps Analytics › Today to its own key (#3207 PR 8)', () => {
    expect(resolveHelpKey('/analytics/today', '')).toBe('analytics.today')
  })
  it('maps Camperships › Requests › Form intake to its own key, not the Requests page', () => {
    expect(resolveHelpKey('/aid/requests/intake', '')).toBe('aid.requests.intake')
    expect(resolveHelpKey('/aid/requests', '')).toBe('aid.requests')
  })
  it('maps Manage › Session Lineage to its own key', () => {
    expect(resolveHelpKey('/manage/lineage', '')).toBe('manage.lineage')
  })
  it('maps Manage › Registration to its own key', () => {
    expect(resolveHelpKey('/manage/registration', '')).toBe('manage.registration')
  })
  it('maps Manage › Geo Data, each of its lists, and Audit Log to keys of their own', () => {
    expect(resolveHelpKey('/manage/geo', '')).toBe('manage.geo')
    expect(resolveHelpKey('/manage/geo/cities', '?year=2027')).toBe('manage.geo')
    expect(resolveHelpKey('/manage/audit', '?type=settings')).toBe('manage.audit')
  })
  it('maps the camper detail screen to its key', () => {
    expect(resolveHelpKey('/camper/1000001', '')).toBe('people.camper')
  })
  it('falls back to home for anything else', () => {
    expect(resolveHelpKey('/nowhere', '')).toBe('home')
  })
  it('has unique, well-formed keys whose area is known', () => {
    const keys = entries.map((e) => e.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const e of entries) {
      expect(e.key).toMatch(/^[a-z]+(\.[a-z0-9-]+)*$/)
      expect(HELP_AREAS).toContain(e.area)
      expect(e.key === e.area || e.key.startsWith(`${e.area}.`)).toBe(true)
    }
    // the area fallback returns the area name as a key, so each must exist
    for (const a of HELP_AREAS) expect(keys).toContain(a)
  })
})
