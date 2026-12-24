// Capture proof for family `state` (07b, commit A): camper and session list empty and failed states.
import { screen } from '@testing-library/react'
import { EMPTY_JOURNEY_COUNTS } from '../../utils/journeyCountLabel'
import { beforeEach, describe, it, vi } from 'vitest'

import AllCampersView from '../../components/AllCampersView'
import CamperDetail from '../../components/CamperDetail'
import CampersView from '../../components/CampersView'
import SessionList from '../../components/SessionList'
import { Route, Routes } from 'react-router'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

const pbState = vi.hoisted(() => ({
  sessions: 'never',
  enrollError: null as Error | null,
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
        if (pbState.sessions === 'error') return Promise.reject(new Error('Boom'))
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
    isLoading: false,
    error: pbState.enrollError,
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

beforeEach(() => {
  pbState.sessions = 'never'
  pbState.enrollError = null
})

describe('state capture: list lines and panels', () => {
  it('SessionList failed', async () => {
    pbState.sessions = 'error'
    renderCapture(<SessionList />)
    const el = await screen.findByText(
      'Failed to load sessions. Please try again.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'session-list-failed', normalisedOuterHtml(el.parentElement as Element))
  })
  it('SessionList empty', async () => {
    pbState.sessions = 'empty'
    renderCapture(<SessionList />)
    const el = await screen.findByText('No sessions found', undefined, CAPTURE_WAIT)
    expectFixture('state', 'session-list-empty', normalisedOuterHtml(el.parentElement as Element))
  })
  it('AllCampersView empty', async () => {
    pbState.sessions = 'empty'
    renderCapture(<AllCampersView />)
    const el = await screen.findByText('No campers found', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'all-campers-view-empty',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('CampersView empty', async () => {
    renderCapture(
      <CampersView sessionId="s1" session={undefined as never} campers={[]} bunks={[]} />
    )
    const el = await screen.findByText('No campers found', undefined, CAPTURE_WAIT)
    expectFixture('state', 'campers-view-empty', normalisedOuterHtml(el.parentElement as Element))
  })
  it('CamperDetail failed', async () => {
    pbState.enrollError = new Error('Boom')
    renderCapture(
      <Routes>
        <Route path="/camper/:camperId" element={<CamperDetail />} />
      </Routes>,
      { route: '/camper/1000002' }
    )
    const el = await screen.findByText('Error loading person details', undefined, CAPTURE_WAIT)
    expectFixture('state', 'camper-detail-failed', normalisedOuterHtml(el.parentElement as Element))
  })
  it('CamperDetail unable to load', async () => {
    renderCapture(
      <Routes>
        <Route path="/camper/:camperId" element={<CamperDetail />} />
      </Routes>,
      { route: '/camper/abc' }
    )
    const el = await screen.findByText('Unable to load camper details', undefined, CAPTURE_WAIT)
    expectFixture('state', 'camper-detail-unable', normalisedOuterHtml(el.parentElement as Element))
  })
})
