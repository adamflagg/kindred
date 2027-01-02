/**
 * All Campers for a camper in two sessions: the cabin filter reads every session's cabin, and the CSV carries the
 * age on the row. Only the fetchers are mocked, so the real cabin lookup and merge run.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createWrapper } from '../test/testUtils'

const session = (
  id: string,
  cm_id: number,
  name: string,
  start_date: string,
  session_type = 'embedded'
) => ({
  id,
  cm_id,
  name,
  session_type,
  start_date,
  end_date: start_date,
  year: 2025,
})
const s2a = session('s2a', 1000002, 'Session 2a', '2025-06-20')
const s3a = session('s3a', 1000003, 'Session 3a', '2025-07-20')
const s3 = session('s3', 1000004, 'Session 3', '2025-07-14', 'main')
const starter = session('starter', 1000005, 'Starter Quest', '2025-07-08', 'quest')
const cit = session('cit', 1000006, 'Counselor In-Training', '2025-07-14', 'scit')
const g1 = { id: 'b1', cm_id: 101, name: 'G-1', gender: 'F' }
const g2 = { id: 'b2', cm_id: 102, name: 'G-2', gender: 'F' }
const person = (cm_id: number, first_name: string, last_name: string) => ({
  cm_id,
  first_name,
  last_name,
  is_camper: true,
  gender: 'F',
  age: 13.02,
  birthdate: '2013-06-30',
  grade: 5,
})
const pilar = person(1, 'Pilar', 'Birdsong')
const quiana = person(2, 'Quiana', 'Voss')
const enrolled = (p: typeof pilar, s: typeof s2a) => ({
  id: `${p.cm_id}-${s.id}`,
  status: 'enrolled',
  session: s.id,
  expand: { person: p, session: s },
})
const sleeps = (p: typeof pilar, s: typeof s2a, bunk: typeof g1) => ({
  id: `${p.cm_id}-${s.id}-${bunk.id}`,
  session: s.id,
  expand: { person: p, bunk },
})

const inTwoSessions = [enrolled(pilar, s3a), enrolled(pilar, s2a), enrolled(quiana, s2a)]
// CampMinder plans a Quest's trips and a teen program's group the way it plans cabins.
const everyPlan = [
  { bunk: 'b1', session: 's2a' },
  { bunk: 'b2', session: 's3a' },
  { bunk: 'b1', session: 's3' },
  { bunk: 'trip', session: 'starter' },
  { bunk: 'teens', session: 'cit' },
]

const state = vi.hoisted(() => ({
  attendees: [] as unknown[],
  assignments: [] as unknown[],
  bunkPlans: [] as unknown[],
  plansFail: false,
  csv: '',
}))

vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve([s2a, s3a, s3, starter, cit]) }) },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve(state.attendees),
  fetchAssignmentsWithBunks: () => Promise.resolve(state.assignments),
  fetchBunksWithPlansForYear: () =>
    state.plansFail
      ? Promise.reject(new Error('offline'))
      : Promise.resolve({ bunks: [g1, g2], bunkPlans: state.bunkPlans }),
}))
vi.mock('../hooks/useVirtualTable', () => ({
  useVirtualTable: ({ data }: { data: unknown[] }) => ({
    parentRef: { current: null },
    rowVirtualizer: {
      getTotalSize: () => data.length * 72,
      getVirtualItems: () => data.map((_, index) => ({ index, size: 72, start: index * 72 })),
    },
  }),
}))
vi.mock('../utils/csvExport', async (original) => ({
  ...(await original<object>()),
  downloadCsv: (csv: string) => {
    state.csv = csv
  },
}))

import AllCampersView from './AllCampersView'

// Read off the page itself: an open list hides the rest from a role query
const names = () =>
  [...document.querySelectorAll('a[href^="/camper/"]')].map((link) => link.textContent)

async function openList(assignments: unknown[]) {
  state.assignments = assignments
  render(<AllCampersView />, { wrapper: createWrapper() })
  await waitFor(() => expect(names()).toEqual(['Pilar Birdsong', 'Quiana Voss']))
}

async function open(assignments: unknown[]) {
  await openList(assignments)
  // The count settles once the cabin plans are in, which is when the cabins are on offer.
  await pick(/All Bunks/, 'G-1')
  await pick(/G-1/, 'All Bunks')
}

// The cabins load after the sessions, so their options can arrive after the campers do.
async function pick(button: RegExp, option: string) {
  fireEvent.click(screen.getByRole('button', { name: button }))
  fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: option }))
}

/** Tick these sessions or groups alone; the list stays open for the next ones. */
function tickOnly(...rows: string[]) {
  const everything = { name: /All Summer$/ }
  if (!screen.queryByRole('option', everything)) {
    fireEvent.click(screen.getByRole('button', { name: /^Session: / }))
  }
  const all = screen.getByRole('option', everything)
  // All of them on, whatever was ticked, then off
  if (!within(all).getByTestId<HTMLInputElement>('tick').checked) fireEvent.click(all)
  fireEvent.click(all)
  for (const row of rows) {
    fireEvent.click(screen.getByRole('option', { name: new RegExp(`^.?${row}( ?\\d)?$`) }))
  }
}

const inBoth = [sleeps(pilar, s2a, g1), sleeps(pilar, s3a, g2), sleeps(quiana, s2a, g1)]
const secondHasNone = [sleeps(pilar, s2a, g1), sleeps(quiana, s2a, g1)]

beforeEach(() => {
  window.history.replaceState({}, '', '/campers')
  state.attendees = inTwoSessions
  state.bunkPlans = everyPlan
  state.plansFail = false
  state.csv = ''
})

describe('AllCampersView, a camper in two sessions', () => {
  it("is found under either session's cabin", async () => {
    await open(inBoth)
    await pick(/All Bunks/, 'G-1')
    expect(names()).toEqual(['Pilar Birdsong', 'Quiana Voss'])
    await pick(/G-1/, 'G-2')
    expect(names()).toEqual(['Pilar Birdsong'])
  })

  it('is found under Unassigned when one session has no cabin, and the count beside it agrees', async () => {
    await open(secondHasNone)
    expect(screen.getByText('1 assigned')).toBeInTheDocument()
    expect(screen.getByText('1 unassigned')).toBeInTheDocument()
    await pick(/All Bunks/, 'Unassigned')
    expect(names()).toEqual(['Pilar Birdsong'])
  })

  it('is judged on the picked session alone', async () => {
    await open(secondHasNone)
    await pick(/All Bunks/, 'Unassigned')
    tickOnly('Session 2a')
    expect(names()).toEqual([])
    tickOnly('Session 3a')
    expect(names()).toEqual(['Pilar Birdsong'])
    // Both picked: one of them without a cabin is enough
    tickOnly('Session 2a', 'Session 3a')
    expect(names()).toEqual(['Pilar Birdsong'])
  })

  it.each([
    ['a Quest', starter, 'Quests'],
    ['a teen program', cit, 'Teens'],
  ])('is not unassigned for %s, which has no cabins', async (_, noCabins, group) => {
    state.attendees = [enrolled(pilar, s3), enrolled(pilar, noCabins), enrolled(quiana, noCabins)]
    await open([sleeps(pilar, s3, g1)])
    // Quiana has no cabin in any session, so she still counts.
    expect(screen.getByText('1 assigned')).toBeInTheDocument()
    expect(screen.getByText('1 unassigned')).toBeInTheDocument()
    await pick(/All Bunks/, 'Unassigned')
    expect(names()).toEqual(['Quiana Voss'])
    tickOnly(group)
    expect(names()).toEqual(['Quiana Voss'])
  })

  it('is not unassigned for a session with no cabins planned this season', async () => {
    state.bunkPlans = everyPlan.filter((plan) => plan.session !== 's3a')
    await open(secondHasNone)
    expect(screen.getByText('2 assigned')).toBeInTheDocument()
    await pick(/All Bunks/, 'Unassigned')
    expect(names()).toEqual([])
    tickOnly('Session 3a')
    expect(names()).toEqual([])
  })

  it('shows and exports the cabin they have when the session listed first has none to give', async () => {
    state.bunkPlans = everyPlan.filter((plan) => plan.session !== 's3a')
    await open(secondHasNone)
    expect(screen.getAllByTitle('View on bunk board').map((b) => b.textContent)).toEqual([
      'G-1',
      'G-1',
    ])
    fireEvent.click(screen.getByRole('button', { name: /csv/i }))
    expect(state.csv).toContain('1,Pilar,Birdsong,G-1; no cabin,Session 2a; Session 3a,')
  })

  it('exports both sessions and both cabins on one row, also when the list is filtered to one of them', async () => {
    await open(inBoth)
    tickOnly('Session 3a')
    // The session list is still open over the page
    fireEvent.click(screen.getByRole('button', { name: /csv/i, hidden: true }))
    const rows = state.csv.trim().split('\n').slice(1)
    expect(rows).toHaveLength(1)
    // In the order of the session chips on her row.
    expect(rows[0]).toContain('1,Pilar,Birdsong,G-2; G-1,Session 3a; Session 2a,')
  })

  it('is still listed under Unassigned when the cabin plans fail to load, with no figure to trust', async () => {
    state.plansFail = true
    await openList(secondHasNone)
    expect(await screen.findByText(/Couldn't load the cabins/)).toBeInTheDocument()
    expect(screen.queryByText(/\d (un)?assigned/)).not.toBeInTheDocument()
    await pick(/All Bunks/, 'Unassigned')
    expect(names()).toEqual(['Pilar Birdsong'])
  })

  it("exports the age on the row, read at the camper's first session", async () => {
    await open(inBoth)
    // Pilar's row starts from Session 3a (the first record), after her birthday; the page reads Session 2a's start.
    expect(screen.getAllByText(/11\.11 yrs/)).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: /csv/i }))
    const ages = state.csv
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split(',').slice(5, 7))
    expect(ages).toEqual([
      ['11', '11'],
      ['11', '11'],
    ])
  })
})
