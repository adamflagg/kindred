// Commit A for plan 06 (toolbars): Money > Ledger's toolbar label (the classes sit on the inner span), pinned on
// the unmigrated code. Harness follows money/LedgerFamilies.test.tsx (only `fetch` is faked).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import { LEDGER, RULES_2027 } from '../../components/camperships/money/ledgerFixtures'
import { LedgerFamilies } from '../../components/camperships/money/LedgerFamilies'
import { SOURCES_2027 } from '../../components/camperships/money/registryFixtures'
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
  usePermissions: () => ({ hasPermission: (p: string) => p === 'financial_aid.view' }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/camperships/useAidDefinitions', async () => {
  const { ledgerDefinitions } = await import('../../components/camperships/money/ledgerFixtures')
  return { useAidDefinitions: () => ledgerDefinitions() }
})

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-06-03T18:00:00Z'))
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const path = String(url)
    const body = path.includes('/rules/')
      ? RULES_2027
      : path.includes('/sources')
        ? SOURCES_2027
        : LEDGER
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))
  })
})
afterEach(() => {
  fetchSpy.mockRestore()
  vi.useRealTimers()
})

describe('plan 06 capture: ledger toolbar label', () => {
  it('ledger-families-label', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/aid/money/ledger']}>
          <LedgerFamilies
            view={{ year: 2027, asOf: { kind: 'live' } }}
            funds={[
              { key: 'community_fund_a', name: 'Community Fund A', side: 'outside' as const },
              { key: 'own_aid', name: "Camp's own aid", side: 'camp' as const },
            ]}
            programLabels={{ summer: 'Session 2', quest: 'Quest' }}
            programChoices={[
              { value: 'summer', label: 'Session 2' },
              { value: 'quest', label: 'Quest' },
            ]}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const label = await screen.findByText('Source', undefined, CAPTURE_WAIT)
    expectFixture(
      'toolbar',
      'ledger-families-label',
      outer(need(label.parentElement, 'ledger label'))
    )
  })
})
