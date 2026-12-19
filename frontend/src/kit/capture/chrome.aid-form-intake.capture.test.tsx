// Commit A for plan 10 (page chrome): the Form intake band, pinned on the unmigrated
// AidFormIntakePage. Mocks follow pages/camperships/AidFormIntakePage.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
  vi,
  type MockInstance,
} from 'vitest'

import { SESSIONS, formsRead } from '../../components/camperships/intake/intakeFixtures'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => ['financial_aid.view', 'financial_aid.casework'].includes(p),
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/camperships/useAidProgramNames', () => ({
  useAidProgramNames: () => ({ summer: 'At Camp', twr: 'Teen Programs', tbm: 'TBM' }),
  useAidProgramPool: () => () => null,
}))

const { default: AidFormIntakePage } = await import('../../pages/camperships/AidFormIntakePage')

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-10T18:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

let fetchSpy: MockInstance<typeof fetch>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const path = String(url)
    if (path.includes('/intake/2027/forms')) return Promise.resolve(json(formsRead()))
    if (path.includes('/intake/2027/unlisted'))
      return Promise.resolve(json({ year: 2027, rows: [], sessions: SESSIONS }))
    if (path.includes('/definitions')) return Promise.resolve(json({ surface: 's', notes: [] }))
    return Promise.resolve(json({ detail: 'not here' }, 404))
  })
})
afterEach(() => fetchSpy.mockRestore())

describe('plan 10 capture: form intake band', () => {
  it('form-intake-band', async () => {
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/aid/requests/intake?year=2027']}>
          <Routes>
            <Route path="/aid/requests/intake" element={<AidFormIntakePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    await screen.findByText('Emma Johnson', undefined, CAPTURE_WAIT)
    const el = view.container.querySelector('h1')?.closest('.rounded-xl')
    if (!el) throw new Error('no anchor')
    expectFixture('page-head', 'form-intake-band', normalisedOuterHtml(el))
  })
})
