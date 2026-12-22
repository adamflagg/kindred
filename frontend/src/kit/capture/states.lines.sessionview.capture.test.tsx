// Capture proof for family `state` (07b, commit A): SessionView's bare state divs.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'

interface Hierarchy {
  session: unknown
  allSessionsForLookup: unknown[]
  subSessions: unknown[]
  agSessions: unknown[]
  showAgArea: boolean
  selectedSession: string | null
  missing?: { status: string } | null
}
const hier = vi.hoisted((): { value: Hierarchy } => ({
  value: {
    session: undefined,
    allSessionsForLookup: [],
    subSessions: [],
    agSessions: [],
    showAgArea: false,
    selectedSession: null,
  },
}))
vi.mock('../../hooks/session', async (orig) => ({
  ...(await orig<typeof import('../../hooks/session')>()),
  useSessionHierarchy: () => hier.value,
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: () => new Promise(() => {}),
      getList: () => new Promise(() => {}),
    }),
    authStore: { isValid: true, model: { id: 'u1' }, onChange: vi.fn() },
  },
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => new Promise(() => {}),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

vi.mock('../../hooks/useScenario', () => ({
  useScenario: () => ({
    currentScenario: null,
    isProductionMode: true,
    scenarios: [],
    isLoading: false,
    isMutating: false,
    loadScenarios: () => Promise.resolve(),
    selectScenario: () => {},
  }),
  ScenarioContext: { Provider: ({ children }: { children: unknown }) => children },
}))
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({ setSessionPbId: vi.fn(), setScenarioId: vi.fn() }),
}))

import SessionView from '../../components/SessionView'

beforeEach(() => {
  hier.value = {
    session: undefined,
    allSessionsForLookup: [],
    subSessions: [],
    agSessions: [],
    showAgArea: false,
    selectedSession: null,
  }
})

function view(route: string) {
  return renderCapture(
    <Routes>
      <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
      <Route path="/bare" element={<SessionView />} />
    </Routes>,
    { route }
  )
}

describe('state capture: session view lines', () => {
  it('SessionView invalid url', () => {
    view('/bare')
    expectFixture(
      'state',
      'session-view-invalid-url',
      normalisedOuterHtml(screen.getByText('Invalid session URL'))
    )
  })
  it('SessionView loading sessions', () => {
    view('/summer/session/2/bunks')
    expectFixture(
      'state',
      'session-view-loading-sessions',
      normalisedOuterHtml(screen.getByText('Loading sessions...'))
    )
  })
  it('SessionView session not found', () => {
    hier.value = {
      ...hier.value,
      allSessionsForLookup: [{ cm_id: 1 }],
      missing: { status: 'unknown' },
    }
    view('/summer/session/2/bunks')
    expectFixture(
      'state',
      'session-view-not-found',
      normalisedOuterHtml(screen.getByText('Session not found'))
    )
  })
  it('SessionView session data loading', () => {
    hier.value = {
      ...hier.value,
      allSessionsForLookup: [{ cm_id: 2, name: 'Session 2' }],
      session: { cm_id: 2, name: 'Session 2' },
    }
    view('/summer/session/2/requests')
    const lines = screen.getAllByText('Loading session data...')
    expectFixture(
      'state',
      'session-view-session-data-loading',
      lines.map((l) => normalisedOuterHtml(l)).join('\n')
    )
  })
})
