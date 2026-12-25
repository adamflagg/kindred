import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

import { documentKey } from '../hooks/camperships/useAidScenarioPricing'
import { compareKey, type AidRequestSet, type CompareQuery } from '../services/camperships/aidApi'
import {
  invalidateAidMoneyQueries,
  invalidateAidRulesQueries,
  invalidateAidScenarioQueries,
  queryKeys,
} from './queryKeys'

describe('Camperships query keys', () => {
  it("sit under one 'financial-aid' prefix, so a sync or a write can invalidate by prefix (spec §10)", () => {
    expect(queryKeys.aidRemaining(2027, null, null).slice(0, 2)).toEqual(
      queryKeys.aidRemainingPrefix()
    )
    expect(queryKeys.aidRemainingPrefix()[0]).toBe(queryKeys.aidPrefix()[0])
  })

  it('puts a household page under the prefix invalidateAidMoneyQueries refreshes (review M4)', () => {
    expect(queryKeys.aidHouseholdPage(2027, 1000001).slice(0, 2)).toEqual(
      queryKeys.aidHouseholdPagePrefix()
    )
  })

  it('tell a live read from a past one, and the two axes apart', () => {
    expect(queryKeys.aidRemaining(2027, null, null)).not.toEqual(
      queryKeys.aidRemaining(2027, '2026-04-01', null)
    )
    expect(queryKeys.aidRemaining(2027, '2026-04-01', 'campminder')).not.toEqual(
      queryKeys.aidRemaining(2027, '2026-04-01', 'recorded')
    )
  })
})

describe("invalidateAidMoneyQueries (spec §10; #2924's invalidation table)", () => {
  const keysOf = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.map(([args]) => (args as { queryKey: unknown[] }).queryKey)

  it('returns a promise that settles only once every refresh it starts has (build ruling 1)', async () => {
    let finish: (() => void) | undefined
    const gridRefetch = new Promise<void>((resolve) => {
      finish = resolve
    })
    const invalidateQueries = vi.fn((args: { queryKey: readonly unknown[] }) =>
      args.queryKey[1] === 'grid' ? gridRefetch : Promise.resolve()
    )
    let settled = false
    const done = invalidateAidMoneyQueries({ invalidateQueries }).then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    finish?.()
    await done
    expect(settled).toBe(true)
  })

  it('keeps the application key under the prefix every write refreshes', () => {
    expect(queryKeys.aidApplication(2027, 1000001).slice(0, 2)).toEqual(
      queryKeys.aidApplicationPrefix()
    )
  })

  it('refreshes every read a write can move, and leaves the definitions and the jump index', () => {
    const invalidateQueries = vi.fn()
    void invalidateAidMoneyQueries({ invalidateQueries })
    expect(keysOf(invalidateQueries)).toEqual([
      ['financial-aid', 'remaining'],
      ['financial-aid', 'budget'],
      ['financial-aid', 'grid'],
      ['financial-aid', 'today'],
      ['financial-aid', 'household-page'],
      ['financial-aid', 'application'],
      ['financial-aid', 'rules'],
      // Every write logs a row (spec §4.11), so every write moves Season › History (D49).
      ['financial-aid', 'history'],
      ['financial-aid', 'scenarios'],
      ['financial-aid', 'to-place'],
      ['financial-aid', 'grants'],
      ['financial-aid', 'ledger'],
      ['financial-aid', 'reports'],
      // Form intake (PR 3): a cancel, a settled session or an added request moves a row's Became.
      ['financial-aid', 'intake'],
      // Manage › Registration reads Round 1's lock and the sessions the aid rules say aren't running.
      ['season-facts'],
    ])
  })

  it('refreshes the jump index too when a write changes who has aid activity (payer shares)', () => {
    const invalidateQueries = vi.fn()
    void invalidateAidMoneyQueries({ invalidateQueries }, { jumpIndex: true })
    expect(keysOf(invalidateQueries)).toEqual([
      ['financial-aid', 'remaining'],
      ['financial-aid', 'budget'],
      ['financial-aid', 'grid'],
      ['financial-aid', 'today'],
      ['financial-aid', 'household-page'],
      ['financial-aid', 'application'],
      ['financial-aid', 'rules'],
      ['financial-aid', 'history'],
      ['financial-aid', 'scenarios'],
      ['financial-aid', 'to-place'],
      ['financial-aid', 'grants'],
      ['financial-aid', 'ledger'],
      ['financial-aid', 'reports'],
      ['financial-aid', 'intake'],
      ['season-facts'],
      ['financial-aid', 'jump-index'],
    ])
    expect(queryKeys.aidJumpIndex(2027).slice(0, 2)).toEqual(queryKeys.aidJumpIndexPrefix())
  })
})

describe('the Requests grid key', () => {
  it('sits under the grid prefix, apart per season, as-of and axis', () => {
    expect(queryKeys.aidGrid(2027, null, null).slice(0, 2)).toEqual(queryKeys.aidGridPrefix())
    expect(queryKeys.aidGrid(2027, null, null)).not.toEqual(
      queryKeys.aidGrid(2027, '2026-04-01', null)
    )
    expect(queryKeys.aidGrid(2027, '2026-04-01', 'campminder')).not.toEqual(
      queryKeys.aidGrid(2027, '2026-04-01', 'recorded')
    )
  })
})

describe('the approved-rules key (slice 2, read in the Requests grid)', () => {
  it('sits under the rules prefix, one key per version and one for the pricing read', () => {
    expect(queryKeys.aidRulesApproved(2027, 3).slice(0, 2)).toEqual(queryKeys.aidRulesPrefix())
    expect(queryKeys.aidRulesApproved(2027, null)).toEqual([
      'financial-aid',
      'rules',
      2027,
      'approved',
      'pricing',
    ])
    expect(queryKeys.aidRulesApproved(2027, 3)).not.toEqual(queryKeys.aidRulesApproved(2027, 4))
  })
})

describe('the Rounds & budget key (slice 2)', () => {
  it('sits under the budget prefix, apart per season, as-of and axis', () => {
    expect(queryKeys.aidBudget(2027, null, null).slice(0, 2)).toEqual(queryKeys.aidBudgetPrefix())
    expect(queryKeys.aidBudget(2027, null, null)).not.toEqual(
      queryKeys.aidBudget(2027, '2026-04-01', null)
    )
    expect(queryKeys.aidBudget(2027, '2026-04-01', 'campminder')).not.toEqual(
      queryKeys.aidBudget(2027, '2026-04-01', 'recorded')
    )
    expect(queryKeys.aidBudget(2027, null, null)).not.toEqual(queryKeys.aidBudget(2028, null, null))
    // The hook passes `past?.axis ?? null`: a null axis must key as the default, 'campminder'.
    expect(queryKeys.aidBudget(2027, '2026-04-01', null)).toEqual(
      queryKeys.aidBudget(2027, '2026-04-01', 'campminder')
    )
  })
})

describe('invalidateAidRulesQueries (slice 2; spec §10)', () => {
  const keysOf = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.map(([args]) => (args as { queryKey: unknown[] }).queryKey)

  it("refreshes the rules and Today's Finance line on a draft save, and no money read", () => {
    const invalidateQueries = vi.fn()
    void invalidateAidRulesQueries({ invalidateQueries })
    expect(keysOf(invalidateQueries)).toEqual([
      ['financial-aid', 'rules'],
      ['financial-aid', 'today'],
      // A draft save logs a rules row too (D49), though it prices nothing.
      ['financial-aid', 'history'],
      ['financial-aid', 'scenarios'],
    ])
  })

  it('refreshes every money read too on an approval, which re-prices the season', () => {
    const invalidateQueries = vi.fn()
    void invalidateAidRulesQueries({ invalidateQueries }, { priced: true })
    const keys = keysOf(invalidateQueries)
    expect(keys).toContainEqual(['financial-aid', 'budget'])
    expect(keys).toContainEqual(['financial-aid', 'grid'])
    expect(keys).toContainEqual(['financial-aid', 'household-page'])
    // History once, through the money helper: a second invalidation would restart the first refetch.
    expect(keys.filter((key) => key[1] === 'history')).toHaveLength(1)
    expect(queryKeys.aidRulesDraft(2027).slice(0, 2)).toEqual(queryKeys.aidRulesPrefix())
    expect(queryKeys.aidRulesApproved(2027, 3).slice(0, 2)).toEqual(queryKeys.aidRulesPrefix())
  })

  it("refreshes Money › Funders on an approval: its groups, and the line naming whose rules they follow, are the approved rules'", () => {
    const invalidateQueries = vi.fn()
    void invalidateAidRulesQueries({ invalidateQueries }, { priced: true })
    const keys = keysOf(invalidateQueries)
    expect(keys).toContainEqual(['financial-aid', 'sources'])
    expect(keys).toContainEqual(['financial-aid', 'funds'])
  })

  it('invalidates each prefix once on an approval, so no active read is cancelled and refetched twice', () => {
    const invalidateQueries = vi.fn()
    void invalidateAidRulesQueries({ invalidateQueries }, { priced: true })
    const keys = keysOf(invalidateQueries).map((k) => JSON.stringify(k))
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('Manage › Registration after a change made elsewhere', () => {
  const facts = [queryKeys.seasonFacts(2026), queryKeys.seasonFacts(2027)]
  it.each<[string, (qc: QueryClient) => Promise<void>]>([
    ['the aid rules are approved', (qc) => invalidateAidRulesQueries(qc, { priced: true })],
    ['Round 1 posts, or is undone', (qc) => invalidateAidMoneyQueries(qc)],
  ])('reads both seasons again when %s', async (_what, write) => {
    const qc = new QueryClient()
    for (const key of facts) qc.setQueryData(key, { prices: [] })
    await write(qc)
    for (const key of facts) expect(qc.getQueryState(key)?.isInvalidated).toBe(true)
  })
})

describe("Season › History's keys (D49)", () => {
  it('sit under the history prefix, apart per season, query and operation', () => {
    const query = { kind: 'holds', per_page: '50' }
    expect(queryKeys.aidHistoryPages(2027, query).slice(0, 2)).toEqual(queryKeys.aidHistoryPrefix())
    expect(queryKeys.aidHistoryOperation(2027, 'op0000000000003').slice(0, 2)).toEqual(
      queryKeys.aidHistoryPrefix()
    )
    expect(queryKeys.aidHistoryPages(2027, query)).not.toEqual(
      queryKeys.aidHistoryPages(2028, query)
    )
    expect(queryKeys.aidHistoryPages(2027, query)).not.toEqual(
      queryKeys.aidHistoryPages(2027, { per_page: '50' })
    )
    expect(queryKeys.aidHistoryPrefix()[0]).toBe(queryKeys.aidPrefix()[0])
  })
})

describe('invalidateAidScenarioQueries (slice 2; spec §7.4)', () => {
  it('refreshes the scenario reads only: a scenario never writes live awards', async () => {
    const invalidateQueries = vi.fn((_args: unknown) => Promise.resolve())
    await invalidateAidScenarioQueries({ invalidateQueries })
    expect(invalidateQueries.mock.calls).toHaveLength(1)
    expect(invalidateQueries.mock.calls[0]?.[0]).toMatchObject({
      queryKey: ['financial-aid', 'scenarios'],
    })
    expect(queryKeys.aidScenarios(2027).slice(0, 2)).toEqual(queryKeys.aidScenariosPrefix())
    expect(queryKeys.aidScenarioSensitivity(2027, 't', 's').slice(0, 2)).toEqual(
      queryKeys.aidScenariosPrefix()
    )
  })

  it('keys the compare under the scenario prefix, never at the sensitivity slot', () => {
    const ask = (requestSet: AidRequestSet, lastSeason: boolean, codes = ['A1']): CompareQuery => ({
      codes,
      requestSet,
      lastSeason,
      rules: false,
      lastRules: false,
      draft: true,
      asIfUnposted: false,
    })
    const compareOf = (query: CompareQuery) => queryKeys.aidScenarioCompare(2027, compareKey(query))
    const key = compareOf(ask({ kind: 'deadline' }, true, ['A1', 'B']))
    expect(key.slice(0, 2)).toEqual(queryKeys.aidScenariosPrefix())
    expect(key[3]).not.toBe('sensitivity')
    expect(compareOf(ask({ kind: 'all' }, false))).not.toEqual(
      compareOf(ask({ kind: 'deadline' }, false))
    )
    expect(compareOf(ask({ kind: 'all' }, false))).not.toEqual(
      compareOf(ask({ kind: 'all' }, true))
    )
    expect(compareOf(ask({ kind: 'all' }, false))).not.toEqual(
      compareOf({ ...ask({ kind: 'all' }, false), asIfUnposted: true })
    )
  })

  it('waits for the refetch: its promise settles only after the invalidation does', async () => {
    let release: () => void = () => undefined
    const invalidateQueries = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    let done = false
    const waiting = invalidateAidScenarioQueries({ invalidateQueries }).then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    release()
    await waiting
    expect(done).toBe(true)
  })

  it('keeps the scenario keys apart from every other aid read and from each other', () => {
    expect(queryKeys.aidScenarios(2027)).not.toEqual(queryKeys.aidScenarios(2028))
    expect(queryKeys.aidScenarioSensitivity(2027, 't1', 's')).not.toEqual(
      queryKeys.aidScenarioSensitivity(2027, 't2', 's')
    )
    expect(queryKeys.aidScenarioSensitivity(2027, 't', 's1')).not.toEqual(
      queryKeys.aidScenarioSensitivity(2027, 't', 's2')
    )
    expect(queryKeys.aidScenarios(2027)).not.toEqual(queryKeys.aidScenarioSensitivity(2027, '', ''))
    const otherPrefixes = Object.entries(queryKeys)
      .filter(([name]) => /^aid.*Prefix$/.test(name) && name !== 'aidScenariosPrefix')
      .map(([, build]) => (build as () => readonly unknown[])())
    expect(otherPrefixes.length).toBeGreaterThan(5)
    for (const prefix of otherPrefixes) expect(prefix).not.toEqual(queryKeys.aidScenariosPrefix())
  })
})

describe("each step's effect is a pure function of its key (lead ruling, review I1)", () => {
  // Real client: the filter each helper hands over decides what is marked stale.
  function seeded() {
    const client = new QueryClient()
    client.setQueryData(queryKeys.aidScenarios(2027), { w: 1 })
    client.setQueryData(queryKeys.aidScenarioSensitivity(2027, 't', 's'), { s: 1 })
    return client
  }
  const stale = (client: QueryClient, key: readonly unknown[]) =>
    client.getQueryState(key)?.isInvalidated

  it.each([
    ['a scenario write', (c: QueryClient) => invalidateAidScenarioQueries(c)],
    ['a rules write', (c: QueryClient) => invalidateAidRulesQueries(c)],
    ['an approval', (c: QueryClient) => invalidateAidRulesQueries(c, { priced: true })],
    ['a money write', (c: QueryClient) => invalidateAidMoneyQueries(c)],
  ])('%s refreshes the workspace and leaves every sensitivity read alone', async (_name, run) => {
    const client = seeded()
    await run(client)
    expect(stale(client, queryKeys.aidScenarios(2027))).toBe(true)
    expect(stale(client, queryKeys.aidScenarioSensitivity(2027, 't', 's'))).toBe(false)
  })

  // #3047 scan DECIDE 2 (lead #29 ruling 2). An evaluate prices the document in its key on the latest snapshot, the
  // approved rules (the Round 1 deadline, who is held) and the posted money. No scenario write moves those: a release
  // or a load changes the document (a new key), Update Applications a new pile (a new snapshot id, or the same pile
  // when nothing moved), and a keep, a rename or Make… leaves every input alone.
  const EVALUATE = queryKeys.aidScenarioEvaluate(
    2027,
    'snp1',
    'all',
    documentKey({ minimum: '100' })
  )
  function seededWithEvaluate() {
    const client = seeded()
    client.setQueryData(EVALUATE, { e: 1 })
    client.setQueryData(queryKeys.aidScenarioCompare(2027, 'q'), { c: 1 })
    client.setQueryData(queryKeys.aidPromotionPreview(2027, 'B'), { p: 1 })
    return client
  }

  it('a scenario write leaves an evaluate fresh, and still refreshes the workspace, the compare and Make…', async () => {
    const client = seededWithEvaluate()
    await invalidateAidScenarioQueries(client)
    expect(stale(client, EVALUATE)).toBe(false)
    expect(stale(client, queryKeys.aidScenarios(2027))).toBe(true)
    expect(stale(client, queryKeys.aidScenarioCompare(2027, 'q'))).toBe(true)
    expect(stale(client, queryKeys.aidPromotionPreview(2027, 'B'))).toBe(true)
  })

  it.each([
    ['a rules write', (c: QueryClient) => invalidateAidRulesQueries(c)],
    ['an approval', (c: QueryClient) => invalidateAidRulesQueries(c, { priced: true })],
    ['a money write', (c: QueryClient) => invalidateAidMoneyQueries(c)],
  ])(
    '%s re-prices every evaluate: it can move what one prices under the same key',
    async (_name, run) => {
      const client = seededWithEvaluate()
      await run(client)
      expect(stale(client, EVALUATE)).toBe(true)
    }
  )

  it('re-prices a new pile or a changed draft by its key (regression guard: the key holds both)', () => {
    expect(
      queryKeys.aidScenarioEvaluate(2027, 'snp2', 'all', documentKey({ minimum: '100' }))
    ).not.toEqual(EVALUATE)
    expect(
      queryKeys.aidScenarioEvaluate(2027, 'snp1', 'all', documentKey({ minimum: '125' }))
    ).not.toEqual(EVALUATE)
    expect(
      queryKeys.aidScenarioEvaluate(2027, 'snp1', 'deadline', documentKey({ minimum: '100' }))
    ).not.toEqual(EVALUATE)
  })

  it('invalidates the scenario prefix once on an approval, which money already covers', () => {
    const invalidateQueries = vi.fn()
    void invalidateAidRulesQueries({ invalidateQueries }, { priced: true })
    const scenarioCalls = invalidateQueries.mock.calls.filter(
      ([args]) =>
        JSON.stringify((args as { queryKey: unknown[] }).queryKey) ===
        JSON.stringify(queryKeys.aidScenariosPrefix())
    )
    expect(scenarioCalls).toHaveLength(1)
  })
})

describe('slice 3: what a Money or Grants write moves (spec §10; the invalidation map)', () => {
  const keysOf = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.map(([args]) => (args as { queryKey: unknown[] }).queryKey)

  it('refreshes the sources registry, the grantor directory and the funds for a registry write, last', () => {
    // Who-pays spec §5: Money › Funders reads the funds and their season terms, which a registry write moves too.
    const invalidateQueries = vi.fn()
    void invalidateAidMoneyQueries({ invalidateQueries }, { registry: true })
    expect(keysOf(invalidateQueries).slice(-3)).toEqual([
      ['financial-aid', 'sources'],
      ['financial-aid', 'grantors'],
      ['financial-aid', 'funds'],
    ])
  })

  it('keeps To place apart per season and per household scope (D26)', () => {
    expect(queryKeys.aidToPlace(2027, null).slice(0, 2)).toEqual(queryKeys.aidToPlacePrefix())
    expect(queryKeys.aidToPlace(2027, null)).not.toEqual(queryKeys.aidToPlace(2027, 1000001))
  })
})

describe("slice 4: Reports refresh with every money write (the Reports back end's invalidation table)", () => {
  it('keeps each report read under the reports prefix, apart per season, report and query', () => {
    const live = queryKeys.aidReport(2027, 'statistics', { round: '1' })
    expect(live.slice(0, 2)).toEqual(queryKeys.aidReportsPrefix())
    expect(live).not.toEqual(queryKeys.aidReport(2027, 'statistics', { round: '2' }))
    expect(live).not.toEqual(queryKeys.aidReport(2026, 'statistics', { round: '1' }))
    expect(live).not.toEqual(queryKeys.aidReport(2027, 'programs', { round: '1' }))
  })

  it("keeps the requests behind a count under the same prefix, so a write refreshes the grid's filter", () => {
    const ids = queryKeys.aidReportRequests(2027, 'statistics', { part: 'tier', tier: '1' })
    expect(ids.slice(0, 2)).toEqual(queryKeys.aidReportsPrefix())
    expect(ids).not.toEqual(
      queryKeys.aidReportRequests(2027, 'programs', { part: 'tier', tier: '1' })
    )
  })
})
