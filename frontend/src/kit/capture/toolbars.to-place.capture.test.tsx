// Commit A for plan 06 (toolbars): Money > To place's lead on the DataTable toolbar after a refused Confirm, and the
// refusal's own line under it (it left the status slot, which cut it: release check 2026-12-23). Harness follows money/ToPlaceTab.test.tsx (only `fetch` is faked).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import { ToPlaceTab } from '../../components/camperships/money/ToPlaceTab'
import { GRANTS } from '../../components/camperships/grants/grantsFixtures'
import { SOURCES } from '../../components/camperships/money/sourcesFixtures'
import { CHEN_EXACT, TO_PLACE } from '../../components/camperships/money/toPlaceFixtures'
import type { ApiAidGrants, ApiAidToPlace } from '../../types/api-types'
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
  usePermissions: () => ({
    hasPermission: (p: string) => ['financial_aid.view', 'financial_aid.casework'].includes(p),
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const CHEN_LINE = 'May 20 · to the household · Camp aid · Quest'
const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const NO_GRANT_LINES: ApiAidGrants = { ...GRANTS, needs_camper: [] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const without = (txn: number): ApiAidToPlace => ({
  ...TO_PLACE,
  groups: TO_PLACE.groups.map((g) => ({
    ...g,
    lines: g.lines.filter((l) => l.transaction_cm_id !== txn),
  })),
})

let reads: ApiAidToPlace[] = []
let answers: Response[] = []
let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  reads = [TO_PLACE]
  answers = []
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const path = String(url)
    if ((init?.method ?? 'GET') === 'GET') {
      if (path.includes('/definitions'))
        return Promise.resolve(json({ surface: 'money-to-place', notes: [] }))
      if (path.includes('/api/financial-aid/grants/')) return Promise.resolve(json(NO_GRANT_LINES))
      if (path.includes('/rules/'))
        return Promise.resolve(json({ detail: 'no approved rules' }, 404))
      if (path.includes('/sources')) return Promise.resolve(json(SOURCES))
      const next = reads.length > 1 ? reads.shift() : reads[0]
      return Promise.resolve(json(next ?? TO_PLACE))
    }
    if (path.endsWith('/preview')) {
      const txn = Number(path.split('/').at(-2))
      const line = TO_PLACE.groups.flatMap((g) => g.lines).find((l) => l.transaction_cm_id === txn)
      const sg = line?.suggestion
      return Promise.resolve(
        json({
          year: 2027,
          transaction_cm_id: txn,
          parts: sg?.parts ?? [],
          would_tick: sg?.would_tick ?? [],
          would_lock: sg?.would_lock ?? 0,
          would_leave: sg?.would_leave ?? [],
          would_not_tick: sg?.would_not_tick ?? [],
        })
      )
    }
    return Promise.resolve(answers.shift() ?? json({}))
  })
})
afterEach(() => fetchSpy.mockRestore())

describe('plan 06 capture: To place toolbar', () => {
  it('to-place-lead-status', async () => {
    reads = [TO_PLACE, without(CHEN_EXACT.transaction_cm_id)]
    answers = [json({ detail: 'line 3000003: line 3000003 is already on a request' }, 422)]
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <ToPlaceTab view={VIEW} householdCmId={null} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await userEvent.click(await screen.findByText(CHEN_LINE, undefined, CAPTURE_WAIT))
    const panel = await screen.findByTestId('to-place-row', undefined, CAPTURE_WAIT)
    await userEvent.click(within(panel).getByRole('button', { name: 'Confirm' }))
    const status = await screen.findByText(
      'Nothing was written: line 3000003: line 3000003 is already on a request',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture(
      'toolbar',
      'to-place-lead-status',
      outer(need(document.querySelector('[data-aid-toolbar]'), 'to place toolbar')) + outer(status)
    )
  })
})
