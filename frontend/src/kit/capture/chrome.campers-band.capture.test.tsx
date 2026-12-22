// Commit A for plan 10 (page chrome): the forest search bands of AllCampersView and CampersView,
// pinned on the unmigrated components. Mocks follow components/AllCampersView.test.tsx.
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { createWrapper } from '../../test/testUtils'
import type { Camper } from '../../types/app-types'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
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

function bandOf(container: HTMLElement): string {
  const el = container.querySelector('input')?.closest('.rounded-xl.bg-gradient-to-r')
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

describe('plan 10 capture: campers search bands', () => {
  it('all-campers-band', async () => {
    const view = render(<AllCampersView />, { wrapper: createWrapper() })
    await waitFor(
      () => expect(screen.queryByText('Loading campers...')).not.toBeInTheDocument(),
      CAPTURE_WAIT
    )
    expectFixture('page-head', 'all-campers-band', bandOf(view.container))
  })

  it('campers-view-band', () => {
    const view = render(<CampersView sessionId="pb-main" campers={CAMPERS} bunks={[]} />, {
      wrapper: createWrapper(),
    })
    expectFixture('page-head', 'campers-view-band', bandOf(view.container))
  })
})
