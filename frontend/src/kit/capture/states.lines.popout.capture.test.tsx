// Capture proof for family `state` (07b, commit A): the two popout pages' states.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { stubWindowReportError } from '../../test/test-helpers'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const { mockGetFullList, results } = vi.hoisted(() => ({
  mockGetFullList: vi.fn(),
  results: { mode: 'never' },
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: vi.fn(() => ({ getFullList: mockGetFullList })) },
}))
// A loaded index in which no season used the address.
vi.mock('../../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({
    index: {
      lineages: { byRef: new Map(), byKey: new Map(), yearsByCmId: new Map() },
      sessions: [],
    },
    error: null,
    retry: vi.fn(),
  }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, hasAnyPermission: () => true }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test User' } }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2025,
  useCurrentYear: () => ({
    currentYear: 2025,
    setCurrentYear: vi.fn(),
    availableYears: [2025],
    isTransitioning: false,
    isYearReady: true,
  }),
}))
vi.mock('../../services/solver', () => ({
  solverService: {
    validateBunking: vi.fn(() =>
      results.mode === 'never' ? new Promise(() => {}) : Promise.reject(new Error('Boom'))
    ),
    preValidateRequests: vi.fn(() => new Promise(() => {})),
  },
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('../../components/CamperDetailsPanel', () => ({
  default: () => {
    throw new Error('Panel exploded')
  },
}))

import CamperPopout from '../../pages/CamperPopout'
import PostCheckPopout from '../../pages/PostCheckPopout'
import { CAPTURE_WAIT } from './wait'

const SESSIONS = [
  {
    id: 'sess-pb-1',
    cm_id: 1000001,
    name: 'Session 2',
    session_type: 'main',
    start_date: '2025-07-01',
    end_date: '2025-07-15',
    year: 2025,
    parent_id: '',
  },
]

beforeEach(() => {
  vi.clearAllMocks()
  results.mode = 'never'
  mockGetFullList.mockResolvedValue(SESSIONS)
})

function postCheck(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/session/:sessionId/post-check" element={<PostCheckPopout />} />
          <Route path="/post-check" element={<PostCheckPopout />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function camper(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/camper/:camperId" element={<CamperPopout />} />
        <Route path="/camper" element={<CamperPopout />} />
      </Routes>
    </MemoryRouter>
  )
}

let reportError: ReturnType<typeof stubWindowReportError>
beforeEach(() => {
  reportError = stubWindowReportError()
})
afterEach(() => {
  reportError.restore()
})

describe('state capture: popout pages', () => {
  it('PostCheckPopout session required', () => {
    postCheck('/post-check')
    expectFixture(
      'state',
      'post-check-popout-session-required',
      normalisedOuterHtml(screen.getByText('Session required').parentElement as Element)
    )
  })
  it('PostCheckPopout sessions loading', () => {
    mockGetFullList.mockReturnValue(new Promise(() => {}))
    postCheck('/session/2/post-check')
    expectFixture(
      'state',
      'post-check-popout-sessions-loading',
      normalisedOuterHtml(screen.getByText('Loading session…'))
    )
  })
  it('PostCheckPopout sessions failed', async () => {
    mockGetFullList.mockRejectedValue(new Error('Boom'))
    postCheck('/session/2/post-check')
    const el = await screen.findByText('Failed to load sessions', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'post-check-popout-sessions-failed',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('PostCheckPopout session not found', async () => {
    mockGetFullList.mockResolvedValue([])
    postCheck('/session/2/post-check')
    const el = await screen.findByText('Session not found', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'post-check-popout-not-found',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('PostCheckPopout results loading', async () => {
    postCheck('/session/2/post-check')
    const el = await screen.findByText('Loading post-check results…', undefined, CAPTURE_WAIT)
    expectFixture('state', 'post-check-popout-results-loading', normalisedOuterHtml(el))
  })
  it('PostCheckPopout results failed', async () => {
    results.mode = 'error'
    postCheck('/session/2/post-check')
    const el = await screen.findByText('Failed to load results', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'post-check-popout-results-failed',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('CamperPopout camper id required', () => {
    camper('/camper')
    expectFixture(
      'state',
      'camper-popout-id-required',
      normalisedOuterHtml(screen.getByText('Camper id required').parentElement as Element)
    )
  })
  it('CamperPopout session required', () => {
    camper('/camper/1000002')
    expectFixture(
      'state',
      'camper-popout-session-required',
      normalisedOuterHtml(screen.getByText('Session required').parentElement as Element)
    )
  })
  it('CamperPopout invalid session', () => {
    camper('/camper/1000002?session=abc')
    expectFixture(
      'state',
      'camper-popout-invalid-session',
      normalisedOuterHtml(screen.getByText('Invalid session id').parentElement as Element)
    )
  })
  it('CamperPopout fallback', async () => {
    camper('/camper/1000002?session=1000001')
    const el = await screen.findByText(/Couldn.t load camper details/, undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'camper-popout-fallback',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
})
