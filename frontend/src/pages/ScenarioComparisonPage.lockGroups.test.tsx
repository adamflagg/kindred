/** The board and Compare both read a scenario's friend groups, in one cache: neither may change what the other shows. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const TABLES: Record<string, unknown[]> = {
  camp_sessions: [{ id: 's1', year: 2027, cm_id: 1001, name: 'Session 1', session_type: 'main' }],
  saved_scenarios: [{ id: 'd1', name: 'Draft 1' }],
  bunk_assignments_draft: [
    {
      id: 'a1',
      expand: {
        person: { cm_id: 101, first_name: 'Pilar', last_name: 'Birdsong', grade: 5, gender: 'F' },
        bunk: { id: 'b1', cm_id: 7, name: 'G-3' },
      },
    },
  ],
  locked_groups: [
    { id: 'g1', name: 'Pond pals', color: '#f00', scenario: 'd1', session: 's1', year: 2027 },
  ],
  locked_group_members: [
    [101, 2],
    [102, 2],
    // Cancelled: saved in the group, shown nowhere
    [103, 32],
  ].map(([cm_id, status_id]) => ({
    id: `m${String(cm_id)}`,
    group: 'g1',
    expand: { attendee: { person_id: cm_id, status_id, expand: { person: { cm_id } } } },
  })),
}

vi.mock('../lib/pocketbase', () => {
  const rows = (table: string, filter = '') =>
    // PocketBase answers a filter naming no known group with no members.
    table === 'locked_group_members' && !filter.includes('g1') ? [] : (TABLES[table] ?? [])
  return {
    pb: {
      authStore: { record: null },
      collection: (table: string) => ({
        getFullList: ({ filter }: { filter?: string } = {}) => Promise.resolve(rows(table, filter)),
        getList: (_page: number, _size: number, { filter }: { filter?: string } = {}) =>
          Promise.resolve({ items: rows(table, filter) }),
      }),
      filter: (text: string, values: Record<string, unknown> = {}) =>
        text.replace(/\{:(\w+)\}/g, (_match, name: string) => String(values[name] ?? 'null')),
    },
  }
})
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useCurrentYear: () => ({ currentYear: 2027, setCurrentYear: vi.fn(), availableYears: [2027] }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: () => new Promise(() => {}) }),
}))
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({ currentScenario: { id: 'd1' }, isProductionMode: false }),
}))

import { LockGroupProvider, useLockGroupContext } from '../contexts/LockGroupContext'
import ScenarioComparisonPage from './ScenarioComparisonPage'

const COMPARE = '/summer/session/1/compare'

/** What the bunking board asks the lock provider before it draws or drags a camper. */
function Board() {
  const { setSessionPbId, getCamperLockState, getGroupMembers } = useLockGroupContext()
  useEffect(() => {
    setSessionPbId('s1')
  }, [setSessionPbId])
  return (
    <>
      <div data-testid="board">{`${getCamperLockState(101)}, ${String(getGroupMembers('g1').length)} together`}</div>
      <Link to={COMPARE}>Compare</Link>
    </>
  )
}

function openApp() {
  // The app's default freshness: the board's groups are not read again by themselves for half an hour.
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 30 * 60 * 1000, retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LockGroupProvider>
          <Routes>
            <Route path="/" element={<Board />} />
            <Route
              path="/summer/session/:sessionId/compare"
              element={
                <>
                  <Link to="/">Back to the board</Link>
                  <ScenarioComparisonPage />
                </>
              }
            />
          </Routes>
        </LockGroupProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

async function pickDraft() {
  fireEvent.click((await screen.findByText('Select a scenario...')).closest('button') as Element)
  fireEvent.click(await screen.findByRole('option', { name: 'Draft 1' }))
  fireEvent.click(await screen.findByText('Split View'))
}

const START = Date.UTC(2027, 0, 15, 20)
let now: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  now = vi.spyOn(Date, 'now').mockReturnValue(START)
})
afterEach(() => {
  now.mockRestore()
})

// Compare reads its groups again once they are 30 seconds old.
it.each([1, 31])('keeps the locks on the board after Compare, opened %i s later', async (gap) => {
  openApp()
  await waitFor(() => {
    expect(screen.getByTestId('board')).toHaveTextContent('locked, 2 together')
  })

  now.mockReturnValue(START + gap * 1000)
  fireEvent.click(screen.getByText('Compare'))
  await pickDraft()
  expect(await screen.findByLabelText('Friend group: Pond pals')).toBeInTheDocument()

  fireEvent.click(screen.getByText('Back to the board'))
  expect(screen.getByTestId('board')).toHaveTextContent('locked, 2 together')
})

it('leaves a camper who cancelled out of the group on Compare', async () => {
  openApp()
  fireEvent.click(screen.getByText('Compare'))
  await pickDraft()
  const mark = await screen.findByLabelText('Friend group: Pond pals')
  fireEvent.mouseEnter(mark.closest('[data-testid="camper-pill"]') as Element)
  expect(screen.getAllByTestId('friend-group-member')).toHaveLength(2)
})
