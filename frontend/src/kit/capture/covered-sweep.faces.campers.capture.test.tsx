// Capture proof for family `button` (12b, commit A): the clear-filters icon button of the two camper
// lists (redIcon), drawn from the UNMIGRATED code.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import AllCampersView from '../../components/AllCampersView'
import CampersView from '../../components/CampersView'
import { createWrapper } from '../../test/testUtils'
import type { Bunk, Camper } from '../../types/app-types'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const SESSIONS = [
  {
    id: 'pb-s1',
    cm_id: 1000001,
    name: 'Session 1',
    session_type: 'main',
    start_date: '2026-06-01',
    end_date: '2026-06-14',
    year: 2026,
    created: '',
    updated: '',
  },
]
const CAMPERS = [
  {
    id: '100:1000001',
    name: 'Emma Johnson',
    first_name: 'Emma',
    last_name: 'Johnson',
    age: 12,
    grade: 6,
    gender: 'F',
    person_cm_id: 100,
    session_cm_id: 1000001,
    gender_identity_name: 'Girl/Woman',
    created: '',
    updated: '',
  },
] as unknown as Camper[]

// The session filter's lineage (hooks/useSessionFilter.ts) is not what is under test here.
vi.mock('../../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve(SESSIONS) }) },
}))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../../utils/transforms', () => ({
  buildCampersFromData: () => CAMPERS,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))

describe('button capture 12b: camper lists', () => {
  it('components/CampersView.tsx:262 clear filters (redIcon)', () => {
    render(
      <CampersView
        sessionId="s1"
        session={undefined as never}
        campers={CAMPERS}
        bunks={[] as Bunk[]}
      />,
      { wrapper: createWrapper() }
    )
    fireEvent.change(screen.getByPlaceholderText('Search campers...'), {
      target: { value: 'Emma' },
    })
    expectFixture('button', 'campers-view-262', snip([screen.getByTitle('Clear filters')]))
  })

  it('components/AllCampersView.tsx:524 clear filters (redIcon)', async () => {
    render(<AllCampersView />, { wrapper: createWrapper() })
    await waitFor(
      () => expect(screen.queryByText('Loading campers...')).not.toBeInTheDocument(),
      CAPTURE_WAIT
    )
    fireEvent.click(screen.getByRole('button', { name: /All Summer/i }))
    // Takes the group away: everything is ticked at the start
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /At Camp/ }))
    expectFixture(
      'button',
      'all-campers-view-524',
      snip([await screen.findByTitle('Clear filters', undefined, CAPTURE_WAIT)])
    )
  })
})
