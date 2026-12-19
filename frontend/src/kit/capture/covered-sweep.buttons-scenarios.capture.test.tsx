// Kit capture 12d2, commit A (scenario management): the confirm button the modal draws with raw classes today,
// pinned on the UNMIGRATED code. Context follows the modal's own test; fictional throughout.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import ScenarioManagementModal from '../../components/ScenarioManagementModal'
import { ScenarioContext } from '../../hooks/useScenario'
import type { ScenarioContextType } from '../../hooks/useScenario'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../hooks/useSyncStatusAPI', () => ({ useSyncStatusAPI: () => ({ data: undefined }) }))
vi.mock('../../hooks/useCurrentYear', async () => {
  const actual = await vi.importActual<object>('../../hooks/useCurrentYear')
  return { ...actual, useYear: () => 2026 }
})

const ctx: ScenarioContextType = {
  currentScenario: null,
  isProductionMode: true,
  scenarios: [
    {
      id: 'scenario-1',
      name: 'Dorm Cabin Plan A',
      session_cm_id: 1000001,
      is_active: true,
      description: '',
      created: '2026-04-01T00:00:00Z',
      updated: '2026-04-01T00:00:00Z',
    },
  ],
  isLoading: false,
  isMutating: false,
  error: null,
  loadScenarios: vi.fn().mockResolvedValue(undefined),
  createScenario: vi.fn(),
  selectScenario: vi.fn(),
  updateScenario: vi.fn().mockResolvedValue(undefined),
  deleteScenario: vi.fn().mockResolvedValue(undefined),
  clearScenario: vi.fn().mockResolvedValue('Cleared 0 assignments'),
}

describe('button faces, scenario management (12d2, unmigrated)', () => {
  it('scenario-management-modal:345 renders as captured', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>
        <ScenarioContext value={ctx}>{children}</ScenarioContext>
      </QueryClientProvider>
    )
    render(<ScenarioManagementModal sessionId={1000001} onClose={vi.fn()} />, { wrapper })
    fireEvent.click(await screen.findByTitle('Delete scenario', undefined, CAPTURE_WAIT))
    expectFixture(
      'button',
      'scenario-management-modal-345',
      normalisedOuterHtml(await screen.findByRole('button', { name: 'Delete' }, CAPTURE_WAIT))
    )
  })
})
