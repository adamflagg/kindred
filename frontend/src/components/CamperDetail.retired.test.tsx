/**
 * PERSON-RETIRE (owner ruling OD-08 = a, "the mix"; mock retire-looks, camper detail B): the camper page is where staff
 * READ, so a person CampMinder no longer returns is marked under the name, on both the enrolled page and the
 * no-enrollment card. Harness follows CamperDetail.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { EMPTY_JOURNEY_COUNTS } from '../utils/journeyCountLabel'
import { RETIRED_PILL, RETIRED_PILL_DARK } from './camperships/kit/kitStyles'
import CamperDetail from './CamperDetail'

let enrolled = true
let retiredAt = '2026-11-03 18:00:00.000Z'

const attendee = {
  id: 'att1',
  person_cm_id: 1000002,
  session_cm_id: 2,
  attendee_status: 'enrolled',
  year: 2026,
  first_name: 'Olivia',
  last_name: 'Chen',
  expand: { session: { cm_id: 2, name: 'Session 2', year: 2026, session_type: 'main' } },
}

vi.mock('../hooks/camper', () => ({
  useCamperEnrollment: () => ({
    enrolledCampers: enrolled ? [attendee] : [],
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
vi.mock('../hooks/useCamperCohorts', () => ({
  useCamperCohorts: () => ({ cohorts: null, isLoading: false }),
}))
vi.mock('../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map() }),
}))
vi.mock('../hooks/useCohortBunkAssignments', () => ({
  useCohortBunkAssignments: () => ({ bunkByPerson: new Map() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({
    currentYear: 2026,
    setCurrentYear: () => {},
    availableYears: [2026],
    isTransitioning: false,
    isYearReady: true,
  }),
  useYear: () => 2026,
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getList: () =>
        Promise.resolve({
          items: [
            {
              cm_id: 1000002,
              first_name: 'Olivia',
              last_name: 'Chen',
              year: 2026,
              retired_at: retiredAt,
            },
          ],
        }),
      getFullList: () => Promise.resolve([]),
    }),
  },
}))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ campers: {}, session_cm_id: 0, year: 2026, scenario_id: null })
        )
      ),
  }),
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isLoading: false }) }))

function renderDetail() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/camper/1000002']}>
        <Routes>
          <Route path="/camper/:camperId" element={<CamperDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  enrolled = true
  retiredAt = '2026-11-03 18:00:00.000Z'
})

describe('CamperDetail for a person CampMinder no longer returns (OD-08)', () => {
  it('marks the hero (dark) and swaps the CampMinder link for a label', async () => {
    renderDetail()
    const mark = await screen.findByTestId('retired-mark')
    expect(mark).toHaveTextContent('No longer in CampMinder since Nov 3, 2026')
    expect(mark.className).toBe(RETIRED_PILL_DARK)
    expect(screen.getByText('Not in CampMinder')).toBeInTheDocument()
  })

  it('marks the no-enrollment card (light) under the name', async () => {
    enrolled = false
    renderDetail()
    const mark = await screen.findByTestId('retired-mark')
    expect(mark).toHaveTextContent('No longer in CampMinder since Nov 3, 2026')
    expect(mark.className).toBe(RETIRED_PILL)
  })

  it('shows no mark for a live person', async () => {
    retiredAt = ''
    renderDetail()
    await screen.findByText(/Olivia/)
    expect(screen.queryByTestId('retired-mark')).toBeNull()
  })
})
