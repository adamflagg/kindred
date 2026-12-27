import { describe, it, expect, expectTypeOf, vi, beforeEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BunkRequestProvider } from './BunkRequestProvider'
import { useBunkRequestContext } from '../hooks/useBunkRequests'
import type { BoardBunkRequest, BunkRequestContextValue } from '../contexts/BunkRequestContext'

// --- hoisted mutable state ---
const mockAuth = vi.hoisted(() => ({
  user: null as { id: string } | null,
  isLoading: true,
}))

// --- module mocks ---
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mockAuth }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))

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
