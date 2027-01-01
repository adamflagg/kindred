/**
 * The cabin-weekend attribution queue's shared data hook (kindred#2648 UI
 * half) — one fetch of `lodging_ingest_issues` (kind=ambiguous_session),
 * enriched with the server's unit names and labeled candidate weekends, and
 * the one-time confirm mutation. Both the admin tab and the board's modal
 * read this hook rather than each wiring the three underlying queries
 * themselves.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from './useCurrentYear'

/** The open rows; `newestSeen` is when the newest one was seen, which may be a row that is not listed. */
const listAmbiguousSessionIssues = vi.fn()
let newestSeen = ''
const confirmSessionAttribution = vi.fn()
const fetchWeekendSessions = vi.fn()
const fetchSessionAttributionCabinNames = vi.fn()
const fetchSessionAttributionConflicts = vi.fn()
const toastSuccess = vi.fn()
const toastError = vi.fn()

vi.mock('../services/lodgingCrud', () => ({
  listAmbiguousSessionIssues: async (...args: unknown[]) => ({
    rows: (await listAmbiguousSessionIssues(...args)) as unknown,
    newestSeen,
  }),
  confirmSessionAttribution: (...args: unknown[]) => confirmSessionAttribution(...args),
}))

vi.mock('../services/lodgingApi', () => ({
  fetchWeekendSessions: (...args: unknown[]) => fetchWeekendSessions(...args),
  fetchSessionAttributionCabinNames: (...args: unknown[]) =>
    fetchSessionAttributionCabinNames(...args),
  fetchSessionAttributionConflicts: (...args: unknown[]) =>
    fetchSessionAttributionConflicts(...args),
}))

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}))

import { useSessionAttributionQueue } from './useSessionAttributionQueue'
import { storeSessionNames } from '../test/sessionNames'

storeSessionNames()

const ROW_A = {
  id: 'q1',
  kind: 'ambiguous_session' as const,
  raw_value: 'Ridge I',
  source_field: 'Family Camp Cabin',
  year: 2026,
  household_cm_id: 2000001,
  person_cm_id: 0,
  suggested_session: 'sess_a',
  candidate_session_cm_ids: [940000010, 940000012],
  confirmed_session_cm_id: 0,
  occurrences: 3,
  resolved_alias: '',
  first_seen: '2026-08-18 00:00:00.000Z',
  last_seen: '2026-08-23 00:00:00.000Z',
  is_resolved: false,
  resolution_note: '',
}

// A stale sibling: same shape, older last_seen than ROW_A, no alias.
const ROW_STALE = {
  ...ROW_A,
  id: 'q9',
  raw_value: 'Tuolumne 2',
  candidate_session_cm_ids: [940000009, 940000010],
  last_seen: '2026-05-15 00:00:00.000Z',
}

const SESSIONS = [
  {
    session_id: 'sess_a',
    session_cm_id: 940000010,
    name: 'Family Camp 2: Spring Weekend',
    session_type: 'family',
    start_date: '2026-08-20',
    end_date: '2026-08-23',
  },
  {
    session_id: 'sess_b',
    session_cm_id: 940000012,
    name: 'Family Camp 6',
    session_type: 'family',
    start_date: '2026-09-24',
    end_date: '2026-09-27',
  },
]

let client: QueryClient

beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  newestSeen = ''
  listAmbiguousSessionIssues.mockResolvedValue([ROW_A])
  fetchSessionAttributionCabinNames.mockResolvedValue({
    year: 2026,
    rows: [{ issue_id: 'q1', unit_names: ['Willow 2', 'Willow 3'] }],
  })
  fetchWeekendSessions.mockResolvedValue({ year: 2026, sessions: SESSIONS })
  // No evidence by default — every pre-§12.8 expectation in this file is the
  // DEGRADED render, which is the state the queue must keep working in.
  fetchSessionAttributionConflicts.mockResolvedValue({ year: 2026, rows: [] })
  confirmSessionAttribution.mockResolvedValue({ id: 'q1', confirmed_session_cm_id: 940000010 })
})

const YEAR_CONTEXT: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026],
  isTransitioning: false,
  isYearReady: true,
}

function wrapper(context: CurrentYearContextType) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <CurrentYearContext.Provider value={context}>{children}</CurrentYearContext.Provider>
      </QueryClientProvider>
    )
  }
}

describe('useSessionAttributionQueue', () => {
  it('does not fetch until the year resolves', () => {
    renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper({ ...YEAR_CONTEXT, currentYear: 0, isYearReady: false }),
    })
    expect(listAmbiguousSessionIssues).not.toHaveBeenCalled()
  })

  it('fetches ambiguous-session queue rows for the current year', async () => {
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.data).toBeDefined()
    })
    expect(listAmbiguousSessionIssues).toHaveBeenCalledWith(2026)
  })

  it("names each row's cabins as the server does, and leaves a row it knows nothing of unnamed", async () => {
    listAmbiguousSessionIssues.mockResolvedValue([ROW_A, ROW_STALE])
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.items.find((i) => i.id === 'q1')?.resolvedUnitNames).toEqual([
        'Willow 2',
        'Willow 3',
      ])
    })
    expect(result.current.items.find((i) => i.id === 'q9')?.resolvedUnitNames).toEqual([])
    expect(fetchSessionAttributionCabinNames).toHaveBeenCalledWith(expect.anything(), 2026)
  })

  // The evidence reads every candidate weekend's board, so it is slow and never cached. Waiting for it, a known cabin
  // would read "not recognized yet" on every visit.
  it('names the cabins without waiting for the occupancy evidence', async () => {
    fetchSessionAttributionConflicts.mockReturnValue(new Promise(() => undefined))
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.items[0]?.resolvedUnitNames).toEqual(['Willow 2', 'Willow 3'])
    })
  })

  // The board's chip draws a count and the closed modal draws nothing, so neither needs a cabin's name.
  it('does not ask for the names for a caller that draws no row', async () => {
    const { result } = renderHook(() => useSessionAttributionQueue({ evidence: false }), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.items).toHaveLength(1)
    })
    expect(fetchSessionAttributionCabinNames).not.toHaveBeenCalled()
  })

  it('labels every candidate weekend and flags the suggested one', async () => {
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.data).toBeDefined()
    })
    const row = result.current.items.find((i) => i.id === 'q1')
    expect(row?.candidates).toEqual([
      expect.objectContaining({
        sessionCmId: 940000010,
        short: 'Family Camp 2',
        isSuggested: true,
      }),
      expect.objectContaining({
        sessionCmId: 940000012,
        short: 'Family Camp 6',
        isSuggested: false,
      }),
    ])
  })

  it('falls back to a numeric label for a candidate not in the fetched session list', async () => {
    listAmbiguousSessionIssues.mockResolvedValue([
      { ...ROW_A, candidate_session_cm_ids: [940000010, 9999999], suggested_session: '' },
    ])
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.data).toBeDefined()
    })
    const row = result.current.items[0]
    expect(row?.candidates.find((c) => c.sessionCmId === 9999999)?.short).toBe('#9999999')
  })

  it('flags a row strictly older than the batch freshest last_seen as stale', async () => {
    listAmbiguousSessionIssues.mockResolvedValue([ROW_A, ROW_STALE])
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.data).toBeDefined()
    })
    expect(result.current.items.find((i) => i.id === 'q1')?.isStale).toBe(false)
    expect(result.current.items.find((i) => i.id === 'q9')?.isStale).toBe(true)
  })

  it('keeps a row outdated when the newer one is gone because its weekends were cancelled', async () => {
    listAmbiguousSessionIssues.mockResolvedValue([ROW_STALE])
    newestSeen = ROW_A.last_seen
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.data).toBeDefined()
    })
    expect(result.current.items.map((i) => [i.id, i.isStale])).toEqual([['q9', true]])
  })

  // The module doc is explicit: "Only the primary queue query gates
  // isLoading/error for QueryGuard purposes; a failed name or session fetch
  // degrades the RENDER ... rather than blocking it." QueryGuard checks
  // isLoading before data, so if isLoading stays true while the queue's own
  // rows are already in hand, staff see a perpetual spinner instead of the
  // degraded-but-usable row the doc promises.
  it('stops loading once the queue resolves, even while name/session enrichment is still pending', async () => {
    fetchSessionAttributionCabinNames.mockReturnValue(new Promise(() => undefined))
    fetchWeekendSessions.mockReturnValue(new Promise(() => undefined))
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })
    expect(result.current.data).toBeDefined()
    expect(result.current.items[0]?.cabinNamesLoading).toBe(true)
  })

  // The names are cached, and a sync adds a row: the board's chip may bring it in before the names are asked again.
  it('counts a row the cached names do not hold as loading while they are fetched again', async () => {
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.items[0]?.cabinNamesLoading).toBe(false)
    })

    listAmbiguousSessionIssues.mockResolvedValue([ROW_A, ROW_STALE])
    fetchSessionAttributionCabinNames.mockReturnValue(new Promise(() => undefined))
    void client.invalidateQueries({ queryKey: ['session-attribution-queue'] })

    await waitFor(() => {
      expect(result.current.items).toHaveLength(2)
    })
    expect(result.current.items.find((i) => i.id === 'q9')?.cabinNamesLoading).toBe(true)
    expect(result.current.items.find((i) => i.id === 'q1')?.cabinNamesLoading).toBe(false)
  })

  it('degrades gracefully when the name fetch fails, rather than blocking the queue', async () => {
    fetchSessionAttributionCabinNames.mockRejectedValue(new Error('network'))
    const { result } = renderHook(() => useSessionAttributionQueue(), {
      wrapper: wrapper(YEAR_CONTEXT),
    })
    await waitFor(() => {
      expect(result.current.items[0]?.cabinNamesLoading).toBe(false)
    })
    expect(result.current.items[0]?.resolvedUnitNames).toEqual([])
  })

  describe('confirm', () => {
    it('writes confirmed_session_cm_id for the chosen candidate and reports success', async () => {
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.data).toBeDefined()
      })
      const row = result.current.items[0]
      if (!row) throw new Error('expected a row')

      result.current.confirm(row, 940000010)

      await waitFor(() => {
        expect(confirmSessionAttribution).toHaveBeenCalledWith('q1', 940000010)
      })
      await waitFor(() => {
        expect(toastSuccess).toHaveBeenCalledTimes(1)
      })
    })

    it('re-fetches the queue after a successful confirm, so the row drops off', async () => {
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.data).toBeDefined()
      })
      listAmbiguousSessionIssues.mockResolvedValue([])

      const row = result.current.items[0]
      if (!row) throw new Error('expected a row')
      result.current.confirm(row, 940000010)

      await waitFor(() => {
        expect(listAmbiguousSessionIssues).toHaveBeenCalledTimes(2)
      })
    })

    it('asks for the cabin names again after a confirm, as after any cabin or alias save', async () => {
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.items[0]?.resolvedUnitNames).toHaveLength(2)
      })
      const row = result.current.items[0]
      if (!row) throw new Error('expected a row')
      result.current.confirm(row, 940000010)

      await waitFor(() => {
        expect(fetchSessionAttributionCabinNames).toHaveBeenCalledTimes(2)
      })
    })

    it('reports a failure without throwing', async () => {
      confirmSessionAttribution.mockRejectedValue(new Error('candidate mismatch'))
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.data).toBeDefined()
      })
      const row = result.current.items[0]
      if (!row) throw new Error('expected a row')

      result.current.confirm(row, 940000010)

      await waitFor(() => {
        expect(toastError).toHaveBeenCalledWith('candidate mismatch')
      })
    })
  })

  /**
   * Occupancy evidence (§12.8, owner-ruled 2026-08-31 — closes no issue and
   * none is filed). The verdicts arrive computed from
   * `GET /api/lodging/attribution/conflicts`; what is pinned here is how the
   * queue row USES them.
   */
  describe('occupancy evidence', () => {
    // ROW_A's candidates are FC2 (940000010, the stored `suggested_session`)
    // and FC6 (940000012). Here FC2 is taken, so the guess must move to FC6.
    const DEMOTING_EVIDENCE = {
      year: 2026,
      rows: [
        {
          issue_id: 'q1',
          candidates: [
            {
              session_cm_id: 940000010,
              verdict: 'conflict',
              occupants: [
                {
                  kind: 'placement',
                  label: 'The Garcia Family',
                  leaf_name: 'Ridge I',
                  container_name: '',
                },
              ],
            },
            { session_cm_id: 940000012, verdict: 'free', occupants: [] },
          ],
          conflict_in_every_candidate: false,
          timestamp_suggested_session_cm_id: 940000010,
          conflict_aware_suggested_session_cm_id: 940000012,
          demotion_applied: true,
        },
      ],
    }

    it('moves the best guess to the conflict-aware pick — occupancy outranks the timestamp', async () => {
      fetchSessionAttributionConflicts.mockResolvedValue(DEMOTING_EVIDENCE)
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.items[0]?.demotion).toBeDefined()
      })
      const row = result.current.items[0]
      // The STORED suggestion is FC2 and it loses; without the evidence the
      // test above ("labels every candidate weekend") has FC2 suggested.
      expect(row?.candidates.find((c) => c.sessionCmId === 940000010)?.isSuggested).toBe(false)
      expect(row?.candidates.find((c) => c.sessionCmId === 940000012)?.isSuggested).toBe(true)
    })

    it("carries the server's family name onto the row, and leaves it unset when the server sent none", async () => {
      fetchSessionAttributionConflicts.mockResolvedValue({
        ...DEMOTING_EVIDENCE,
        rows: [{ ...DEMOTING_EVIDENCE.rows[0], family_name: 'The Johnson Family' }],
      })
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.items[0]?.familyName).toBe('The Johnson Family')
      })
    })

    it('leaves familyName unset when the server named nobody', async () => {
      fetchSessionAttributionConflicts.mockResolvedValue({
        ...DEMOTING_EVIDENCE,
        rows: [{ ...DEMOTING_EVIDENCE.rows[0], family_name: '' }],
      })
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.items[0]?.demotion).toBeDefined()
      })
      expect(result.current.items[0]?.familyName).toBeUndefined()
    })

    it('names BOTH weekends in the demotion, so the row can explain itself', async () => {
      fetchSessionAttributionConflicts.mockResolvedValue(DEMOTING_EVIDENCE)
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.items[0]?.demotion).toBeDefined()
      })
      expect(result.current.items[0]?.demotion).toEqual({
        fromShort: 'Family Camp 2',
        toShort: 'Family Camp 6',
      })
    })

    it('attaches each candidate’s verdict and occupants', async () => {
      fetchSessionAttributionConflicts.mockResolvedValue(DEMOTING_EVIDENCE)
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.items[0]?.candidates[0]?.verdict).toBeDefined()
      })
      const row = result.current.items[0]
      expect(row?.candidates.find((c) => c.sessionCmId === 940000010)?.verdict).toBe('conflict')
      expect(row?.candidates.find((c) => c.sessionCmId === 940000010)?.occupants).toEqual([
        {
          kind: 'placement',
          label: 'The Garcia Family',
          leafName: 'Ridge I',
          containerName: '',
        },
      ])
      expect(row?.candidates.find((c) => c.sessionCmId === 940000012)?.verdict).toBe('free')
    })

    it('marks NO best guess when every candidate conflicts, and demotes nothing', async () => {
      fetchSessionAttributionConflicts.mockResolvedValue({
        year: 2026,
        rows: [
          {
            issue_id: 'q1',
            candidates: [
              { session_cm_id: 940000010, verdict: 'conflict', occupants: [] },
              { session_cm_id: 940000012, verdict: 'conflict', occupants: [] },
            ],
            conflict_in_every_candidate: true,
            // The rule leaves the stored pick alone in this case — it demotes
            // nothing — so the two suggestions AGREE and no banner is due.
            timestamp_suggested_session_cm_id: 940000010,
            conflict_aware_suggested_session_cm_id: 940000010,
            demotion_applied: false,
          },
        ],
      })
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.items[0]?.conflictInEveryCandidate).toBe(true)
      })
      const row = result.current.items[0]
      expect(row?.candidates.every((c) => !c.isSuggested)).toBe(true)
      expect(row?.demotion).toBeUndefined()
    })

    it('keeps the timestamp best guess when the evidence fetch fails — degrades, never blocks', async () => {
      // The whole point of not gating `isLoading`/`error` on this query: the
      // queue still tells staff which cabins are waiting.
      fetchSessionAttributionConflicts.mockRejectedValue(new Error('boom'))
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.data).toBeDefined()
      })
      expect(result.current.error).toBeNull()
      const row = result.current.items[0]
      expect(row?.candidates.find((c) => c.sessionCmId === 940000010)?.isSuggested).toBe(true)
      expect(row?.candidates[0]?.verdict).toBeUndefined()
      expect(row?.conflictInEveryCandidate).toBeUndefined()
    })
  })

  /**
   * THE EVIDENCE IS FETCHED WHERE IT IS DRAWN, AND NOWHERE ELSE.
   *
   * This hook is mounted on the weekend board by `CabinWeekendEntry`, which
   * renders a COUNT and no verdict, and by `CabinWeekendModal`, which is
   * mounted whether or not it is open. The evidence query is deliberately
   * `staleTime: 0` / `refetchOnWindowFocus: true`, so leaving it on for those
   * two would re-pay `build_conflicts` — a read per candidate WEEKEND, on top
   * of the four year-scoped ones — on every board load and every alt-tab back,
   * for a value nothing on the board reads.
   */
  describe('the occupancy evidence is opt-out', () => {
    it('never fetches the evidence for a caller that draws no verdict', async () => {
      const { result } = renderHook(() => useSessionAttributionQueue({ evidence: false }), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.data).toBeDefined()
      })
      // The queue itself still loads — the chip's count depends on it.
      expect(listAmbiguousSessionIssues).toHaveBeenCalledWith(2026)
      expect(fetchSessionAttributionConflicts).not.toHaveBeenCalled()
      expect(result.current.items[0]?.candidates[0]?.verdict).toBeUndefined()
    })

    it('fetches it by default — the admin queue tab draws every verdict', async () => {
      const { result } = renderHook(() => useSessionAttributionQueue(), {
        wrapper: wrapper(YEAR_CONTEXT),
      })
      await waitFor(() => {
        expect(result.current.data).toBeDefined()
      })
      await waitFor(() => {
        expect(fetchSessionAttributionConflicts).toHaveBeenCalled()
      })
    })
  })
})
