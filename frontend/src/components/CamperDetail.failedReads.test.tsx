/** The camper page's own reads: one that failed says so, where the page would otherwise read as "none". */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CamperDetail from './CamperDetail'

const PERSON = {
  id: 'p1',
  cm_id: 1000001,
  first_name: 'Pilar',
  last_name: 'Birdsong',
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
  held: Promise.resolve(),
}))
vi.mock('../lib/pocketbase', () => {
  const rows: Record<string, unknown[]> = { persons: [], attendees: [] }
  const read = (name: string) => {
    if (!reads.down.has(name)) return reads.held.then(() => rows[name] ?? [])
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
    fetchWithAuth: (url: string) => {
      if (!reads.down.has('journey') || !url.includes('/journey')) {
        return Promise.resolve(new Response('{"campers":{}}'))
      }
      reads.failed += 1
      return Promise.reject(new Error('read timed out'))
    },
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

function open(at = '/camper/1000001') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/camper/:camperId" element={<CamperDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  return client
}

beforeEach(async () => {
  reads.down.clear()
  reads.failed = 0
  reads.held = Promise.resolve()
  const { rows } = (await import('../lib/pocketbase')) as unknown as {
    rows: Record<string, unknown[]>
  }
  rows['persons'] = [PERSON]
  rows['attendees'] = [ATTENDEE]
  rows['bunk_requests'] = []
  rows['camp_sessions'] = []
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

  it('reads the camp journey again too, when it failed with the enrollments', async () => {
    reads.down.add('attendees').add('journey')
    open()
    expect(await screen.findByText('read timed out')).toBeInTheDocument()
    await waitFor(() => expect(reads.failed).toBe(2)) // the enrollments, then the journey
    await act(() => Promise.resolve())

    reads.down.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Camp Journey')).toBeInTheDocument()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50))) // the note is hidden while this year loads
    expect(screen.queryByText("Couldn't load past years")).not.toBeInTheDocument()
  })

  describe('with no enrollments to show', () => {
    beforeEach(async () => {
      const { rows } = (await import('../lib/pocketbase')) as unknown as {
        rows: Record<string, unknown[]>
      }
      rows['attendees'] = []
    })

    it('says the person could not be read, never "Person #", and names them once Try again works', async () => {
      reads.down.add('persons')
      open()
      expect(await screen.findByText('read timed out')).toBeInTheDocument()
      expect(screen.queryByText(/Person #/)).not.toBeInTheDocument()

      reads.down.clear()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await screen.findByText('Pilar Birdsong')).toBeInTheDocument()
      expect(screen.getByText(/no active enrollments/)).toBeInTheDocument()
    })

    it('keeps the person under one line when a later refresh fails, until Try again works', async () => {
      const client = open()
      expect(await screen.findByText('Pilar Birdsong')).toBeInTheDocument()
      await waitFor(() => expect(client.isFetching()).toBe(0))

      reads.down.add('attendees')
      await act(() => client.refetchQueries({ type: 'active' }))
      expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
      expect(screen.getByText('Pilar Birdsong')).toBeInTheDocument()

      reads.down.clear()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
    })

    it('goes back to All Campers in the season the address names', async () => {
      open('/camper/1000001?year=2025')
      expect(await screen.findByRole('link', { name: /Back to All Campers/ })).toHaveAttribute(
        'href',
        '/campers?year=2025'
      )
    })

    it('still shows the bare number when the read worked and there is no such person', async () => {
      const { rows } = (await import('../lib/pocketbase')) as unknown as {
        rows: Record<string, unknown[]>
      }
      rows['persons'] = []
      open()
      expect(await screen.findByText('Person #1000001')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    })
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

  it.each(['attendees', 'persons', 'bunk_requests', 'original_bunk_requests', 'journey'])(
    'keeps the page under one line when a later refresh of %s fails, until Try again works',
    async (table) => {
      const { rows } = (await import('../lib/pocketbase')) as unknown as {
        rows: Record<string, unknown[]>
      }
      rows['persons'] = [{ ...PERSON, household_id: 5 }]
      const client = open()
      expect(await screen.findByText('Siblings')).toBeInTheDocument()
      await waitFor(() => expect(client.isFetching()).toBe(0))

      reads.down.add(table)
      await act(() => client.refetchQueries({ type: 'active' }))
      expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
      expect(screen.getByText('Siblings')).toBeInTheDocument()
      expect(screen.queryByText(/^Couldn't load/)).not.toBeInTheDocument()

      reads.down.clear()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
    }
  )

  it.each([
    ['original_bunk_requests', "Couldn't load parent input."],
    ['bunk_requests', "Couldn't load bunk requests."],
  ])('says %s could not be read, until Try again has read it', async (table, words) => {
    reads.down.add(table)
    open()
    expect(await screen.findByText(words)).toBeInTheDocument()

    reads.down.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(words)).not.toBeInTheDocument())
  })

  it('never says there are no bunk requests while Try again asks for them', async () => {
    reads.down.add('bunk_requests')
    open()
    await screen.findByText("Couldn't load bunk requests.")

    reads.down.clear()
    let answer = () => {}
    reads.held = new Promise((resolve) => (answer = resolve))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(screen.queryByText('No bunk requests on file')).not.toBeInTheDocument()

    await act(async () => answer())
    expect(await screen.findByText('No bunk requests on file')).toBeInTheDocument()
  })
})

describe('CamperDetail for a camper without bunk requests', () => {
  const HERE = 1001
  const GONE = 1002
  const OTHER = 1003
  const ask = (session_id: number, status = 'resolved') => ({
    id: `r-${session_id}-${status}`,
    requester_id: 1000001,
    requestee_id: 0,
    requested_person_name: 'Priya Greenhalgh',
    request_type: 'bunk_with',
    source_field: 'bunk_request_form',
    status,
    session_id,
    year: 2026,
  })
  const openWith = async (requests: unknown[]) => {
    const { rows } = (await import('../lib/pocketbase')) as unknown as {
      rows: Record<string, unknown[]>
    }
    rows['bunk_requests'] = requests
    rows['camp_sessions'] = [
      { cm_id: HERE, cancelled_at: '' },
      { cm_id: GONE, cancelled_at: '2026-05-01 19:00:00.000Z' },
      { cm_id: OTHER, cancelled_at: '' },
    ]
    open()
  }

  it('whose requests were all for a cancelled session, names the session that has none', async () => {
    await openWith([ask(GONE), ask(GONE, 'pending')])
    expect(await screen.findByText('No bunk requests for Session 2')).toBeInTheDocument()
    expect(screen.queryByText('No bunk requests on file')).not.toBeInTheDocument()
  })

  it.each([
    ['who never asked', []],
    ['with one still to review here', [ask(GONE), ask(HERE, 'pending')]],
    ['with one for another session that runs', [ask(GONE), ask(OTHER)]],
  ])('%s, keeps its words', async (_who, requests) => {
    await openWith(requests)
    expect(await screen.findByText('No bunk requests on file')).toBeInTheDocument()
  })
})
