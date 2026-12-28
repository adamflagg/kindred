/**
 * Who sees the counselors on Bunk Analysis (owner ruling 281): admins and people with Staff retention, from the same
 * list Staff Analysis uses. Everybody else gets the same box without them, and their page asks for nothing.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { queryKeys } from '../../../utils/queryKeys'

const fetchWithAuth = vi.fn()
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthLoading: false }),
}))
let user: Record<string, unknown> = {}
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user, isBypassMode: false }),
}))
let persona: { name: string; permissions: string[] } | null = null
vi.mock('../../../auth/viewAs', () => ({ readViewAs: () => persona }))
vi.mock('../../../hooks/useMetrics', () => ({
  useRetentionMetrics: () => ({
    isLoading: false,
    error: null,
    data: {
      by_session_bunk: [
        {
          session: 'Session 2',
          bunk: 'B-3',
          base_count: 8,
          returned_count: 6,
          retention_rate: 0.75,
        },
      ],
    },
  }),
}))
vi.mock('../../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))

import BunkRetentionPage from './BunkRetentionPage'

function open(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BunkRetentionPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}
/** The box that opens when somebody points at the cabin. */
function box(): HTMLElement {
  fireEvent.mouseEnter(screen.getByRole('cell', { name: '75.0%' }))
  const card = screen.getByText('6 of 8 returned (75.0%)').parentElement
  if (!card) throw new Error('no box')
  return card
}

const admin = { is_admin: true, cached_permissions: [] }
const holder = { is_admin: false, cached_permissions: ['staff.hiring'] }
const other = { is_admin: false, cached_permissions: ['bunking.manage', 'metrics.geo'] }

beforeEach(() => {
  fetchWithAuth.mockImplementation(() =>
    Promise.resolve(
      Response.json({
        year: 2025,
        cabins: [
          {
            session: 'Session 2',
            bunk: 'B-3',
            staff: [{ person_id: 2000001, name: 'Pilar Birdsong' }],
          },
        ],
      })
    )
  )
})
afterEach(() => {
  persona = null
  fetchWithAuth.mockReset()
})

describe('the counselors on Bunk Analysis', () => {
  it.each([
    ['an admin', admin, null],
    ['somebody with Staff retention', holder, null],
    ['an admin who views as somebody with it', admin, ['staff.hiring']],
  ])('show for %s', async (_who, who, as) => {
    user = who
    persona = as && { name: 'Preview', permissions: as }
    open()
    await waitFor(() => expect(box()).toHaveTextContent('StaffPilar Birdsong'))
    expect(fetchWithAuth).toHaveBeenCalledExactlyOnceWith('/api/metrics/bunk-staff?year=2025')
  })

  it.each([
    ['somebody without it', other, null],
    ['somebody with no role', { is_admin: false }, null],
    ['an admin who views as somebody without it', admin, ['bunking.manage']],
  ])('stay out of the box for %s, with no empty place for them', (_who, who, as) => {
    user = who
    persona = as && { name: 'Preview', permissions: as }
    const client = new QueryClient()
    client.setQueryData(
      queryKeys.bunkStaff(2025),
      new Map([['Session 2|B-3', [{ personId: '2000001', name: 'Pilar Birdsong' }]]])
    )
    open(client)
    expect(box().textContent).toBe('B-36 of 8 returned (75.0%)')
    expect(box().querySelector('hr')).toBeNull()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(screen.queryByText(/counselors could not be loaded/)).toBeNull()
  })

  it('a failed read says so, keeps the rates, and Try again brings them', async () => {
    user = holder
    fetchWithAuth.mockResolvedValueOnce(Response.json({ detail: 'x' }, { status: 500 }))
    open()
    const line = await screen.findByText(/The counselors could not be loaded\./)
    expect(box().textContent).toBe('B-36 of 8 returned (75.0%)')
    fireEvent.click(within(line).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(box()).toHaveTextContent('StaffPilar Birdsong'))
    expect(screen.queryByText(/could not be loaded/)).toBeNull()
  })

  it('a failed refresh keeps the counselors and says they may be out of date', async () => {
    user = holder
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    open(client)
    await waitFor(() => expect(box()).toHaveTextContent('StaffPilar Birdsong'))
    fetchWithAuth.mockResolvedValueOnce(Response.json({ detail: 'x' }, { status: 500 }))
    await act(() => client.invalidateQueries({ queryKey: queryKeys.bunkStaff(2025) }))
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(box()).toHaveTextContent('StaffPilar Birdsong')
  })
})
