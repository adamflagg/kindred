// Capture proof for family `state` (07a, commit A): camper and session list loading states.
import { screen, waitFor } from '@testing-library/react'
import { EMPTY_JOURNEY_COUNTS } from '../../utils/journeyCountLabel'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import AllCampersView from '../../components/AllCampersView'
import CamperDetail from '../../components/CamperDetail'
import CampersView from '../../components/CampersView'
import SessionList from '../../components/SessionList'
import { Route, Routes } from 'react-router'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

const pbState = vi.hoisted(() => ({
  sessions: 'never',
}))
const SESSION = {
  id: 's2',
  cm_id: 1000002,
  name: 'Session 2',
  session_type: 'main',
  year: 2026,
  start_date: '2026-06-20 00:00:00.000Z',
  end_date: '2026-07-10 00:00:00.000Z',
  retired_at: '',
}
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () => {
        if (pbState.sessions === 'never') return new Promise(() => {})
        if (pbState.sessions === 'one' && name === 'camp_sessions')
          return Promise.resolve([SESSION])
        if (pbState.sessions === 'one') return new Promise(() => {})
        return Promise.resolve([])
      },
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
vi.mock('../../hooks/camper', () => ({
  useCamperEnrollment: () => ({
    enrolledCampers: [],
    allAttendees: [],
    isLoading: true,
    error: null,
  }),
  useTypedCongregation: () => null,
  useCamperHistory: () => ({
    camperHistory: [],
    counts: EMPTY_JOURNEY_COUNTS,
    isLoading: false,
    error: null,
  }),
  useSiblings: () => ({ siblings: [], isLoading: false, error: null }),
  useOriginalBunkData: () => ({ originalBunkData: null, isLoading: false, error: null }),
  useAllBunkRequests: () => ({ allBunkRequests: [], isLoading: false, error: null }),
}))
vi.mock('../../hooks/useCamperCohorts', () => ({
  useCamperCohorts: () => ({ cohorts: null, isLoading: false }),
}))
vi.mock('../../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map() }),
}))
vi.mock('../../hooks/useCohortBunkAssignments', () => ({
  useCohortBunkAssignments: () => ({ bunkByPerson: new Map() }),
}))
vi.mock('../../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))

const realSetTimeout = globalThis.setTimeout
beforeEach(() => {
  pbState.sessions = 'never'
})
afterEach(() => {
  vi.restoreAllMocks()
})

/** Holds the table-visibility delay (100 ms) open so the interim spinner can be read. */
function holdTableDelay() {
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    fn: () => void,
    ms?: number,
    ...a: unknown[]
  ) => (ms === 100 ? 0 : realSetTimeout(fn, ms, ...a))) as typeof setTimeout)
}

describe('state capture: lists', () => {
  it('SessionList sessions loading', () => {
    const { container } = renderCapture(<SessionList />)
    expectFixture('state', 'session-list-loading', normalisedHtml(container))
  })
  it('SessionList row stats loading', async () => {
    pbState.sessions = 'one'
    const { container } = renderCapture(<SessionList />)
    await waitFor(() => {
      if (!container.querySelector('.spinner-lodge.h-4')) throw new Error('stats not loading yet')
    }, CAPTURE_WAIT)
    const ring = container.querySelector('.spinner-lodge.h-4') as Element
    expectFixture(
      'state',
      'session-list-row-stats-loading',
      normalisedOuterHtml(ring.parentElement as Element)
    )
  })
  it('AllCampersView campers loading', () => {
    const { container } = renderCapture(<AllCampersView />)
    const el = screen.getByText('Loading campers...')
    expectFixture(
      'state',
      'all-campers-view-loading',
      normalisedOuterHtml((el.parentElement as Element).parentElement as Element)
    )
    void container
  })
  it('AllCampersView table not yet visible', async () => {
    pbState.sessions = 'empty'
    holdTableDelay()
    const { container } = renderCapture(<AllCampersView />)
    await waitFor(() => {
      if (!container.querySelector('.border-3')) throw new Error('table not pending yet')
    }, CAPTURE_WAIT)
    const ring = container.querySelector('.border-3') as Element
    expectFixture(
      'state',
      'all-campers-view-table-pending',
      normalisedOuterHtml(ring.parentElement as Element)
    )
  })
  it('CampersView table not yet visible', () => {
    const { container } = renderCapture(
      <CampersView sessionId="s1" session={undefined as never} campers={[]} bunks={[]} />
    )
    const el = screen.getByText('Loading campers...')
    expectFixture(
      'state',
      'campers-view-table-pending',
      normalisedOuterHtml((el.parentElement as Element).parentElement as Element)
    )
    void container
  })
  it('CamperDetail loading', () => {
    const { container } = renderCapture(
      <Routes>
        <Route path="/camper/:camperId" element={<CamperDetail />} />
      </Routes>,
      { route: '/camper/1000002' }
    )
    expectFixture('state', 'camper-detail-loading', normalisedHtml(container))
  })
})
