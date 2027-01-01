/**
 * PERSON-RETIRE (owner ruling OD-08 = a, "the mix"): the All Campers session dropdown is where staff CHOOSE, so a
 * session CampMinder no longer returns is not offered. The roster itself is untouched: a camper still enrolled in
 * it is still counted. Same harness as AllCampersView.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { everyReadIn } from '../test/everyReadIn'
import type { Camper } from '../types/app-types'
import type { CampSessionsResponse } from '../types/pocketbase-types'

const base = { year: 2025, created: '', updated: '' }
const LIVE_MAIN = {
  ...base,
  id: 'pb-main',
  cm_id: 1000001,
  name: 'Session 2',
  session_type: 'main',
  start_date: '2025-06-01',
  end_date: '2025-06-14',
  retired_at: '',
}
const RETIRED_EMBEDDED = {
  ...base,
  id: 'pb-3b',
  cm_id: 1000006,
  name: 'Session 3b',
  session_type: 'embedded',
  start_date: '2025-06-20',
  end_date: '2025-06-30',
  retired_at: '2025-09-14 10:00:00.000Z',
}
const LIVE_QUEST = {
  ...base,
  id: 'pb-quest',
  cm_id: 1000002,
  name: 'Quest: Pacific Crest',
  session_type: 'quest',
  start_date: '2025-07-01',
  end_date: '2025-07-14',
  retired_at: '',
}
const RETIRED_QUEST = {
  ...base,
  id: 'pb-quest2',
  cm_id: 1000007,
  name: 'Quest: Desert Loop',
  session_type: 'quest',
  start_date: '2025-07-15',
  end_date: '2025-07-24',
  retired_at: '2025-09-14 10:00:00.000Z',
}

function camper(person_cm_id: number, session_cm_id: number, name: string): Camper {
  const [first, last] = name.split(' ')
  return {
    id: `${String(person_cm_id)}:${String(session_cm_id)}`,
    name,
    first_name: first ?? '',
    last_name: last ?? '',
    age: 12,
    grade: 6,
    gender: 'F',
    person_cm_id,
    session_cm_id,
    created: '',
    updated: '',
  }
}

let sessionsFixture: CampSessionsResponse[] = []
let campersFixture: Camper[] = []

// The session filter's lineage (hooks/useSessionFilter.ts) is not what is under test here.
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve(sessionsFixture) }) },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../utils/transforms', () => ({
  buildCampersFromData: () => campersFixture,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))

import AllCampersView from './AllCampersView'

beforeEach(() => {
  sessionsFixture = [
    LIVE_MAIN,
    RETIRED_EMBEDDED,
    LIVE_QUEST,
    RETIRED_QUEST,
  ] as CampSessionsResponse[]
  campersFixture = [
    camper(1, LIVE_MAIN.cm_id, 'Emma Johnson'),
    camper(2, RETIRED_EMBEDDED.cm_id, 'Olivia Chen'),
  ]
})

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AllCampersView />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await everyReadIn(client)
}

describe('AllCampersView retired sessions (OD-08)', () => {
  it('offers no retired session in the session dropdown', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /All Summer/i }))
    const popup = screen.getByRole('listbox')
    expect(within(popup).getByRole('option', { name: 'Session 2' })).toBeInTheDocument()
    expect(within(popup).getByRole('option', { name: /Pacific Crest/ })).toBeInTheDocument()
    expect(within(popup).queryByRole('option', { name: /Session 3b/ })).toBeNull()
    expect(within(popup).queryByRole('option', { name: /Desert Loop/ })).toBeNull()
  })

  it('still counts a camper enrolled in a retired session (the roster is not a picker)', async () => {
    await open()
    expect(screen.getByText('2', { selector: '[data-testid="camper-count"]' })).toBeInTheDocument()
  })
})
