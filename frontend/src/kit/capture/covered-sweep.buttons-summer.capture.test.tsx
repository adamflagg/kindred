// Kit capture 12d2, commit A (Summer, top-level components): the button faces these components draw with raw
// classes today, pinned on the UNMIGRATED code. Mocks follow each component's own test; fictional throughout.
import { describe, it, vi } from 'vitest'

import CsvPipelineIndicator from '../../components/CsvPipelineIndicator'
import { CamperCohortsSection } from '../../components/CamperCohortsSection'
import NewScenarioModal from '../../components/NewScenarioModal'
import ScenarioEditModal from '../../components/ScenarioEditModal'
import { cohortEntry as entry, cohortsFixture as cohorts } from '../../test/cohortFixtures'
import { render, screen } from '../../test/testUtils'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn() } }))
vi.mock('../../hooks/useCsvPipelineStatus', () => ({
  useCsvPipelineStatus: () => ({
    data: {
      phase: 'done',
      runId: 'r1',
      finishedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      counts: { total: 28, autoMatched: 22, needReview: 6 },
    },
    isLoading: false,
    isError: false,
  }),
}))
vi.mock('../../hooks/useCamperCohorts', () => ({
  useCamperCohorts: () => ({
    cohorts: cohorts({ school: entry('Riverside Elementary', 4) }),
    isLoading: false,
  }),
}))
vi.mock('../../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map(), isLoading: false }),
}))
vi.mock('../../hooks/useScenario', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useScenario')>()
  return {
    ...actual,
    useScenario: () => ({
      currentScenario: null,
      isProductionMode: true,
      scenarios: [],
      isLoading: false,
      isMutating: false,
      error: null,
      loadScenarios: vi.fn(),
      createScenario: vi.fn(),
      selectScenario: vi.fn(),
      updateScenario: vi.fn(),
      deleteScenario: vi.fn(),
      clearScenario: vi.fn(),
    }),
  }
})
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))

describe('button faces, Summer top-level components (12d2, unmigrated)', () => {
  it('csv-pipeline-indicator:100 renders as captured', () => {
    render(<CsvPipelineIndicator />)
    expectFixture(
      'button',
      'csv-pipeline-indicator-100',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Dismiss' }))
    )
  })

  it('camper-cohorts-section:92 renders as captured', () => {
    render(
      <CamperCohortsSection
        personCmId={1000001}
        sessionCmId={201}
        year={2025}
        selfDisplayName="Emma"
      />
    )
    expectFixture(
      'button',
      'camper-cohorts-section-92',
      normalisedOuterHtml(screen.getByTestId('cohort-row'))
    )
  })

  it('new-scenario-modal:253 renders as captured', () => {
    render(<NewScenarioModal sessionId={1000001} onClose={vi.fn()} onScenarioCreated={vi.fn()} />)
    expectFixture(
      'button',
      'new-scenario-modal-253',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Cancel' }))
    )
  })

  it('scenario-edit-modal:147 renders as captured', () => {
    render(
      <ScenarioEditModal
        scenario={{ id: 'scenario-a', name: 'Plan A', description: 'first' }}
        onClose={vi.fn()}
        onSave={vi.fn()}
        isOpen={true}
        nonce={1}
      />
    )
    expectFixture(
      'button',
      'scenario-edit-modal-147',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Cancel' }))
    )
  })
})
