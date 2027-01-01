/** "Requested to bunk with Teddy": the camper page and the board's panel name the camper as every other list does. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, it, vi } from 'vitest'

import CamperDetail from './CamperDetail'
import CamperDetailsPanel from './CamperDetailsPanel'

vi.mock('../hooks/useCamperCohorts', () => {
  const pilar = {
    attendeeId: 'a2',
    personCmId: 1000002,
    firstName: 'Pilar',
    lastName: 'Birdsong',
    preferredName: null,
    gender: 'F',
    grade: 5,
  }
  const school = { label: 'Ambergrove Elementary', count: 1, attendees: [pilar] }
  const cohorts = { school, congregation: null, city: null, sessionType: 'main', allGenders: false }
  return { useCamperCohorts: () => ({ cohorts, isLoading: false }) }
})
vi.mock('../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map([[1000002, { type: 'bunk_with' }]]) }),
}))
vi.mock('../hooks/useCohortBunkAssignments', () => ({
  useCohortBunkAssignments: () => ({ bunkByPerson: new Map() }),
}))
vi.mock('../lib/pocketbase', () => {
  const person = {
    id: 'p1',
    cm_id: 1000001,
    first_name: 'Theodore',
    preferred_name: 'Teddy Winterbourne',
    last_name: 'Winterbourne',
    school: 'Ambergrove Elementary',
    household_id: 5,
    year: 2026,
  }
  const session = { id: 's1', cm_id: 1001, name: 'Session 2', session_type: 'main', year: 2026 }
  const rows: Record<string, unknown[]> = {
    persons: [person],
    attendees: [
      {
        id: 'a1',
        person_id: 1000001,
        status: 'enrolled',
        status_id: 2,
        year: 2026,
        expand: { person, session },
      },
    ],
  }
  return {
    pb: {
      collection: (name: string) => ({
        getFullList: () => Promise.resolve(rows[name] ?? []),
        getList: () => Promise.resolve({ items: rows[name] ?? [], totalItems: 1 }),
      }),
    },
  }
})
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
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: () => Promise.resolve(new Response('{"campers":{}}')) }),
}))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('../hooks', async (original) => ({
  ...(await original<object>()),
  useBunkRequestContext: () => ({
    getSatisfiedRequestInfo: () => ({ per_request: [], flags: {} }),
  }),
}))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    isActionBarVisible: false,
    getCamperLockState: () => 'none',
    getCamperLockGroup: () => null,
  }),
}))

it.each([
  ['the camper page', 'cohort-badge-school', <CamperDetail key="page" />],
  [
    'the panel',
    'cohort-row',
    <CamperDetailsPanel key="panel" camperId="1000001" onClose={() => {}} />,
  ],
])('%s leaves out the last name typed into the nickname', async (_where, opener, page) => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={['/camper/1000001']}>
        <Routes>
          <Route path="/camper/:camperId" element={page} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  fireEvent.click(await screen.findByTestId(opener))
  expect(await screen.findByText(/^Requested to bunk with/)).toHaveTextContent(
    /^Requested to bunk with Teddy$/
  )
})
