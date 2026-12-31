/** Compare covers the session and its all-gender part, on both sides, in the figures, the lists and both files. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

interface Row {
  session: string
  [field: string]: unknown
}
const state = vi.hoisted(() => ({ csv: '', failing: '' }))
const data: Record<string, Row[]> = {}

const SESSIONS: Array<{
  id: string
  cm_id: number
  name: string
  session_type: string
  parent_id: number
}> = [
  { id: 's2', cm_id: 1000002, name: 'Session 2', session_type: 'main', parent_id: 0 },
  { id: 's3', cm_id: 1000003, name: 'Session 3', session_type: 'main', parent_id: 0 },
  {
    id: 'ag2',
    cm_id: 1000012,
    name: 'All-Gender Cabin-Session 2 (7th & 8th grades)',
    session_type: 'ag',
    parent_id: 1000002,
  },
  {
    id: 'ag2x',
    cm_id: 1000022,
    name: 'All-Gender Cabin-Session 2 (5th & 6th grades)',
    session_type: 'ag',
    parent_id: 1000002,
  },
]
const cmIdOf = (id: string) => SESSIONS.find((s) => s.id === id)?.cm_id

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter = '' }: { filter?: string } = {}) => {
        if (name === state.failing) return Promise.reject(new Error('read timed out'))
        if (name === 'camp_sessions') {
          const mainOnly = filter.includes('session_type = "main"')
          return Promise.resolve(
            SESSIONS.filter((s) => !mainOnly || s.session_type === 'main').map((s) => ({
              ...s,
              year: 2025,
              start_date: '2025-06-20',
              end_date: '2025-07-10',
            }))
          )
        }
        if (name === 'saved_scenarios') {
          return Promise.resolve([
            { id: 'sc1', name: 'Draft A' },
            { id: 'sc2', name: 'Draft B' },
          ])
        }
        return Promise.resolve(
          (data[name] ?? []).filter((row) => {
            const scenario = /scenario = "?(\w+)/.exec(filter)?.[1]
            const cmIds = [...filter.matchAll(/session\.cm_id = (\d+)/g)].map((m) => Number(m[1]))
            const ids = [...filter.matchAll(/session = "(\w+)"/g)].map((m) => m[1])
            return (
              (scenario === undefined || row['scenario'] === scenario) &&
              (cmIds.length === 0 || cmIds.includes(cmIdOf(row.session) ?? 0)) &&
              (ids.length === 0 || ids.includes(row.session))
            )
          })
        )
      },
    }),
    filter: (raw: string, params: Record<string, unknown> = {}) =>
      raw.replace(/\{:(\w+)\}/g, (_, key: string) => String(params[key])),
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
  downloadCsv: (csv: string) => {
    state.csv = csv
  },
}))

import ScenarioComparisonPage from './ScenarioComparisonPage'
import { aidPicker } from '../test/aidPicker'

const PILAR: [number, string, string] = [1001, 'Pilar', 'Birdsong']
const QUIANA: [number, string, string] = [1002, 'Quiana', 'Voss']
const SHILOH: [number, string, string] = [1003, 'Shiloh', 'Achterberg']
const MARLOWE: [number, string, string] = [1004, 'Marlowe', 'Vukovic']
const STAFF: [number, string, string] = [9001, 'Walter', 'Ravenscroft']

const placed = (
  [cm_id, first_name, last_name]: [number, string, string],
  bunk: string,
  session: string,
  scenario?: string
): Row => ({
  session,
  scenario,
  expand: {
    person: {
      id: `p${String(cm_id)}`,
      cm_id,
      first_name,
      last_name,
      preferred_name: '',
      birthdate: '2013-10-01',
      grade: 7,
      gender: 'F',
    },
    bunk: { id: bunk, name: bunk },
  },
})
const enrolled = ([person_id]: [number, string, string], session: string): Row => ({
  session,
  person_id,
})

beforeEach(() => {
  state.csv = ''
  state.failing = ''
  // Pilar moves into the all-gender cabin, Shiloh out of it, Marlowe stays in it, Quiana stays in a girls' cabin.
  data['bunk_assignments'] = [
    placed(PILAR, 'G-1', 's2'),
    placed(QUIANA, 'G-1', 's2'),
    placed(SHILOH, 'AG-8', 'ag2'),
    placed(MARLOWE, 'AG-8', 'ag2'),
    placed(STAFF, 'AG-8', 'ag2'),
  ]
  data['bunk_assignments_draft'] = [
    placed(PILAR, 'AG-8', 'ag2', 'sc1'),
    placed(QUIANA, 'G-1', 's2', 'sc1'),
    placed(SHILOH, 'G-1', 's2', 'sc1'),
    placed(MARLOWE, 'AG-8', 'ag2', 'sc1'),
    placed(PILAR, 'G-1', 's2', 'sc2'),
    placed(QUIANA, 'G-1', 's2', 'sc2'),
    placed(MARLOWE, 'AG-8', 'ag2', 'sc2'),
    placed(STAFF, 'AG-8', 'ag2', 'sc2'),
  ]
  data['attendees'] = [
    enrolled(PILAR, 's2'),
    enrolled(QUIANA, 's2'),
    enrolled(SHILOH, 'ag2'),
    enrolled(MARLOWE, 'ag2'),
  ]
  data['bunk_plans'] = [{ session: 'ag2' }, { session: 's2' }]
})

async function compare(after = 'Draft A', before?: string, session = '1000002') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/summer/session/${session}/compare`]}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  fireEvent.click((await screen.findByText('Select a scenario...')).closest('button')!)
  fireEvent.click(await screen.findByRole('option', { name: after }))
  if (before) {
    fireEvent.click(aidPicker('Compare From (Before)'))
    fireEvent.click(await screen.findByRole('option', { name: before }))
  }
  await screen.findByRole('button', { name: 'Export All' })
}
/** Campers placed, before then after, in the column beside the list. */
const campersPlaced = () =>
  [...screen.getByTestId('compare-placed').children].slice(1).map((cell) => cell.textContent)
const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((r) => r.textContent)
const file = async (filter: RegExp, button: string) => {
  fireEvent.click(screen.getByRole('button', { name: filter }))
  fireEvent.click(await screen.findByRole('button', { name: button }))
  return state.csv.split('\n').slice(1)
}

it('shows a camper who moved into the all-gender cabin and one who moved out as moved, and counts them', async () => {
  await compare()
  expect(await screen.findByRole('button', { name: 'Moved (2)' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'New (0)' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Gone (0)' })).toBeInTheDocument()
  expect(names()).toEqual(['Pilar Birdsong7thMovedG-1AG-8', 'Shiloh Achterberg7thMovedAG-8G-1'])
  expect(campersPlaced()).toEqual(['4', '4'])
  expect(screen.getByTestId('compare-moves')).toHaveTextContent(
    '50% of campers change. 2 stay in the same cabin.'
  )
})

it('puts them in both files, and staff in neither', async () => {
  await compare()
  await screen.findByRole('button', { name: 'Moved (2)' })
  expect(await file(/^All Changes/, 'Export All')).toEqual([
    '1001,Pilar,Birdsong,AG-8,G-1,Session 2,11,8,7,Moved',
    '1003,Shiloh,Achterberg,G-1,AG-8,Session 2,11,8,7,Moved',
  ])
  expect(await file(/^Moved/, 'Export Moved')).toEqual([
    '1001,Pilar,Birdsong,AG-8,G-1,Session 2,11,8,7',
    '1003,Shiloh,Achterberg,G-1,AG-8,Session 2,11,8,7',
  ])
})

it('covers them between two scenarios too, a camper left without a cabin included', async () => {
  await compare('Draft B', 'Draft A')
  expect(await screen.findByRole('button', { name: 'Moved (1)' })).toBeInTheDocument()
  expect(names()).toEqual(['Pilar Birdsong7thMovedAG-8G-1', 'Shiloh Achterberg7thUnassignedG-1—'])
  expect(campersPlaced()).toEqual(['4', '3'])
})

it('lists the all-gender cabin in Split View, with its own area button', async () => {
  await compare()
  await screen.findByRole('button', { name: 'Moved (2)' })
  fireEvent.click(screen.getByRole('button', { name: 'Split View' }))
  fireEvent.click(screen.getByRole('button', { name: 'AG' }))
  const cabins = screen
    .getAllByRole('heading', { level: 3 })
    .filter((h) => /^(AG|B|G)-/.test(h.textContent))
  expect(cabins.map((h) => h.textContent)).toEqual(['AG-8'])
  const card = cabins[0]!.parentElement!.parentElement!.parentElement!
  expect(within(card).getByText('2 → 2 campers')).toBeInTheDocument()
  expect(within(card).queryByText(/Ravenscroft/)).not.toBeInTheDocument()
  // Split View has no Moved, New and Gone filter, so the column beside it counts them.
  expect(screen.getByTestId('compare-moves')).toHaveTextContent('2 moved, 0 new, 0 gone')
})

it('leaves out an all-gender session with no cabins planned, as the board does', async () => {
  data['attendees']!.push(enrolled([1005, 'Blair', 'Pettigrew'], 'ag2x'))
  data['bunk_assignments']!.push(placed([1005, 'Blair', 'Pettigrew'], 'AG-9', 'ag2x'))
  await compare()
  expect(await screen.findByRole('button', { name: 'Moved (2)' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Gone (0)' })).toBeInTheDocument()
})

it('keeps the all-gender campers when the planned cabins cannot be read, as the board does', async () => {
  state.failing = 'bunk_plans'
  await compare()
  expect(await screen.findByRole('button', { name: 'Moved (2)' })).toBeInTheDocument()
  expect(campersPlaced()).toEqual(['4', '4'])
})

it("does not bring another session's all-gender campers into a session that has no such part", async () => {
  data['bunk_assignments'] = [placed(QUIANA, 'G-1', 's3'), placed(MARLOWE, 'AG-8', 'ag2')]
  data['bunk_assignments_draft'] = [placed(QUIANA, 'G-2', 's3', 'sc1')]
  data['attendees'] = [enrolled(QUIANA, 's3'), enrolled(MARLOWE, 'ag2')]
  await compare('Draft A', undefined, '1000003')
  expect(names()).toEqual(['Quiana Voss7thMovedG-1G-2'])
  expect(campersPlaced()).toEqual(['1', '1'])
})
