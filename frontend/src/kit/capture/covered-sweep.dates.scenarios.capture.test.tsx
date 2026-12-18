// Kit capture 12c (date): the summer scenario manager's date text in two time zones (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import ScenarioManagementModal from '../../components/ScenarioManagementModal'
import { ScenarioContext } from '../../hooks/useScenario'
import type { Scenario, ScenarioContextType } from '../../hooks/useScenario'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

vi.mock('../../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({
    data: { bunk_assignments: { status: 'success', end_time: '2026-07-02T10:00:00.000Z' } },
  }),
}))
vi.mock('../../hooks/useCurrentYear', async () => {
  const actual = await vi.importActual<object>('../../hooks/useCurrentYear')
  return { ...actual, useYear: () => 2026 }
})
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../hooks/useSessionList', () => ({
  useSessionList: () => ({ data: [], isLoading: false }),
}))
vi.mock('../../components/ScenarioEditModal', () => ({ default: () => null }))
vi.mock('../../components/NewScenarioModal', () => ({ default: () => null }))
vi.mock('../../utils/sessionDisplay', () => ({ getFormattedSessionName: () => 'Session 1' }))

const scenario = (id: string, created: string): Scenario => ({
  id,
  name: `Dorm Cabin Plan ${id}`,
  session_cm_id: 1000001,
  is_active: true,
  description: '',
  created,
  updated: created,
})
const ctx = (): ScenarioContextType => ({
  currentScenario: null,
  isProductionMode: true,
  scenarios: [
    scenario('A', '2026-07-04T07:00:00Z'),
    scenario('B', '2026-07-04T23:30:00Z'),
    scenario('C', '2026-12-31T08:15:00Z'),
  ],
  isLoading: false,
  isMutating: false,
  error: null,
  loadScenarios: vi.fn().mockResolvedValue(undefined),
  createScenario: vi.fn(),
  selectScenario: vi.fn(),
  updateScenario: vi.fn().mockResolvedValue(undefined),
  deleteScenario: vi.fn().mockResolvedValue(undefined),
  clearScenario: vi.fn().mockResolvedValue('Cleared'),
})

describe.each(ZONES)('scenario manager dates in %s', (zone, tag) => {
  useZone(zone)

  it('production line and created dates', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ScenarioContext value={ctx()}>
          <ScenarioManagementModal sessionId={1000001} onClose={vi.fn()} />
        </ScenarioContext>
      </QueryClientProvider>
    )
    const spans = Array.from(document.body.querySelectorAll('p, span')).filter((el) =>
      /^(Synced |Created )/.test(el.textContent ?? '')
    )
    if (spans.length < 4) throw new Error(`expected 4 date lines, saw ${spans.length}`)
    const holder = document.createElement('div')
    spans.forEach((s) => holder.appendChild(s.cloneNode(true)))
    expectFixture('date', `scenario-management-modal-122-${tag}`, normalisedHtml(holder))
  })
})
