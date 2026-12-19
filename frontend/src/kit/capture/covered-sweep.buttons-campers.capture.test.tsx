// Kit capture 12d2, commit A (camper lists): the CampMinder link face the two camper lists draw with raw classes
// today, pinned on the UNMIGRATED code. Mocks follow covered-sweep.summer4.capture.test.tsx; fictional throughout.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import AllCampersView from '../../components/AllCampersView'
import CampersView from '../../components/CampersView'
import { createWrapper } from '../../test/testUtils'
import type { Bunk, Camper, Session } from '../../types/app-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const state = vi.hoisted(() => ({ campers: [] as unknown[], sessions: [] as unknown[] }))

// jsdom has no layout, so the real virtualiser renders no rows: draw every row instead.
vi.mock('../../hooks/useVirtualTable', () => ({
  useVirtualTable: ({ data }: { data: unknown[] }) => ({
    parentRef: { current: null },
    rowVirtualizer: {
      getTotalSize: () => data.length * 59,
      getVirtualItems: () =>
        data.map((_, index) => ({ index, key: index, size: 59, start: index * 59 })),
    },
    isPageScrolling: false,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve(state.sessions) }) },
}))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../../utils/transforms', () => ({
  buildCampersFromData: () => state.campers,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, login: vi.fn() }),
}))

const camper = (id: number, name: string, sessionCmId: number): Camper => {
  const [first, last] = name.split(' ')
  return {
    id: `${id}:${sessionCmId}`,
    name,
    first_name: first ?? '',
    last_name: last ?? '',
    age: 16,
    grade: 11,
    gender: 'M',
    person_cm_id: id,
    session_cm_id: sessionCmId,
    created: '',
    updated: '',
  }
}
const mainSession = {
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

describe('button faces, camper lists (12d2, unmigrated)', () => {
  it('all-campers-view:738 renders as captured', async () => {
    state.sessions = [mainSession]
    state.campers = [camper(1, 'Emma Johnson', mainSession.cm_id)]
    render(<AllCampersView />, { wrapper: createWrapper() })
    expectFixture(
      'button',
      'all-campers-view-738',
      normalisedOuterHtml(await screen.findByTitle('Open in CampMinder', undefined, CAPTURE_WAIT))
    )
  })

  it('campers-view:432 renders as captured', async () => {
    render(
      <CampersView
        sessionId="1000001"
        session={mainSession as unknown as Session}
        campers={[camper(1, 'Emma Johnson', mainSession.cm_id)]}
        bunks={[] as Bunk[]}
      />,
      { wrapper: createWrapper() }
    )
    expectFixture(
      'button',
      'campers-view-432',
      normalisedOuterHtml(await screen.findByTitle('Open in CampMinder', undefined, CAPTURE_WAIT))
    )
  })
})
