// Commit A for plan 06 (toolbars): the forest search bands of CampersView and AllCampersView with a typed
// term (so the clear button shows), pinned on the unmigrated code. Mocks follow chrome.campers-band.capture.test.tsx.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { createWrapper } from '../../test/testUtils'
import type { Camper } from '../../types/app-types'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'
import { CAPTURE_WAIT } from './wait'

const SESSION = {
  id: 'pb-main',
  cm_id: 1000001,
  name: 'Session 2',
  session_type: 'main',
  start_date: '2025-06-01',
  end_date: '2025-06-14',
  year: 2025,
  created: '',
  updated: '',
}

const CAMPERS: Camper[] = [
  {
    id: '1:1000001',
    name: 'Emma Johnson',
    first_name: 'Emma',
    last_name: 'Johnson',
    age: 12,
    grade: 6,
    gender: 'F',
    person_cm_id: 1,
    session_cm_id: 1000001,
    created: '',
    updated: '',
  },
]

// The session filter's lineage (hooks/useSessionFilter.ts) is not what is under test here.
vi.mock('../../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve([SESSION]) }) },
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

const { default: AllCampersView } = await import('../../components/AllCampersView')
const { default: CampersView } = await import('../../components/CampersView')

function typeAndPin(name: string): void {
  const input = screen.getByPlaceholderText('Search campers...')
  fireEvent.change(input, { target: { value: 'Emma' } })
  expectFixture(
    'toolbar',
    name,
    outer(need(input.closest('[class~="bg-gradient-to-r"]'), 'hero band'))
  )
}

describe('plan 06 capture: campers hero toolbars', () => {
  it('campers-hero', () => {
    render(<CampersView sessionId="pb-main" campers={CAMPERS} bunks={[]} />, {
      wrapper: createWrapper(),
    })
    typeAndPin('campers-hero')
  })

  it('all-campers-hero', async () => {
    render(<AllCampersView />, { wrapper: createWrapper() })
    await waitFor(
      () => expect(screen.queryByText('Loading campers...')).not.toBeInTheDocument(),
      CAPTURE_WAIT
    )
    typeAndPin('all-campers-hero')
  })
})
