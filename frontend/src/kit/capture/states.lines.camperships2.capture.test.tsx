// Capture proof for family `state` (07b, commit A): camperships To place and Development lines.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import {
  DEVELOPMENT,
  DEVELOPMENT_LIVE,
} from '../../components/camperships/reports/developmentFixtures'
import { GRANTS } from '../../components/camperships/grants/grantsFixtures'
import { SOURCES } from '../../components/camperships/money/sourcesFixtures'
import { TO_PLACE_SKIPPED } from '../../components/camperships/money/toPlaceFixtures'
import { expectFixture } from './fixture'
import { stateOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => true,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useConfiguredYear: () => 2027,
}))

import { DevelopmentReport } from '../../components/camperships/reports/DevelopmentReport'
import { ToPlaceTab } from '../../components/camperships/money/ToPlaceTab'
import { CAPTURE_WAIT } from './wait'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const path = String(url)
    if (path.includes('/definitions')) return Promise.resolve(json({ detail: 'down' }, 500))
    if (path.includes('/api/financial-aid/grants/'))
      return Promise.resolve(json({ ...GRANTS, needs_camper: [] }))
    if (path.includes('/rules/')) return Promise.resolve(json({ detail: 'none' }, 404))
    if (path.includes('/sources')) return Promise.resolve(json(SOURCES))
    if (path.includes('column=')) return Promise.resolve(json(DEVELOPMENT))
    if (path.includes('/to-place')) return Promise.resolve(json(TO_PLACE_SKIPPED))
    return Promise.resolve(json(DEVELOPMENT_LIVE))
  })
})
afterEach(() => fetchSpy.mockRestore())

function tree(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('state capture: camperships report lines', () => {
  it('ToPlaceTab nothing to place', async () => {
    tree(<ToPlaceTab view={VIEW} />)
    const el = await screen.findByText(/Nothing to place:/, undefined, CAPTURE_WAIT)
    expectFixture('state', 'to-place-tab-nothing-to-place', stateOuterHtml(el))
  })
  it('DevelopmentReport definitions failed', async () => {
    tree(<DevelopmentReport view={VIEW} />)
    const el = await screen.findByText(
      /The definitions for these figures couldn.t load\./,
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'development-report-definitions-failed', stateOuterHtml(el))
  })
})
