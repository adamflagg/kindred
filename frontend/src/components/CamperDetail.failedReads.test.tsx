/** The camper page's own reads: one that failed says so, where the page would otherwise read as "none". */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CamperDetail from './CamperDetail'

const PERSON = {
  id: 'p1',
  cm_id: 1000001,
  first_name: 'Emma',
  last_name: 'Johnson',
  household_id: 0,
  year: 2026,
}
const ATTENDEE = {
  id: 'a1',
  person_id: 1000001,
  status: 'enrolled',
  expand: {
    person: PERSON,
    session: { id: 's1', cm_id: 1001, name: 'Session 2', session_type: 'main', year: 2026 },
  },
}
const reads = vi.hoisted(() => ({
  down: new Set<string>(),
  failed: 0,
}))
vi.mock('../lib/pocketbase', () => {
  const rows: Record<string, unknown[]> = { persons: [], attendees: [] }
  const read = (name: string) => {
    if (!reads.down.has(name)) return Promise.resolve(rows[name] ?? [])
    reads.failed += 1
    return Promise.reject(new Error('read timed out'))
  }
  return {
    rows,
    pb: {
      collection: (name: string) => ({
        getFullList: () => read(name),
        getList: async () => ({ items: await read(name), totalItems: 0 }),
      }),
    },
  }
})
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isAdmin: false }),
}))
vi.mock('../hooks/useScenario', async (original) => ({
  ...(await original<object>()),
  useScenario: () => ({ currentScenario: null }),
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => Promise.resolve(new Response('{"campers":{}}')),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/camper/1000001']}>
        <Routes>
          <Route path="/camper/:camperId" element={<CamperDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(async () => {
  reads.down.clear()
  reads.failed = 0
  const { rows } = (await import('../lib/pocketbase')) as unknown as {
    rows: Record<string, unknown[]>
  }
  rows['persons'] = [PERSON]
  rows['attendees'] = [ATTENDEE]
})

describe('CamperDetail when a read fails', () => {
  it('offers Try again when the enrollments could not be read', async () => {
    reads.down.add('attendees')
    open()
    expect(await screen.findByText('read timed out')).toBeInTheDocument()

    reads.down.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Siblings')).toBeInTheDocument()
  })

  it('reads the siblings again too, when they failed with the enrollments', async () => {
    const { rows } = (await import('../lib/pocketbase')) as unknown as {
      rows: Record<string, unknown[]>
    }
    rows['persons'] = [{ ...PERSON, household_id: 5 }]
    reads.down.add('attendees')
    open()
    expect(await screen.findByText('read timed out')).toBeInTheDocument()
    await waitFor(() => expect(reads.failed).toBe(2)) // the enrollments, then the siblings' own
    await act(() => Promise.resolve())

    reads.down.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Siblings')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByText(/^Failed to load siblings data/)).not.toBeInTheDocument()
    )
  })

  it('says the siblings could not be read when the household is not known', async () => {
    reads.down.add('persons')
    open()
    expect(
      await screen.findByText('Failed to load siblings data: read timed out')
    ).toBeInTheDocument()
    expect(screen.queryByText('No siblings found')).not.toBeInTheDocument()

    reads.down.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No siblings found')).toBeInTheDocument()
  })

  it('says the parent input could not be read, instead of leaving it out', async () => {
    reads.down.add('original_bunk_requests')
    open()
    expect(
      await screen.findByText("Couldn't load parent input. Try refreshing.")
    ).toBeInTheDocument()
  })
})
