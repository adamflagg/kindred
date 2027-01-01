/** All Campers: a cancelled session is not offered, and its people are not listed (utils/cancelled.ts). */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createWrapper } from '../test/testUtils'

const session = (cm_id: number, name: string, more: Record<string, string> = {}) => ({
  id: `pb-${String(cm_id)}`,
  cm_id,
  name,
  session_type: 'main',
  year: 2026,
  start_date: '2026-06-01',
  end_date: '2026-06-14',
  retired_at: '',
  cancelled_at: '',
  ...more,
})
const JULY = { start_date: '2026-07-01', end_date: '2026-07-14' }
const SESSIONS = [
  session(1000001, 'Session 2'),
  session(1000002, 'Session 3', { ...JULY, cancelled_at: '2026-05-01 12:00:00.000Z' }),
  session(1000003, 'TLI: Rising 11th', { ...JULY, session_type: 'tli' }),
]

const { asked } = vi.hoisted(() => ({ asked: [] as string[][] }))
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: ({ filter }: { filter: string }) =>
        Promise.resolve(
          filter.includes('&& cancelled_at = ""')
            ? SESSIONS.filter((s) => !s.cancelled_at)
            : SESSIONS
        ),
    }),
  },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: (ids: string[]) => {
    asked.push(ids)
    return Promise.resolve([])
  },
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))

import AllCampersView from './AllCampersView'

it('leaves out a cancelled session and everyone in it', async () => {
  render(<AllCampersView />, { wrapper: createWrapper() })
  await waitFor(() => expect(screen.queryByText('Loading campers...')).not.toBeInTheDocument())
  expect(asked).toEqual([['pb-1000001', 'pb-1000003']])
  fireEvent.click(screen.getByRole('button', { name: /All Summer/i }))
  const popup = screen.getByRole('listbox')
  expect(within(popup).getByRole('option', { name: 'Session 2' })).toBeInTheDocument()
  expect(within(popup).queryByRole('option', { name: 'Session 3' })).toBeNull()
  // It still says when summer is, so the teen program beside it stays.
  expect(within(popup).getByRole('option', { name: 'TLI: Rising 11th' })).toBeInTheDocument()
})
