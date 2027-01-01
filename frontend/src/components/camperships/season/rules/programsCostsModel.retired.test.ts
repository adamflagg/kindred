import { describe, expect, it } from 'vitest'

import type { CatalogSession } from '../../../../hooks/camperships/useAidSessionCatalog'
import { CATALOG, GROUPS, pcDoc } from './programsCostsFixtures'
import { cardNames, cardView, notOpenNames, rowsOf } from './programsCostsModel'
import { offeredSessionIds } from './rulesModel'
import { storeSessionNames } from '../../../../test/sessionNames'

storeSessionNames()

const ids = (view: ReturnType<typeof cardView>) => [
  ...view.groups.flatMap((g) => [...g.running, ...g.notRunning].map((r) => r.session.cmId)),
  ...view.notOpen.map((r) => r.session.cmId),
]

// PERSON-RETIRE (owner ruling OD-08 = a, "the mix"): Programs and costs is where finance chooses a session's group
// and price, so a session CampMinder no longer returns is not laid out there. What the rules already say about it
// stays in the document untouched.
describe('cardView retired sessions (OD-08)', () => {
  it('lays out no row for a retired session', () => {
    const retired: CatalogSession[] = CATALOG.map((s) =>
      s.cmId === 1000102 ? { ...s, retired: true } : s
    )
    expect(ids(cardView(pcDoc(), GROUPS, CATALOG, new Set()))).toContain(1000102)
    expect(ids(cardView(pcDoc(), GROUPS, retired, new Set()))).not.toContain(1000102)
  })

  it('keeps the name staff gave a weekend beside a retired one with the same, as the Weekend list does', () => {
    const weekend = CATALOG.find((s) => s.type === 'family')!
    const [kept, gone] = ['Family Camp 9: Harvest', 'Family Camp 9: Lanterns']
    const sessions: CatalogSession[] = [
      ...CATALOG.map((s) => (s === weekend ? { ...s, name: kept } : s)),
      { ...weekend, cmId: 9300231, name: gone, retired: true },
    ]
    const rows = rowsOf(cardView(pcDoc(), GROUPS, sessions, new Set()))
    const row = rows.find((r) => r.session.cmId === weekend.cmId)
    expect(row?.shortName).toBe('Family Camp 9')
  })

  it('names two class cohorts nobody named whole, on the not-open line too', () => {
    const [school] = CATALOG
    if (school === undefined) throw new Error('fixture')
    const cohorts = ['Family School - East Bay cohort', 'Family School - East Bay Saturday cohort']
    const sessions: CatalogSession[] = [
      ...CATALOG,
      ...cohorts.map((name, i) => ({ ...school, cmId: 9300232 + i, name, type: 'school' })),
    ]
    const rows = rowsOf(cardView(pcDoc(), GROUPS, sessions, new Set())).filter((r) =>
      cohorts.includes(r.session.name)
    )
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => cardNames(r).name)).toEqual(rows.map((r) => r.session.name))
    expect(notOpenNames(rows).map((n) => n.name)).toEqual(rows.map((r) => r.session.name))
  })

  it("does not promote a retired parent's AG session to a row of its own", () => {
    const retired: CatalogSession[] = CATALOG.map((s) =>
      s.cmId === 1000101 ? { ...s, retired: true } : s
    )
    const seen = ids(cardView(pcDoc(), GROUPS, retired, new Set()))
    expect(seen).not.toContain(1000101)
    expect(seen).not.toContain(1000103)
  })
})

describe('offeredSessionIds (the Rules editor’s session picks; OD-08)', () => {
  it('offers the season’s sessions in order, minus retired ones', () => {
    expect(offeredSessionIds([1, 2, 3], new Set([2]), new Set())).toEqual([1, 3])
  })

  it('keeps a retired session a program already lists, so it can still be unchecked', () => {
    expect(offeredSessionIds([1, 2, 3], new Set([2]), new Set([2]))).toEqual([1, 2, 3])
  })
})
