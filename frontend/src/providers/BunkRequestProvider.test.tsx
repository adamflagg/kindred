import { describe, it, expect, expectTypeOf, vi, beforeEach } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BunkRequestProvider } from './BunkRequestProvider'
import { useBunkRequestContext } from '../hooks/useBunkRequests'
import { queryKeys } from '../utils/queryKeys'
import type { BoardBunkRequest, BunkRequestContextValue } from '../contexts/BunkRequestContext'

// --- hoisted mutable state ---
const mockAuth = vi.hoisted(() => ({
  user: null as { id: string } | null,
  isLoading: true,
}))

// --- module mocks ---
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mockAuth }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
let mockScenario: { id: string; session_cm_id: number } | null = null
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({ currentScenario: mockScenario }),
}))

const fetchSpy = vi.fn().mockResolvedValue(new Response('{}'))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: fetchSpy }) }))

const getFullListSpy = vi.fn().mockResolvedValue([])
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ getFullList: getFullListSpy }),
  },
}))

// --- helpers ---
function renderProvider(sessionCmId: number) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <BunkRequestProvider sessionCmId={sessionCmId}>
        <div data-testid="child" />
      </BunkRequestProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  fetchSpy.mockClear()
  getFullListSpy.mockClear()
  // Scan-it round 3 #12: mockAuth is mutated in-place by each test; without
  // a reset, ordering becomes load-bearing and `--shuffle` would break tests.
  mockAuth.user = null
  mockAuth.isLoading = true
  mockScenario = null
})

describe('BunkRequestProvider query gating', () => {
  it('does not fire either query while auth is loading', async () => {
    mockAuth.user = null
    mockAuth.isLoading = true

    renderProvider(5)

    // Allow any queued microtasks to flush
    await new Promise((r) => setTimeout(r, 0))

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getFullListSpy).not.toHaveBeenCalled()
  })

  it('does not fire either query when sessionCmId === 0', async () => {
    mockAuth.user = { id: '1' }
    mockAuth.isLoading = false

    renderProvider(0)

    await new Promise((r) => setTimeout(r, 0))

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getFullListSpy).not.toHaveBeenCalled()
  })

  it('fires both queries when auth is resolved and sessionCmId > 0', async () => {
    mockAuth.user = { id: '1' }
    mockAuth.isLoading = false

    renderProvider(5)

    // Wait deterministically for queries to fire (they're async). Replaces a
    // brittle 50ms setTimeout that could flake on a loaded CI runner.
    await waitFor(() => {
      const satisfactionCalled = fetchSpy.mock.calls.some((args) =>
        String(args[0]).includes('/api/satisfaction')
      )
      expect(satisfactionCalled).toBe(true)
      expect(getFullListSpy).toHaveBeenCalled()
    })
  })
})

describe('BunkRequestProvider read shape', () => {
  it('asks PocketBase only for the columns its readers use', async () => {
    mockAuth.user = { id: '1' }
    mockAuth.isLoading = false

    renderProvider(5)

    await waitFor(() => expect(getFullListSpy).toHaveBeenCalled())
    const opts = getFullListSpy.mock.calls[0]?.[0] as { fields?: string }
    // hasRequests (BunkCard, FloatingUnassignedBadge) keys on
    // requester_id; nothing on the board reads any other request column.
    expect(opts.fields?.split(',').sort()).toEqual(['requester_id'])
  })

  it('answers hasRequests from the fielded rows', async () => {
    mockAuth.user = { id: '1' }
    mockAuth.isLoading = false
    getFullListSpy.mockResolvedValueOnce([{ requester_id: 1000001 }])

    let hasRequests: ((id: number) => boolean) | undefined
    function Probe() {
      hasRequests = useBunkRequestContext().hasRequests
      return null
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <BunkRequestProvider sessionCmId={5}>
          <Probe />
        </BunkRequestProvider>
      </QueryClientProvider>
    )

    await waitFor(() => expect(hasRequests?.(1000001)).toBe(true))
    expect(hasRequests?.(1000002)).toBe(false)
  })

  it('reports a failed read, instead of "nobody has requests"', async () => {
    mockAuth.user = { id: '1' }
    mockAuth.isLoading = false
    fetchSpy.mockResolvedValueOnce(new Response('{"campers":{}}'))
    getFullListSpy.mockRejectedValueOnce(new Error('read timed out'))

    let context: BunkRequestContextValue | undefined
    function Probe() {
      context = useBunkRequestContext()
      return null
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <BunkRequestProvider sessionCmId={5}>
          <Probe />
        </BunkRequestProvider>
      </QueryClientProvider>
    )

    await waitFor(() => expect(context?.isLoading).toBe(false))
    expect(context?.error?.message).toBe('read timed out')
  })

  it('types its rows as the fielded shape, so tsc rejects a reader of a dropped column', () => {
    expectTypeOf<BunkRequestContextValue['allRequests']>().toEqualTypeOf<BoardBunkRequest[]>()
    expectTypeOf<ReturnType<BunkRequestContextValue['getRequestsForCamper']>>().toEqualTypeOf<
      BoardBunkRequest[]
    >()
    expectTypeOf<keyof BoardBunkRequest>().toEqualTypeOf<'requester_id'>()
  })
})

describe('BunkRequestProvider after a change on the board', () => {
  it("says the server's answers are behind while they are read again, and when that read fails", async () => {
    mockAuth.user = { id: '1' }
    mockAuth.isLoading = false
    const answers = () => new Response('{"campers":{}}')
    fetchSpy.mockResolvedValueOnce(answers())

    let context: BunkRequestContextValue | undefined
    function Probe() {
      context = useBunkRequestContext()
      return null
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <BunkRequestProvider sessionCmId={5}>
          <Probe />
        </BunkRequestProvider>
      </QueryClientProvider>
    )
    await waitFor(() => expect(context?.satisfactionBehind).toBe(false))

    const readAgain = async (finish: (settle: PromiseWithResolvers<Response>) => void) => {
      const next = Promise.withResolvers<Response>()
      fetchSpy.mockReturnValueOnce(next.promise)
      act(() => void qc.invalidateQueries({ queryKey: queryKeys.satisfactionPrefix() }))
      await waitFor(() => expect(context?.satisfactionBehind).toBe(true))
      await act(async () => finish(next))
    }

    await readAgain((next) => next.resolve(answers()))
    await waitFor(() => expect(context?.satisfactionBehind).toBe(false))

    await readAgain((next) => next.reject(new Error('server away')))
    await waitFor(() => expect(context?.error?.message).toBe('server away'))
    expect(context?.satisfactionBehind).toBe(true)
  })
})

describe('BunkRequestProvider and the scenario its marks are judged on', () => {
  it.each([
    ["the open scenario, when it is this session's", { session_cm_id: 5 }, undefined, 'open1'],
    ["CampMinder, when it is another session's", { session_cm_id: 6 }, undefined, null],
    ['the one its caller names, whatever is open', { session_cm_id: 5 }, 'named1', 'named1'],
    ['CampMinder, when its caller says so', { session_cm_id: 5 }, null, null],
  ])('asks by %s, and says which', async (_what, open, named, want) => {
    mockAuth.user = { id: '1' }
    mockAuth.isLoading = false
    mockScenario = { id: 'open1', ...open }
    let context: BunkRequestContextValue | undefined
    function Probe() {
      context = useBunkRequestContext()
      return null
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BunkRequestProvider sessionCmId={5} {...(named !== undefined && { scenarioId: named })}>
          <Probe />
        </BunkRequestProvider>
      </QueryClientProvider>
    )
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const params = new URLSearchParams(String(fetchSpy.mock.calls[0]?.[0]).split('?')[1])
    expect(params.get('scenario')).toBe(want)
    expect(context).toMatchObject({ sessionCmId: 5, scenarioId: want })
  })
})
