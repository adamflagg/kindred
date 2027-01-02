/** The Campers list's session filter follows the session's lineage when the season changes. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'
import { lineageMap } from '../test/lineageFixtures'
import { seasonIndex, type SeasonIndexState } from '../utils/sessionForSeason'

const row = (year: number, cm_id: number, name: string, session_type = 'main', parent_id = 0) => ({
  id: `pb-${String(year)}-${String(cm_id)}`,
  year,
  cm_id,
  name,
  session_type,
  parent_id,
  start_date: `${String(year)}-07-01`,
  end_date: `${String(year)}-07-14`,
  retired_at: '',
})
const SESSIONS = [
  row(2026, 1001, 'Session A'),
  row(2026, 1003, 'Session 3'),
  row(2026, 1004, 'Session 3a', 'embedded', 1003),
  row(2026, 1005, 'Session Z'),
  row(2027, 1002, 'Session B'),
  row(2027, 1003, 'Session 3'),
]
const LOADED = seasonIndex(
  lineageMap([
    { year: 2026, cm_id: 1001, key: 'ONE' },
    { year: 2027, cm_id: 1002, key: 'ONE' },
    { year: 2026, cm_id: 1003 },
    { year: 2027, cm_id: 1003 },
    { year: 2026, cm_id: 1004, type: 'embedded' },
    { year: 2026, cm_id: 1005 },
  ]),
  SESSIONS
)

const state = vi.hoisted((): { year: number; index: unknown } => ({ year: 2026, index: 'loading' }))
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: state.index as SeasonIndexState, error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => state.year }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: ({ filter }: { filter: string }) =>
        Promise.resolve(SESSIONS.filter((s) => filter.includes(`year = ${String(s.year)}`))),
    }),
  },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  // Cabin G-1 has its own record each season; G-9 ran only in 2026.
  fetchBunksWithPlansForYear: (year: number) => {
    const names = year === 2026 ? ['G-1', 'G-9'] : ['G-1']
    const bunks = names.map((name) => ({ id: `${name}-${String(year)}`, name }))
    const session = SESSIONS.find((s) => s.year === year)?.id
    return Promise.resolve({ bunks, bunkPlans: bunks.map((b) => ({ bunk: b.id, session })) })
  },
}))
vi.mock('../utils/transforms', () => ({
  // One camper in each session of the season.
  buildCampersFromData: () =>
    SESSIONS.filter((s) => s.year === state.year).map((s, i) => ({
      id: `${String(i)}:${String(s.cm_id)}`,
      name: `Emma ${String(i)}`,
      first_name: 'Emma',
      last_name: 'Johnson',
      gender: 'F',
      person_cm_id: i + 1,
      session_cm_id: s.cm_id,
      assigned_bunk: `G-1-${String(s.year)}`,
    })),
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))

import AllCampersView from './AllCampersView'

const count = () => document.querySelector('[data-testid="camper-count"]')?.textContent

async function pick(name: string) {
  const view = render(<AllCampersView />, { wrapper: createWrapper() })
  // It takes no click before the season's sessions are in
  await waitFor(() => expect(screen.getByRole('button', { name: /All Summer/ })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: /All Summer/ }))
  // Everything is ticked at the start: All Summer clears it, and the next tick is the only one
  fireEvent.click(await screen.findByRole('option', { name: /All Summer$/ }))
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(`^.?${name}$`) }))
  await waitFor(() => {
    expect(count()).toBe('1')
  })
  return {
    flip: (year: number) => {
      state.year = year
      view.rerender(<AllCampersView />)
    },
  }
}

beforeEach(() => {
  state.year = 2026
  state.index = LOADED
  window.history.replaceState({}, '', '/campers')
})

describe('AllCampersView session filter across seasons', () => {
  it.each([
    ['Session A', 'Session B', 'through a rename'],
    ['Session 3', 'Session 3', 'under a kept id'],
    ['Session 3a', 'Session 3', "to a part's parent"],
  ])('%s becomes %s (%s), and comes back', async (from, to) => {
    const { flip } = await pick(from)
    flip(2027)
    expect(await screen.findByRole('button', { name: `Session: ${to}` })).toBeInTheDocument()
    await waitFor(() => {
      expect(count()).toBe('1')
    })
    flip(2026)
    expect(await screen.findByRole('button', { name: `Session: ${from}` })).toBeInTheDocument()
  })

  it.each([
    ['G-1', 'G-1'],
    ['G-9', 'All Bunks'],
  ])('cabin %s becomes %s', async (from, to) => {
    const view = render(<AllCampersView />, { wrapper: createWrapper() })
    fireEvent.click(await screen.findByRole('button', { name: /All Bunks/ }))
    fireEvent.click(await screen.findByRole('option', { name: from }))
    state.year = 2027
    view.rerender(<AllCampersView />)
    expect(await screen.findByRole('button', { name: `Bunk: ${to}` })).toBeInTheDocument()
    await waitFor(() => {
      expect(count()).toBe('2')
    })
  })

  it('shows the whole summer where the season has nothing for it', async () => {
    const { flip } = await pick('Session Z')
    flip(2027)
    expect(await screen.findByRole('button', { name: 'Session: All Summer' })).toBeInTheDocument()
    await waitFor(() => {
      expect(count()).toBe('2')
    })
  })

  it('waits for the lineage map under the name it had, never an unknown session or an empty list', async () => {
    const { flip } = await pick('Session A')
    state.index = 'loading'
    flip(2027)
    expect(screen.getByRole('button', { name: 'Session: Session A' })).toBeInTheDocument()
    // The season's own reads settle; only the map is missing.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(screen.getByRole('button', { name: 'Session: Session A' })).toBeInTheDocument()
    expect(screen.getByText('Loading campers...')).toBeInTheDocument()
    expect(screen.queryByText('No campers found')).toBeNull()
  })

  it('falls back to the same name when the map did not load', async () => {
    const { flip } = await pick('Session 3')
    state.index = 'failed'
    flip(2027)
    expect(await screen.findByRole('button', { name: 'Session: Session 3' })).toBeInTheDocument()
  })
})
