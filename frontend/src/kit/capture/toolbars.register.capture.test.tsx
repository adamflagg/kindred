// Commit A for plan 06 (toolbars): Grants > Register's status span after a recorded commitment, pinned on the
// unmigrated code. Harness follows grants/RegisterTab.test.tsx (only `fetch` is faked).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { GRANTS } from '../../components/camperships/grants/grantsFixtures'
import { RegisterTab } from '../../components/camperships/grants/RegisterTab'
import { GRID_ROWS } from '../../components/camperships/requests/gridFixtures'
import type { ApiAidGrantors, ApiAidGrants } from '../../types/api-types'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
let granted: string[] = []
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
vi.mock('../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))
let shownYear = 2027
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => shownYear }))

const REGISTRAR = ['financial_aid.view', 'financial_aid.casework']
const VIEW = { year: 2027, asOf: { kind: 'live' } as const }

let fetchSpy: MockInstance<typeof fetch>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const writes = () =>
  fetchSpy.mock.calls
    .map(([url, init]) => ({ url: String(url), method: init?.method ?? 'GET', body: init?.body }))
    .filter((call) => call.method !== 'GET')

const grantor = (key: string, name: string, retiredAt = '') => ({
  key,
  name,
  pays_after_camp_aid: false,
  retired_at: retiredAt,
  descriptions: [],
})
const GRANTORS: ApiAidGrantors = {
  grantors: [
    grantor('grantor_a', 'Grantor A'),
    grantor('grantor_c', 'Grantor C'),
    grantor('grantor_f', 'Grantor F', '2027-03-01 10:00:00.000Z'),
  ],
}
/** The stored-fields reads (`?offsets=false`) in order: the edit's open, then its check before sending. */
let storedReads: ApiAidGrants[] = []
/** What the live read serves. */
let served: ApiAidGrants = GRANTS

beforeEach(() => {
  granted = REGISTRAR
  shownYear = 2027
  storedReads = []
  served = GRANTS
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-20T18:00:00Z'))
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const path = String(url)
    if ((init?.method ?? 'GET') !== 'GET') return Promise.resolve(json({}))
    if (path.includes('offsets=false')) {
      const next = storedReads.length > 1 ? storedReads.shift() : storedReads[0]
      return Promise.resolve(json(next ?? GRANTS))
    }
    if (path.startsWith(`/api/financial-aid/grants/${shownYear}`))
      return Promise.resolve(json(served))
    if (path.startsWith('/api/financial-aid/grantors')) return Promise.resolve(json(GRANTORS))
    if (path.startsWith('/api/financial-aid/decisions/2027/grid')) {
      return Promise.resolve(
        json({ year: 2027, rules_version: 3, rows: GRID_ROWS, ticked_season: true })
      )
    }
    // No rules yet: program keys are spelled out.
    return Promise.resolve(json({ detail: 'no approved rules' }, 404))
  })
})
afterEach(() => {
  fetchSpy.mockRestore()
  vi.useRealTimers()
})

function Where() {
  const { search } = useLocation()
  return <div data-testid="where">{search}</div>
}

function renderTab(path = '/aid/grants/register') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <RegisterTab view={VIEW} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('plan 06 capture: Register toolbar status', () => {
  it('register-status', async () => {
    renderTab()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record a Commitment…' }, CAPTURE_WAIT)
    )
    const form = screen.getByTestId('commitment-form')
    await userEvent.click(within(form).getByRole('button', { name: 'Grantor: — pick —' }))
    await screen.findByRole('option', { name: 'Grantor C' }, CAPTURE_WAIT)
    await userEvent.click(screen.getByRole('option', { name: 'Grantor C' }))
    await userEvent.click(within(form).getByRole('button', { name: 'Camper: — pick —' }))
    await userEvent.click(
      await screen.findByRole(
        'option',
        { name: 'Riley Sam · Session 1 · The Sam Family' },
        CAPTURE_WAIT
      )
    )
    await userEvent.type(within(form).getByRole('textbox', { name: 'Amount' }), '6200')
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes()).toHaveLength(1), CAPTURE_WAIT)
    const status = await screen.findByText(
      '✓ Commitment recorded · counts for the calculator from now',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('toolbar', 'register-status', outer(need(status, 'register status span')))
  })
})
