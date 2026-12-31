import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { QueryObserver, type QueryObserverOptions } from '@tanstack/react-query'
import { clearCache, queryClient, invalidateSyncData } from './queryClient'
import { pb } from '../lib/pocketbase'
import { goToLogin } from './loginRedirect'
import { invalidateBunkingQueries } from './queryInvalidation'
import { invalidateLodgingRegistryQueries, queryKeys } from './queryKeys'
import { childPlanCountsQuery } from '../hooks/session/boardYearSessions'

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
      // The boxes for the sessions' short names: a sync adds sessions, and gives a new season last season's names.
      'session-names',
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

  it('reads friend groups again after a sync: who shows in one depends on who is enrolled', () => {
    invalidateSyncData()

    const invalidated = spy.mock.calls.map(
      (call: unknown[]) => (call[0] as { queryKey: string[] }).queryKey[0]
    )
    // The board's members, the panel's, and Compare's pairs (under the groups' own key)
    expect(invalidated).toEqual(
      expect.arrayContaining([
        'locked-group-members',
        'locked-group-members-panel',
        queryKeys.lockedGroupsByCamper('scn-1', 'sess-1', 2027)[0],
      ])
    )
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

describe('a completed sync and the reads already on file', () => {
  afterEach(() => queryClient.clear())

  const stale = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated

  // Built with the readers' own factories: a prefix in the list that no reader uses refreshes nothing.
  it.each<[string, readonly unknown[]]>([
    ['the camper side panel', queryKeys.camperDetails('1000001', 2026)],
    [
      "a camper's siblings and their cabins",
      queryKeys.camperSiblings(7001, 1000001, 2026, 'child'),
    ],
    ["Compare Scenarios' CampMinder column", queryKeys.productionAssignments([1000002], 2026)],
    ['who is enrolled, for Compare Scenarios', queryKeys.enrolledAttendeeCmIds([1000002], 2026)],
    ['which all-gender sessions have cabins', childPlanCountsQuery(2026, null, []).queryKey],
    ['the Geographic Data page', queryKeys.geoAllCanonicals('city', 2026, true, true)],
    ["the Summer sessions page's counts", queryKeys.sessionStats('session-1', 'main')],
    ["Check Bunking's impossible requests", queryKeys.preCheck(1000002, 2026)],
    ['Session Availability', queryKeys.sessionAvailability(2027)],
    // What Process Requests rewrites, on the Requests tab, the camper page and the side panel.
    ['the Requests tab', queryKeys.bunkRequestsCount('1000002', 2026)],
    ["the camper page's requests", queryKeys.personAllBunkRequests(1000001, 2026)],
    ["the side panel's requests", queryKeys.personBunkRequests(1000001, 2026)],
    ["the camper's original answers", queryKeys.originalBunkRequestsByRequesterCmId(1000001, 2026)],
    ["an expanded row's request summary", queryKeys.camperRequestSummary(1000001, 2026)],
    ['the Check Bunking report', queryKeys.postCheck(1000002, 2026, undefined)],
    ["Compare Scenarios' scenario", queryKeys.draftAssignments('scn-1', 1000002, 2026)],
    ["Compare Scenarios' scores", queryKeys.scenarioValidation('scn-1', 1000002, 2026)],
    ["Weekend Setup's unresolved cabin names", queryKeys.lodgingIngestIssues(2026)],
    ["Weekend Setup's cabins with no clear weekend", queryKeys.sessionAttributionQueue(2026)],
    ["Registration's session list", queryKeys.adminSessions(2027)],
    ["Registration's Copy from last year", ['populate-sessions', 2027]],
    ['who can be picked for a new request', queryKeys.sessionCampers(1000002, 2026)],
    ['who shares a school or town', queryKeys.camperCohorts(1000001, 1000002, 2026)],
  ])('reads %s again', (_what, key) => {
    queryClient.setQueryData(key, {})
    invalidateSyncData('process_requests')
    expect(stale(key)).toBe(true)
  })

  // A sync ends with the same tables rewritten as either button, and more.
  it.each([
    ['Refresh Bunking', invalidateBunkingQueries],
    ['Refresh Housing', invalidateLodgingRegistryQueries],
  ])('reads again at least what %s does', (_button, refresh) => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    const readAgain = (act: () => void) => {
      spy.mockClear()
      act()
      return spy.mock.calls.map(([filters]) => String(filters?.queryKey?.[0]))
    }
    const afterButton = readAgain(() => refresh(queryClient))
    const afterSync = readAgain(() => invalidateSyncData('bunk_assignments'))
    spy.mockRestore()
    expect(afterButton.filter((root) => !afterSync.includes(root))).toEqual([])
  })

  it('reads each of them once, so an open list does not start over', () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    invalidateSyncData('process_requests')
    const keys = spy.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey))
    spy.mockRestore()
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([])
  })
})

describe('clearCache', () => {
  const stops: Array<() => void> = []
  let answerServer: (response: unknown) => void

  // An open page's read. `reads` hands back v1, v2, ... so a second read shows in the data.
  const onScreen = (key: string, options: Partial<QueryObserverOptions<string>> = {}) => {
    const queryFn = vi.fn(() => Promise.resolve(`v${queryFn.mock.calls.length}`))
    const observer = new QueryObserver<string>(queryClient, {
      queryKey: [key],
      queryFn,
      ...options,
    })
    stops.push(observer.subscribe(() => undefined))
    return { queryFn, observer }
  }

  beforeEach(() => {
    vi.mocked(globalThis.fetch).mockImplementation(
      () => new Promise((resolve) => (answerServer = resolve as (response: unknown) => void))
    )
  })

  afterEach(() => {
    for (const stop of stops.splice(0)) stop()
    queryClient.clear()
    vi.mocked(globalThis.fetch)
      .mockReset()
      .mockResolvedValue({} as Response)
  })

  it('reads again what is on screen, and only once the server has cleared its own cache', async () => {
    const { queryFn, observer } = onScreen('open-page')
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe('v1'))

    const cleared = clearCache()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(queryFn).toHaveBeenCalledTimes(1)
    // What is on screen stays there while the server works.
    expect(observer.getCurrentResult().data).toBe('v1')

    answerServer({ ok: true })
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe('v2'))
    expect(queryFn).toHaveBeenCalledTimes(2)
    expect(await cleared).toBe(true)
  })

  it('drops the pages nobody has open, so they load fresh when opened', async () => {
    queryClient.setQueryData(['closed-page'], 'old')
    const cleared = clearCache()
    answerServer({ ok: true })
    await cleared
    expect(queryClient.getQueryData(['closed-page'])).toBeUndefined()
  })

  it('keeps the note that a Jotform pull is being watched: it is no saved read', async () => {
    const watch = { year: 2026, since: '2026-09-24T07:00:00Z' }
    queryClient.setQueryData(queryKeys.jotformPullWatch(), watch)
    const cleared = clearCache()
    answerServer({ ok: true })
    await cleared
    expect(queryClient.getQueryData(queryKeys.jotformPullWatch())).toEqual(watch)
  })

  it("keeps a closed season's typing that was not saved: staff were told it would be there", async () => {
    const unsaved = { edits: new Map([['awards.minimum', '125']]), message: 'No answer' }
    queryClient.setQueryData(queryKeys.aidScenarioUnsaved(2027), unsaved)
    const cleared = clearCache()
    answerServer({ ok: true })
    await cleared
    expect(queryClient.getQueryData(queryKeys.aidScenarioUnsaved(2027))).toEqual(unsaved)
  })

  it('keeps a read that is switched off, and marks it old', async () => {
    queryClient.setQueryData(['switched-off'], 'old')
    const { queryFn } = onScreen('switched-off', { enabled: false })
    const cleared = clearCache()
    answerServer({ ok: true })
    await cleared
    expect(queryFn).not.toHaveBeenCalled()
    expect(queryClient.getQueryState(['switched-off'])).toMatchObject({
      data: 'old',
      isInvalidated: true,
    })
  })

  it('does not keep the answer of a first read that began before the clear', async () => {
    const answers: Array<(value: string) => void> = []
    const queryFn = vi.fn(() => new Promise<string>((resolve) => answers.push(resolve)))
    const { observer } = onScreen('still-loading', { queryFn })
    const cleared = clearCache()
    answerServer({ ok: true })
    await cleared
    expect(queryFn).toHaveBeenCalledTimes(2)
    answers[0]?.('old')
    answers[1]?.('fresh')
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe('fresh'))
  })

  it.each([
    ['refuses', () => answerServer({ ok: false, status: 500 })],
    ['cannot be reached', () => answerServer(Promise.reject(new TypeError('Failed to fetch')))],
  ])('says no and leaves everything alone when the server %s', async (_how, answer) => {
    const { queryFn, observer } = onScreen('open-page')
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe('v1'))
    queryClient.setQueryData(['closed-page'], 'kept')

    const cleared = clearCache()
    answer()
    const said = await cleared
    expect(queryClient.getQueryData(['closed-page'])).toBe('kept')
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(said).toBe(false)
  })

  it('goes to sign in when the login has expired: trying again could not work', async () => {
    const signedOut = vi.spyOn(pb.authStore, 'clear').mockImplementation(() => undefined)
    vi.mocked(goToLogin).mockClear()
    const cleared = clearCache()
    answerServer({ ok: false, status: 401 })
    expect(await cleared).toBe(false)
    expect(signedOut).toHaveBeenCalledOnce()
    expect(goToLogin).toHaveBeenCalledOnce()
    signedOut.mockRestore()
    vi.mocked(goToLogin).mockClear()
  })

  it('keeps a sign-in made since, when the refusal is of the one before it', async () => {
    const token = vi.spyOn(pb.authStore, 'token', 'get').mockReturnValue('before')
    const signedOut = vi.spyOn(pb.authStore, 'clear').mockImplementation(() => undefined)
    vi.mocked(goToLogin).mockClear()
    const cleared = clearCache()
    token.mockReturnValue('signed-in-again')
    answerServer({ ok: false, status: 401 })
    expect(await cleared).toBe(false)
    expect(signedOut).not.toHaveBeenCalled()
    expect(goToLogin).not.toHaveBeenCalled()
    signedOut.mockRestore()
    token.mockRestore()
  })
})

describe('a read that fails', () => {
  // The app's own client, whole: the rule and the wait both come from its defaults.
  const failing = (error: Error, queryKey: readonly unknown[] = ['retry-rule']) => {
    const queryFn = vi.fn(() => Promise.reject(error))
    const shown = vi.fn()
    queryClient.fetchQuery({ queryKey, queryFn }).catch(shown)
    return { queryFn, shown }
  }
  const answered = (status: number) => Object.assign(new Error(`answered ${status}`), { status })

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    queryClient.clear()
    vi.useRealTimers()
  })

  it('shows a server error at once', async () => {
    const { queryFn, shown } = failing(answered(500))
    await vi.advanceTimersByTimeAsync(0)
    expect(shown).toHaveBeenCalledTimes(1)
    expect(queryFn).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the server is briefly away', answered(503), ['retry-rule']],
    ['the connection drops', new TypeError('Failed to fetch'), ['retry-rule']],
    ['the server is away from a Camperships page', answered(503), ['financial-aid', 'grid', 2026]],
  ])('asks once more after a second when %s, then shows the error', async (_when, error, key) => {
    const { queryFn, shown } = failing(error, key)
    await vi.advanceTimersByTimeAsync(999)
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(shown).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(queryFn).toHaveBeenCalledTimes(2)
    expect(shown).toHaveBeenCalledTimes(1)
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

  // Whoever sent the request (lib/pocketbase.ts, useApiWithAuth) has already cleared the token it
  // was refused for, so one that is still there was signed in since, in another tab.
  it('keeps a sign-in made since', async () => {
    vi.mocked(goToLogin).mockClear()
    const token = vi.spyOn(pb.authStore, 'token', 'get').mockReturnValue('signed-in-again')
    const clear = vi.spyOn(pb.authStore, 'clear').mockImplementation(() => undefined)

    const mutation = queryClient.getMutationCache().build(queryClient, {
      mutationFn: () => Promise.reject(Object.assign(new Error('expired'), { status: 401 })),
    })
    await expect(mutation.execute(undefined)).rejects.toThrow('expired')

    expect(clear).not.toHaveBeenCalled()
    expect(goToLogin).not.toHaveBeenCalled()
    clear.mockRestore()
    token.mockRestore()
  })
})
