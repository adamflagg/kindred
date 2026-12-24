/**
 * All Campers for a camper in two sessions: the cabin filter reads every session's cabin, and the CSV carries the
 * age on the row. Only the fetchers are mocked, so the real cabin lookup and merge run.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createWrapper } from '../test/testUtils'

const session = (id: string, cm_id: number, name: string, start_date: string) => ({
  id,
  cm_id,
  name,
  session_type: 'embedded',
  start_date,
  end_date: start_date,
  year: 2025,
})
const s2a = session('s2a', 1000002, 'Session 2a', '2025-06-20')
const s3a = session('s3a', 1000003, 'Session 3a', '2025-07-20')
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

const state = vi.hoisted(() => ({ assignments: [] as unknown[], csv: '' }))

vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve([s2a, s3a]) }) },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () =>
    Promise.resolve([enrolled(pilar, s3a), enrolled(pilar, s2a), enrolled(quiana, s2a)]),
  fetchAssignmentsWithBunks: () => Promise.resolve(state.assignments),
  fetchBunksWithPlansForYear: () =>
    Promise.resolve({
      bunks: [g1, g2],
      bunkPlans: [
        { bunk: 'b1', session: 's2a' },
        { bunk: 'b2', session: 's3a' },
      ],
    }),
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

const names = () =>
  screen
    .queryAllByRole('link')
    .filter((link) => link.getAttribute('href')?.startsWith('/camper/'))
    .map((link) => link.textContent)

async function open(assignments: unknown[]) {
  state.assignments = assignments
  render(<AllCampersView />, { wrapper: createWrapper() })
  await waitFor(() => expect(names()).toEqual(['Pilar Birdsong', 'Quiana Voss']))
}

// The cabins load after the sessions, so their options can arrive after the campers do.
async function pick(button: RegExp, option: string) {
  fireEvent.click(screen.getByRole('button', { name: button }))
  fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: option }))
}

const inBoth = [sleeps(pilar, s2a, g1), sleeps(pilar, s3a, g2), sleeps(quiana, s2a, g1)]
const secondHasNone = [sleeps(pilar, s2a, g1), sleeps(quiana, s2a, g1)]

beforeEach(() => {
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
    await pick(/All Summer/, 'Session 2a')
    expect(names()).toEqual([])
    await pick(/Session 2a/, 'Session 3a')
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
      .map((line) => line.split(',')[5])
    expect(ages).toEqual(['11.11', '11.11'])
  })
})
