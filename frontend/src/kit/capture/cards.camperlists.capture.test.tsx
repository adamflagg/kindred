// Kit capture 02b (cards): the camper pages' card surfaces: CamperDetail's no-enrollment head and
// notice, and the results boxes of CampersView and AllCampersView. Mocks follow
// components/CamperDetail.retired.test.tsx and states.lists.capture.test.tsx; data is fictional.
import { screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import AllCampersView from '../../components/AllCampersView'
import CamperDetail from '../../components/CamperDetail'
import CampersView from '../../components/CampersView'
import { renderCapture } from '../../test/captureStateHarness'
import { EMPTY_JOURNEY_COUNTS } from '../../utils/journeyCountLabel'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getList: () =>
        Promise.resolve({
          items: [{ cm_id: 1000002, first_name: 'Olivia', last_name: 'Chen', year: 2026 }],
        }),
      getFullList: () => Promise.resolve([]),
    }),
    authStore: { isValid: true, model: { id: 'u1' }, onChange: vi.fn() },
  },
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ campers: {}, session_cm_id: 0, year: 2026, scenario_id: null })
        )
      ),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/camper', () => ({
  useCamperEnrollment: () => ({
    enrolledCampers: [],
    allAttendees: [],
    isLoading: false,
    error: null,
  }),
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
vi.mock('../../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))

describe('card surfaces: camper pages', () => {
  it('card-camper-detail-no-enrollment', async () => {
    const { container } = renderCapture(
      <Routes>
        <Route path="/camper/:camperId" element={<CamperDetail />} />
      </Routes>,
      { route: '/camper/1000002' }
    )
    await screen.findByText(/no active enrollments/, undefined, CAPTURE_WAIT)
    const head = container.querySelector('div.rounded-2xl.border.bg-white')
    const notice = Array.from(container.querySelectorAll('div.rounded-2xl.border')).find((el) =>
      el.textContent.includes('no active enrollments')
    )
    if (!head || !notice) throw new Error('camper detail cards not found')
    expectFixture('card', 'camper-detail-413', normalisedOuterHtml(head))
    expectFixture('card', 'camper-detail-438', normalisedOuterHtml(notice))
  })

  it('card-campers-view-results', async () => {
    const { container } = renderCapture(
      <CampersView sessionId="s1" session={undefined as never} campers={[]} bunks={[]} />
    )
    await waitFor(() => {
      if (container.querySelector('[data-kit-state="loading"]'))
        throw new Error('table still pending')
    }, CAPTURE_WAIT)
    const card = container.querySelector('div.overflow-hidden.rounded-2xl.border-stone-200')
    if (!card) throw new Error('results card not found')
    expectFixture('card', 'campers-view-287', normalisedOuterHtml(card))
  })

  it('card-all-campers-view-results', async () => {
    const { container } = renderCapture(<AllCampersView />)
    await waitFor(() => {
      if (screen.queryByText('Loading campers...')) throw new Error('still loading')
      if (container.querySelector('[data-kit-state="loading"]'))
        throw new Error('table still pending')
    }, CAPTURE_WAIT)
    const card = container.querySelector('div.overflow-hidden.rounded-2xl.border-stone-200')
    if (!card) throw new Error('results card not found')
    expectFixture('card', 'all-campers-view-606', normalisedOuterHtml(card))
  })
})
