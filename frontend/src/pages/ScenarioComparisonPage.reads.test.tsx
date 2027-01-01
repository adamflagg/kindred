/** Compare says it is loading, or what failed, until both sides and the enrolled list are read: never half a comparison. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, beforeEach, expect, it, vi } from 'vitest'

const FROM_CAMPMINDER = 'bunk_assignments'
const DRAFT_A = 'bunk_assignments_draft sc1'
const DRAFT_B = 'bunk_assignments_draft sc2'
const ENROLLED = 'attendees'

const reads = vi.hoisted(() => ({
  failing: new Set<string>(),
  slow: new Map<string, Promise<void>>(),
}))
const data: Record<string, unknown[]> = {}

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: async ({ filter = '' }: { filter?: string } = {}) => {
        const scenario = /scenario = (\w+)/.exec(filter)?.[1]
        const read = scenario ? `${name} ${scenario}` : name
        await reads.slow.get(read)
        if (reads.failing.has(read)) throw new Error('read timed out')
        return data[read] ?? []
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

import { invalidateAssignmentDerivedQueries } from '../utils/queryInvalidation'
import ScenarioComparisonPage from './ScenarioComparisonPage'
import { aidPicked, aidPicker } from '../test/aidPicker'

const pilarIn = (bunk: string) => ({
  expand: {
    person: {
      id: 'p1001',
      cm_id: 1001,
      first_name: 'Pilar',
      last_name: 'Birdsong',
      preferred_name: '',
      birthdate: '2013-10-01',
      grade: 5,
      gender: 'F',
    },
    bunk: { id: bunk, name: bunk },
  },
})

beforeEach(() => {
  reads.failing.clear()
  reads.slow.clear()
  data['camp_sessions'] = [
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
  ]
  data['saved_scenarios'] = [
    { id: 'sc1', name: 'Draft A' },
    { id: 'sc2', name: 'Draft B' },
  ]
  data[FROM_CAMPMINDER] = [pilarIn('G-1')]
  data[DRAFT_A] = [pilarIn('G-2')]
  data[DRAFT_B] = [pilarIn('G-3')]
  data[ENROLLED] = [{ person_id: 1001 }]
})

/** Draft A after CampMinder, or after Draft B. */
async function compare(before?: 'Draft B') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/summer/session/1000002/compare']}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  if (before) {
    fireEvent.click(
      (await screen.findByText('CampMinder (Production)', { selector: 'button *' })).closest(
        'button'
      )!
    )
    fireEvent.click(await screen.findByRole('option', { name: before }))
  }
  fireEvent.click((await screen.findByText('Select a scenario...')).closest('button')!)
  fireEvent.click(await screen.findByRole('option', { name: 'Draft A' }))
  // Everything that can answer has answered.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  // A picked list stays on the page for three frames (48 ms) while it closes, and is found beside the next one opened.
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  return client
}

function expectNoComparison() {
  expect(screen.queryByTestId('compare-placed')).not.toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^(Export|Moved|New|Gone)/ })).not.toBeInTheDocument()
  expect(screen.queryByText('Pilar Birdsong')).not.toBeInTheDocument()
}
const expectComparison = async () => {
  expect(await screen.findByRole('button', { name: 'Moved (1)' })).toBeInTheDocument()
  expect(screen.getByTestId('compare-placed')).toHaveTextContent('Campers placed11')
  expect(screen.getByRole('button', { name: 'Export All' })).toBeInTheDocument()
}

it.each([
  ['the CampMinder side', FROM_CAMPMINDER, 'cabin', undefined],
  ['the after side', DRAFT_A, 'cabin', undefined],
  ['a before side that is a scenario', DRAFT_B, 'cabin', 'Draft B' as const],
  ['the enrolled list', ENROLLED, 'enrollment', undefined],
  ['the enrolled list, between two scenarios', ENROLLED, 'enrollment', 'Draft B' as const],
])(
  'says %s failed to load, and compares once Try again reads it',
  async (_, read, what, before) => {
    reads.failing.add(read)
    await compare(before)
    expect(screen.getByText(`Failed to load ${what} data: read timed out`)).toBeInTheDocument()
    expectNoComparison()

    reads.failing.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await expectComparison()
  }
)

it.each([
  ['the CampMinder side', FROM_CAMPMINDER, undefined],
  ['the after side', DRAFT_A, undefined],
  ['a before side that is a scenario', DRAFT_B, 'Draft B' as const],
  ['the enrolled list', ENROLLED, undefined],
])('says it is loading while %s is slow, and compares once it is in', async (_, read, before) => {
  let answer = () => {}
  reads.slow.set(read, new Promise((resolve) => (answer = resolve)))
  await compare(before)
  expect(screen.getByText('Loading cabin data...')).toBeInTheDocument()
  expectNoComparison()

  answer()
  await expectComparison()
})

it('shows neither Split View cabins nor its area buttons from one side', async () => {
  reads.failing.add(FROM_CAMPMINDER)
  await compare()
  fireEvent.click(screen.getByRole('button', { name: 'Split View' }))
  expect(screen.getByText('Failed to load cabin data: read timed out')).toBeInTheDocument()
  expect(screen.queryByText('Area:')).not.toBeInTheDocument()
  expect(screen.queryByText('G-2')).not.toBeInTheDocument()
})

it('says what failed at once, without waiting for the other side', async () => {
  reads.failing.add(FROM_CAMPMINDER)
  reads.slow.set(DRAFT_A, new Promise(() => undefined))
  await compare()
  expect(screen.getByText('Failed to load cabin data: read timed out')).toBeInTheDocument()
})

it('still compares a side that is read and truly has nobody in a cabin', async () => {
  data[FROM_CAMPMINDER] = []
  await compare()
  expect(screen.getByRole('button', { name: 'New (1)' })).toBeInTheDocument()
  expect(screen.getByTestId('compare-placed')).toHaveTextContent('Campers placed01')
  expect(screen.getByRole('button', { name: 'Export All' })).toBeInTheDocument()
})

it('keeps the scores beside the list, on both views, when the cabins cannot be read', async () => {
  reads.failing.add(FROM_CAMPMINDER)
  await compare()
  const heading = screen.getByRole('heading', { name: 'How they compare' })
  // The pickers stay under the app header and the figures under the pickers, so neither hides the other.
  const pickers = screen.getByTestId('compare-pickers')
  expect(pickers).toHaveClass('lg:sticky', 'lg:top-[var(--app-chrome-h)]')
  expect(heading.closest('aside')).toHaveClass(
    'lg:sticky',
    'lg:top-[calc(var(--app-chrome-h)+7.75rem)]'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Split View' }))
  expect(screen.getByRole('heading', { name: 'How they compare' })).toBeInTheDocument()
})

it('keeps the comparison under one line when a later refresh of one side fails', async () => {
  const client = await compare()
  await expectComparison()
  reads.failing.add(DRAFT_A)
  act(() => void client.refetchQueries()) // not awaited: the score reads never answer here
  expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
  await expectComparison()

  reads.failing.clear()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
  await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
})

it.each([
  ['the after side', DRAFT_A, undefined],
  ['a before side that is a scenario', DRAFT_B, 'Draft B' as const],
])('shows what a move just changed on %s', async (_, read, before) => {
  const client = await compare(before)
  await expectComparison()
  data[read] = []
  act(() => invalidateAssignmentDerivedQueries(client))
  expect(
    await screen.findByRole('button', { name: before ? 'New (1)' : 'Gone (1)' })
  ).toBeInTheDocument()
})

describe('the two scenario pickers', () => {
  it('are the kit picker: CampMinder first, the scenarios under their heading, the other side greyed out', async () => {
    await compare()
    expect(aidPicked('Compare From (Before)')).toBe('CampMinder (Production)')
    expect(aidPicked('Compare To (After)')).toBe('Draft A')
    fireEvent.click(aidPicker('Compare From (Before)'))
    expect(screen.getByText('Draft Scenarios')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Draft A' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('option', { name: 'CampMinder (Production)' })).toBeInTheDocument()
  })
})
