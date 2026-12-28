// Kit capture 09a (checkbox): Money > Funders' Show archived box.
// Harness follows toolbars.funders.capture.test.tsx and money/FundersTab.test.tsx (only `fetch` is faked).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import { FundersTab } from '../../components/camperships/money/FundersTab'
import { FUNDS_2027, LINES } from '../../components/camperships/money/fundsFixtures'
import { RULES_2027 } from '../../components/camperships/money/ledgerFixtures'
import { FUNDING_SOURCES_2027 } from '../../components/camperships/money/registryFixtures'
import type { ApiAidFunds, ApiAidSources } from '../../types/api-types'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'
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
let currentSeason = 2027
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => currentSeason,
  useConfiguredYear: () => currentSeason,
}))
// The camp's name comes from branding, never from code: a fictional one here.
vi.mock('../../config/branding', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../config/branding')>()),
  getCampNameShort: () => 'Camp Alder',
}))
vi.mock('../../components/camperships/shell/AidDefinitionNotes', () => ({
  AidDefinitionNotes: ({ surface }: { surface: string }) => <p>{`Notes for ${surface}`}</p>,
}))

const FINANCE = [
  'financial_aid.view',
  'financial_aid.casework',
  'financial_aid.rules',
  'financial_aid.grantors',
]
const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const BASE = '/api/financial-aid'

let sourcesRead: ApiAidSources = { year: 2027, sources: [...LINES] }
let fundsRead: ApiAidFunds = FUNDS_2027
/** Each write's answer in turn; an Error is a dropped connection (fetch rejects). */
let answers: Array<Response | Error> = []
/** The registry's notes for Money › Funders; none unless a test sets them. */
let definitionNotes: ReadonlyArray<Record<string, unknown>> = []
/** A read made to fail (500) or never answer, by route. */
let failing: 'sources' | 'funding' | null = null
let hanging: 'sources' | 'funding' | null = null
let fetchSpy: MockInstance<typeof fetch>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  granted = FINANCE
  currentSeason = 2027
  sourcesRead = { year: 2027, sources: [...LINES] }
  fundsRead = FUNDS_2027
  answers = []
  definitionNotes = []
  failing = null
  hanging = null
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const path = String(url)
    const method = init?.method ?? 'GET'
    if (method !== 'GET') {
      const queued = answers.shift()
      if (queued instanceof Error) return Promise.reject(queued)
      return Promise.resolve(queued ?? json({}))
    }
    if (path.startsWith(`${BASE}/funds`)) return Promise.resolve(json(fundsRead))
    if (path.includes('/funding-sources')) {
      if (hanging === 'funding') return new Promise<Response>(() => undefined)
      if (failing === 'funding') return Promise.resolve(json({ detail: 'down' }, 500))
      return Promise.resolve(json(FUNDING_SOURCES_2027))
    }
    if (path.includes('/definitions')) {
      return Promise.resolve(json({ surface: 'money-sources', notes: definitionNotes }))
    }
    if (path.includes('/rules/')) return Promise.resolve(json(RULES_2027))
    if (hanging === 'sources') return new Promise<Response>(() => undefined)
    if (failing === 'sources') return Promise.resolve(json({ detail: 'down' }, 500))
    return Promise.resolve(json(sourcesRead))
  })
})
afterEach(() => fetchSpy.mockRestore())

function renderTab(path = '/aid/money/funders') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FundersTab view={VIEW} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('checkbox capture: Funders', () => {
  it('FundersTab.editor', async () => {
    const { container } = renderTab()
    await screen.findByText('New line X', undefined, CAPTURE_WAIT)
    expectFixture('checkbox', 'funders-tab-editor', boxSites(container))
  })
})
