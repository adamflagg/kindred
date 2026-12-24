import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { queryClient, invalidateSyncData } from './queryClient'
import { aidRetry } from '../services/camperships/aidRetry'
import { pb } from '../lib/pocketbase'
import { goToLogin } from './loginRedirect'
import { queryKeys } from './queryKeys'

// The redirect itself, address and all, is loginRedirect.test.ts's.
vi.mock('./loginRedirect', () => ({ goToLogin: vi.fn() }))

vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))

describe('invalidateSyncData', () => {
  let spy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    spy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined)
  })

  afterEach(() => {
    spy.mockRestore()
  })

  it('invalidates all sync-dependent query key prefixes', () => {
    invalidateSyncData()

    const invalidatedPrefixes = spy.mock.calls.map(
      (call: unknown[]) => (call[0] as { queryKey: string[] }).queryKey[0]
    )

    // Every prefix that depends on synced CampMinder data must be invalidated.
    // Note: velocity, forecast, day1 use ['metrics', ...] prefix in queryKeys.ts,
    // so 'metrics' covers them. 'bunk-staff' is its own separate prefix.
    const requiredPrefixes = [
      'sessions',
      'all-sessions',
      'session',
      'session-stats',
      'session-groups',
      'session-programs',
      'campers',
      'all-campers',
      'camper',
      'enrolled-campers',
      // The camper journey: one server read since kindred#2776, which retired
      // the 'person-records' and 'person-housing' client reads it used to wait
      // on. 'household-journey' stays for the weekend board's household card,
      // which reads it directly. The dead 'camper-history' key is gone too.
      'camper-journey',
      'household-journey',
      // CR #4 (kindred#2753): the camper record's current-year rows read live
      // attendees/bunks, so a completed sync must invalidate this prefix too —
      // it was never on this list, so a sync never refreshed what it had just
      // written here.
      'camper-current-year-rows',
      'bunks',
      'bunk-assignments',
      'bunk-requests',
      'bunk-request-status',
      'historical-bunking',
      'bunk-staff',
      'metrics',
      'sync-status',
      // kindred#2759: a completed Jotform pull refreshes the admin tab.
      'jotform',
      // Camperships (spec §10): every aid read refreshes when a sync completes.
      'financial-aid',
      // The session lineage explorer lists every session CampMinder has.
      'lineage',
      // The season-facts read lists every session with its fee, and whose fee an AG session or an Adult Reg pays.
      'season-facts',
    ]

    for (const prefix of requiredPrefixes) {
      expect(invalidatedPrefixes, `Missing invalidation for '${prefix}'`).toContain(prefix)
    }
  })

  it("refreshes the Camperships session-name picker's 'camp-sessions' reads after a sync", () => {
    // useAidSessionNames reads synced camp_sessions under ['camp-sessions', ...], which is on no
    // other prefix; without this a sync that adds or renames a session leaves the session names
    // stale for the 30-minute cache default.
    invalidateSyncData()
    const invalidatedPrefixes = spy.mock.calls.map(
      (call: unknown[]) => (call[0] as { queryKey: string[] }).queryKey[0]
    )
    expect(invalidatedPrefixes).toContain('camp-sessions')
  })

  it('looks for a newer CSV upload once its processing completes', () => {
    invalidateSyncData()
    const invalidatedPrefixes = spy.mock.calls.map(
      (call: unknown[]) => (call[0] as { queryKey: string[] }).queryKey[0]
    )
    expect(invalidatedPrefixes).toContain(queryKeys.lastUploadSummary(2027)[0])
    expect(invalidatedPrefixes).toContain(queryKeys.sessionUploadChangesPrefix()[0])
  })

  it('fires server-side cache invalidation', () => {
    invalidateSyncData()
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/metrics/cache/invalidate',
      expect.objectContaining({ method: 'POST' })
    )
  })

  // The route requires bunking.manage (it used to be unauthenticated), so a bare
  // fetch would now 401 for every caller.
  it('sends the PocketBase token with the server-side invalidation', () => {
    // setup.ts stubs localStorage, which LocalAuthStore reads its token from.
    const tokenSpy = vi.spyOn(pb.authStore, 'token', 'get').mockReturnValue('test-token')
    try {
      invalidateSyncData()
      const init = vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[1] as RequestInit
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-token')
    } finally {
      tokenSpy.mockRestore()
    }
  })

  // kindred#2803: the server clears its weekend cache only for a sync that writes a
  // table the cache holds, so it has to be told which sync completed. The hourly
  // `bunk_assignments` sync used to wipe it for every open tab.
  it('names the completed sync so the server can scope what it clears', () => {
    invalidateSyncData('bunk_assignments')
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/metrics/cache/invalidate?sync_type=bunk_assignments',
      expect.objectContaining({ method: 'POST' })
    )
  })

  it('still invalidates every sync-dependent query key when a sync is named', () => {
    invalidateSyncData('bunk_assignments')
    const invalidatedPrefixes = spy.mock.calls.map(
      (call: unknown[]) => (call[0] as { queryKey: string[] }).queryKey[0]
    )
    expect(invalidatedPrefixes).toContain('weekend-roster')
    expect(invalidatedPrefixes).toContain('weekend-summary')
  })
})

describe('Camperships retry default', () => {
  it('gives every read under the financial-aid prefix aidRetry', () => {
    expect(aidRetry).toBeTypeOf('function')
    expect(
      queryClient.getQueryDefaults(['financial-aid', 'grid', 2026, 'live', 'campminder']).retry
    ).toBe(aidRetry)
    expect(queryClient.getQueryDefaults(['financial-aid', 'jump-index', 2026]).retry).toBe(aidRetry)
  })

  it("leaves every other surface on the app's own retry rule", () => {
    expect(queryClient.getQueryDefaults(['sessions', 2026]).retry).not.toBe(aidRetry)
    expect(queryClient.getQueryDefaults(['camp-sessions', 'names', 2026]).retry).not.toBe(aidRetry)
  })
})

describe('a mutation refused with 401', () => {
  it('signs out and goes to sign in', async () => {
    const clear = vi.spyOn(pb.authStore, 'clear').mockImplementation(() => undefined)

    const mutation = queryClient.getMutationCache().build(queryClient, {
      mutationFn: () => Promise.reject(Object.assign(new Error('expired'), { status: 401 })),
    })
    await expect(mutation.execute(undefined)).rejects.toThrow('expired')

    expect(clear).toHaveBeenCalledTimes(1)
    expect(goToLogin).toHaveBeenCalledTimes(1)
    clear.mockRestore()
  })
})
