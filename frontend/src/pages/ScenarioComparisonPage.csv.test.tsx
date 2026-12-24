/** Compare's CSV: every kind of change on screen, with each camper's age at the session's start, not the stored snapshot. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ csv: '', filename: '', failing: '' }))
const assignment = (
  bunkId: string,
  bunkName: string,
  [cm_id, first_name, last_name]: [number, string, string] = [1001, 'Pilar', 'Birdsong'],
  age: object = {}
) => ({
  expand: {
    person: {
      id: `p${cm_id}`,
      cm_id,
      first_name,
      last_name,
      preferred_name: '',
      age: 13.02,
      birthdate: '2013-10-01',
      grade: 5,
      gender: 'F',
      ...age,
    },
    bunk: { id: bunkId, name: bunkName },
  },
})
const data: Record<string, unknown[]> = {
  camp_sessions: [
    {
      id: 's2',
      cm_id: 1000002,
      name: 'Session 2',
      session_type: 'main',
      start_date: '2025-06-20',
      end_date: '2025-07-10',
      year: 2025,
      parent_id: 0,
    },
  ],
  saved_scenarios: [{ id: 'sc1', name: 'Draft A' }],
  bunk_assignments: [assignment('b1', 'G-1')],
  bunk_assignments_draft: [assignment('b2', 'G-2')],
}

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () =>
        name === state.failing
          ? Promise.reject(new Error('read timed out'))
          : Promise.resolve(data[name] ?? []),
    }),
    filter: (raw: string) => raw,
  },
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../services/solver', () => ({
  solverService: { validateBunking: () => new Promise(() => undefined) },
}))
vi.mock('../utils/csvExport', async (original) => ({
  ...(await original<object>()),
  downloadCsv: (csv: string, filename: string) => {
    state.csv = csv
    state.filename = filename
  },
}))

import ScenarioComparisonPage from './ScenarioComparisonPage'

const quiana: [number, string, string] = [1002, 'Quiana', 'Voss']
const tamsin: [number, string, string] = [1003, 'Tamsin', 'Fukunaga']

beforeEach(() => {
  state.csv = ''
  state.filename = ''
  state.failing = ''
  data['bunk_assignments'] = [assignment('b1', 'G-1')]
  data['bunk_assignments_draft'] = [assignment('b2', 'G-2')]
  data['attendees'] = []
})

let client: QueryClient
async function compare() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/summer/session/1000002/compare']}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  fireEvent.click((await screen.findByText('Select a scenario...')).closest('button')!)
  fireEvent.click(await screen.findByRole('option', { name: 'Draft A' }))
}
const lines = () => state.csv.split('\n')

it('writes the age at the session start', async () => {
  await compare()
  fireEvent.click(await screen.findByRole('button', { name: 'Export All' }))
  expect(lines()[1]).toBe('1001,Pilar,Birdsong,G-2,G-1,Session 2,11.08,5,Moved')
})

it('leaves the age blank for a camper with no birthdate, moved or gone', async () => {
  const none = { age: 0, birthdate: '' }
  data['bunk_assignments']!.push(
    assignment('b1', 'G-1', quiana, none),
    assignment('b1', 'G-1', tamsin, none)
  )
  data['bunk_assignments_draft']!.push(assignment('b2', 'G-2', quiana, none))
  await compare()
  fireEvent.click(await screen.findByRole('button', { name: 'Export All' }))
  expect(lines().slice(2)).toEqual([
    '1002,Quiana,Voss,G-2,G-1,Session 2,,5,Moved',
    '1003,Tamsin,Fukunaga,,G-1,Session 2,,5,Gone',
  ])
})

it('exports New and Gone campers with the moved ones, each marked, when all changes are on screen', async () => {
  data['bunk_assignments']!.push(assignment('b1', 'G-1', tamsin))
  data['bunk_assignments_draft']!.push(assignment('b2', 'G-2', quiana))
  await compare()
  fireEvent.click(await screen.findByRole('button', { name: 'Export All' }))
  expect(lines()).toEqual([
    'cm_id,first_name,last_name,bunk,prior_bunk,session,age,grade,change',
    '1001,Pilar,Birdsong,G-2,G-1,Session 2,11.08,5,Moved',
    '1002,Quiana,Voss,G-2,,Session 2,11.08,5,New',
    '1003,Tamsin,Fukunaga,,G-1,Session 2,11.08,5,Gone',
  ])
  expect(state.filename).toMatch(/^scenario-changes-/)
})

it('offers the export when nobody moved but some are New or Gone', async () => {
  data['bunk_assignments'] = []
  await compare()
  fireEvent.click(await screen.findByRole('button', { name: 'Export All' }))
  expect(lines().slice(1)).toEqual(['1001,Pilar,Birdsong,G-2,,Session 2,11.08,5,New'])
})

it('keeps Export Moved as it was: the moved campers only', async () => {
  data['bunk_assignments_draft']!.push(assignment('b2', 'G-2', quiana))
  await compare()
  fireEvent.click(await screen.findByRole('button', { name: 'Moved (1)' }))
  fireEvent.click(screen.getByRole('button', { name: 'Export Moved' }))
  expect(lines()).toEqual([
    'cm_id,first_name,last_name,bunk,prior_bunk,session,age,grade',
    '1001,Pilar,Birdsong,G-2,G-1,Session 2,11.08,5',
  ])
  expect(state.filename).toMatch(/^scenario-moved-/)
})

it('offers no file when one side could not be read, since everyone would be in it as Gone', async () => {
  state.failing = 'bunk_assignments_draft'
  await compare()
  expect(await screen.findByRole('button', { name: 'Gone (1)' })).toBeInTheDocument()
  // Settled, and still no file.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.queryByRole('button', { name: /^Export/ })).not.toBeInTheDocument()
})

it('offers no Export All when enrollment could not be read, since staff would be in it as Gone', async () => {
  data['bunk_assignments']!.push(assignment('b1', 'G-1', tamsin))
  state.failing = 'attendees'
  await compare()
  expect(await screen.findByText(/Couldn't verify enrollment/)).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: 'Gone (1)' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Export All' })).not.toBeInTheDocument()
  // The moved campers are on both sides, so that file is as good as it ever was.
  fireEvent.click(screen.getByRole('button', { name: 'Moved (1)' }))
  expect(screen.getByRole('button', { name: 'Export Moved' })).toBeInTheDocument()
})

it('keeps the file, and staff out of it, when a later refresh fails: what was read is still on screen', async () => {
  data['bunk_assignments']!.push(assignment('b1', 'G-1', tamsin))
  data['attendees'] = [{ person_id: 1001 }]
  await compare()
  await screen.findByRole('button', { name: 'Export All' })
  for (const failing of ['bunk_assignments_draft', 'attendees']) {
    state.failing = failing
    // The scores never answer here, so they are not asked again.
    await act(() => client.refetchQueries({ predicate: (q) => q.state.data !== undefined }))
    fireEvent.click(screen.getByRole('button', { name: 'Export All' }))
    expect(lines().slice(1)).toEqual(['1001,Pilar,Birdsong,G-2,G-1,Session 2,11.08,5,Moved'])
  }
})
