// Commit A for plan 10 (page chrome): the camper record hero and the person card head, pinned on the
// unmigrated HeroHeader and CamperDetail. Hero data is fictional; the CamperDetail harness follows
// components/CamperDetail.retired.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import type { Camper } from '../../types/app-types'
import { EMPTY_JOURNEY_COUNTS } from '../../utils/journeyCountLabel'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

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
vi.mock('../../hooks/useCamperCohorts', () => ({
  useCamperCohorts: () => ({ cohorts: null, isLoading: false }),
}))
vi.mock('../../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map() }),
}))
vi.mock('../../hooks/useCohortBunkAssignments', () => ({
  useCohortBunkAssignments: () => ({ bunkByPerson: new Map() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({
    currentYear: 2026,
    setCurrentYear: () => {},
    availableYears: [2026],
    isTransitioning: false,
    isYearReady: true,
  }),
  useYear: () => 2026,
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      // No such person: the page's bare number, which the fixture holds
      getList: () => Promise.resolve({ items: [] }),
      getFullList: () => Promise.resolve([]),
    }),
  },
}))
vi.mock('../../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ campers: {}, session_cm_id: 0, year: 2026, scenario_id: null })
        )
      ),
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isLoading: false }) }))

const { HeroHeader } = await import('../../components/camper/HeroHeader')
const { default: CamperDetail } = await import('../../components/CamperDetail')

const session = { id: 's2', cm_id: 2, name: 'Session 2', year: 2026, session_type: 'main' }
const questSession = {
  id: 'q1',
  cm_id: 3,
  name: 'Quest: Pacific Crest',
  year: 2026,
  session_type: 'quest',
}

function camper(extra: Record<string, unknown> = {}): Camper {
  return {
    id: '3000001:s2',
    name: 'Olivia Chen',
    first_name: 'Olivia',
    last_name: 'Chen',
    preferred_name: '"Liv"',
    person_cm_id: 3000001,
    gender: 'F',
    grade: 5,
    grade_name: '5th',
    age: 10.5,
    years_at_camp: 2,
    attendee_status: 'enrolled',
    expand: { session, assigned_bunk: { id: 'b1', name: 'Cabin 4' } },
    ...extra,
  } as unknown as Camper
}

function hero(ui: React.ReactElement): string {
  const view = render(<MemoryRouter>{ui}</MemoryRouter>)
  const el = view.container.firstElementChild
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

// The ages in the stored captures are those of December 2026, so today is fixed there.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('plan 10 capture: camper heads', () => {
  it('camper-hero-single', () => {
    expectFixture(
      'page-head',
      'camper-hero-single',
      hero(
        <HeroHeader
          camper={camper()}
          enrolledCampers={[camper()]}
          currentYear={2026}
          location="Springfield, CA"
          sessionShortName="S2"
          pronouns="she/her"
          journeyCounts={{ summers: 3, familyWeekends: 1, adultWeekends: 0 }}
        />
      )
    )
  })

  it('camper-hero-multi-retired', () => {
    const quest = camper({
      id: '3000001:q1',
      expand: { session: questSession, assigned_bunk: { id: 'b2', name: 'Trail Crew' } },
    })
    expectFixture(
      'page-head',
      'camper-hero-multi-retired',
      hero(
        <HeroHeader
          camper={camper()}
          enrolledCampers={[camper(), quest]}
          currentYear={2026}
          location={null}
          sessionShortName="S2"
          pronouns="she/her"
          allSessionNames={['S2', 'Quest']}
          journeyCounts={{ summers: 0, familyWeekends: 0, adultWeekends: 0 }}
          retiredAt="2026-11-03 18:00:00.000Z"
        />
      )
    )
  })

  it('person-card-head', async () => {
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/camper/1000002']}>
          <Routes>
            <Route path="/camper/:camperId" element={<CamperDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    await screen.findByRole('heading', { level: 1 }, CAPTURE_WAIT)
    const el = view.container.querySelector('h1')?.closest('.rounded-2xl')
    if (!el) throw new Error('no anchor')
    expectFixture('page-head', 'person-card-head', normalisedOuterHtml(el))
  })
})
