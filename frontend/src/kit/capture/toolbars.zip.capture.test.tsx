// Commit A for plan 06 (toolbars): Reports > ZIP codes' Group row, in its refusal chip form and its segmented
// form, pinned on the unmigrated code. Harness follows reports/ZipCodes.test.tsx (only `fetch` is faked).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import { ZIP } from '../../components/camperships/reports/zipFixtures'
import { ZipCodes } from '../../components/camperships/reports/ZipCodes'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => p === 'financial_aid.summary' }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useConfiguredYear: () => 2027,
}))

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const text = String(url)
    if (text.includes('/definitions')) return Promise.resolve(json({ surface: 'x', notes: [] }))
    return Promise.resolve(
      text.includes('group=nonsense')
        ? json({ detail: "'nonsense' is not one of this season's groups" }, 422)
        : json(ZIP)
    )
  })
})
afterEach(() => fetchSpy.mockRestore())

function renderZip(path: string) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <ZipCodes view={VIEW} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('plan 06 capture: ZIP codes group row', () => {
  it('zip-group-top (the refusal chip row)', async () => {
    renderZip('/aid/reports/zip-codes?group=nonsense')
    await screen.findByText('No group “nonsense”', undefined, CAPTURE_WAIT)
    expectFixture(
      'toolbar',
      'zip-group-top',
      outer(need(screen.getByText('Group').parentElement, 'refusal row'))
    )
  })

  it('zip-group-section (the segmented row)', async () => {
    renderZip('/aid/reports/zip-codes')
    await screen.findByRole('table', { name: 'Every camper · Pool A' }, CAPTURE_WAIT)
    expectFixture(
      'toolbar',
      'zip-group-section',
      outer(need(screen.getByText('Group').parentElement, 'section row'))
    )
  })
})
