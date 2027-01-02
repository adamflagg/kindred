// Capture proof for family `button`/`csv` (12a, commit A): Summer board chrome (scenario modal, solver
// progress, header actions, bunk card, note editor).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import BunkCard from '../../components/BunkCard'
import OptimizeBunksButton from '../../components/OptimizeBunksButton'
import PreValidateRequestsButton from '../../components/PreValidateRequestsButton'
import ScenarioManagementModal from '../../components/ScenarioManagementModal'
import SessionHeader, { type SessionHeaderProps } from '../../components/session/SessionHeader'
import SolverProgressModal from '../../components/SolverProgressModal'
import ValidateBunkingButton from '../../components/ValidateBunkingButton'
import { SubjectNoteEditor } from '../../components/notes/SubjectNoteEditor'
import { useSubjectNoteEditor } from '../../components/notes/useSubjectNoteEditor'
import { ScenarioContext } from '../../hooks/useScenario'
import type { Scenario, ScenarioContextType } from '../../hooks/useScenario'
import { HOUSEHOLD, scopeValue } from '../../test/notesScope'
import type { BunkWithCampers, Camper, Session } from '../../types/app-types'
import { expectFixture } from './fixture'
import { snip } from './snip'

vi.mock('../../hooks/useSyncStatusAPI', () => ({ useSyncStatusAPI: () => ({ data: undefined }) }))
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
vi.mock('@dnd-kit/core', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core')
  return { ...actual, useDroppable: () => ({ setNodeRef: () => {}, isOver: false }) }
})
vi.mock('@dnd-kit/sortable', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/sortable')>('@dnd-kit/sortable')
  return {
    ...actual,
    SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  }
})
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    getCamperLockState: () => 'none',
    getCamperLockGroupColor: () => undefined,
    isDraftMode: false,
  }),
}))
vi.mock('../../hooks', () => ({ useBunkRequestsFromContext: () => ({ data: {} }) }))
vi.mock('../../components/CamperCard', () => ({
  default: ({ camper }: { camper: Camper }) => <div>{camper.name}</div>,
}))
vi.mock('../../components/BunkingLegend', () => ({
  BunkingLegendButton: () => <button>Legend</button>,
}))
vi.mock('../../utils/sessionDisplay', () => ({ getFormattedSessionName: () => 'Session 1' }))

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))
const byText = (text: string, sel = 'button') =>
  q(sel).filter((el) => el.textContent.trim() === text)

const scenario: Scenario = {
  id: 'scenario-1',
  name: 'Dorm Cabin Plan A',
  session_cm_id: 1000001,
  is_active: true,
  description: '',
  created: '2026-04-01T00:00:00Z',
  updated: '2026-04-01T00:00:00Z',
}
const ctx = (): ScenarioContextType => ({
  currentScenario: null,
  isProductionMode: true,
  scenarios: [scenario],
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

describe('button capture 12a: Summer board chrome', () => {
  it('components/ScenarioManagementModal.tsx:182,:297,:304 create button and row icons', () => {
    render(
      <QueryClientProvider client={qc()}>
        <ScenarioContext value={ctx()}>
          <ScenarioManagementModal sessionId={1000001} onClose={vi.fn()} />
        </ScenarioContext>
      </QueryClientProvider>
    )
    expectFixture(
      'button',
      'scenario-management-modal-182',
      snip([...byText('Create New Scenario'), ...q('[data-kit-dialog] button[title]')])
    )
    fireEvent.click(q('button[title="Clear assignments"]')[0]!)
    expectFixture('button', 'scenario-management-modal-343', snip(q('button.bg-card.flex-1')))
  })

  it('components/SolverProgressModal.tsx:521 done button', () => {
    render(
      <SolverProgressModal
        state={{
          isOpen: true,
          phase: 'completed',
          elapsedSeconds: 60,
          timeLimit: 60,
          stats: { satisfied_request_count: 42, total_requests: 50, duration_seconds: 30 },
        }}
        onClose={vi.fn()}
      />
    )
    expectFixture('button', 'solver-progress-modal-521', snip(byText('Done')))
  })

  it('components/OptimizeBunksButton.tsx:286,:298 split main and caret', () => {
    render(
      <OptimizeBunksButton
        isSolving={false}
        isApplyingResults={false}
        onRunSolver={vi.fn()}
        respectLocks={false}
        onRespectLocksChange={vi.fn()}
        lockedCount={0}
        unlockedCount={0}
      />
    )
    expectFixture('button', 'optimize-bunks-button-286', snip(q('button')))
  })

  it('components/PreValidateRequestsButton.tsx:76 and ValidateBunkingButton.tsx:137', () => {
    render(
      <QueryClientProvider client={qc()}>
        <MemoryRouter>
          <ScenarioContext value={ctx()}>
            <PreValidateRequestsButton sessionCmId={1000001} year={2026} onFailed={vi.fn()} />
            <ValidateBunkingButton sessionCmId={1000001} year={2026} onFailed={vi.fn()} />
          </ScenarioContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture('button', 'pre-validate-requests-button-76', snip(byText('Pre-Check')))
    expectFixture('button', 'validate-bunking-button-137', snip(byText('Check Bunking')))
  })

  it('components/session/SessionHeader.tsx:147,:215,:224 clear, manage and compare', () => {
    const session = {
      id: 's1',
      cm_id: 1001,
      name: 'Session 1',
      session_type: 'main',
      start_date: '',
      end_date: '',
      year: 2026,
    } as unknown as Session
    const props: SessionHeaderProps = {
      session,
      allSessions: [session],
      currentYear: 2026,
      isProductionMode: false,
      currentScenario: { id: 'sc1', name: 'Plan A' },
      scenarios: [{ id: 'sc1', name: 'Plan A' }],
      scenarioLoading: false,
      isSolving: false,
      isApplyingResults: false,
      capturedScenarioId: null,
      onSessionChange: vi.fn(),
      onRunSolver: vi.fn(),
      respectLocks: false,
      onRespectLocksChange: vi.fn(),
      onShowClearDialog: vi.fn(),
      onShowNewScenarioModal: vi.fn(),
      onShowScenarioManagement: vi.fn(),
      onSelectScenario: vi.fn(),
      canManage: true,
    }
    render(
      <QueryClientProvider client={qc()}>
        <ScenarioContext value={ctx()}>
          <MemoryRouter>
            <SessionHeader {...props} />
          </MemoryRouter>
        </ScenarioContext>
      </QueryClientProvider>
    )
    expectFixture(
      'button',
      'session-header-147',
      snip([
        ...q('button[title="Clear all bunk assignments"]'),
        ...q('button[title="Manage Scenarios"]'),
        ...q('a[title="Compare scenarios"]'),
      ])
    )
  })

  const bunk = {
    id: 'bunk-pb-1',
    cm_id: 1000901,
    name: 'G-1',
    gender: 'F',
    campers: [
      {
        id: '1000101:1',
        name: 'Emma Johnson',
        person_cm_id: 1000101,
        session_cm_id: 1000001,
        grade: 6,
        gender: 'F',
      },
    ],
    occupancy: 1,
    utilization: 8,
  } as unknown as BunkWithCampers

  it('components/BunkCard.tsx:350,:359,:369,:378 export, swap, graph, lock', () => {
    render(
      <BunkCard
        bunk={bunk}
        defaultCapacity={12}
        onSwapClick={vi.fn()}
        onShowSocialGraph={vi.fn()}
        onToggleLock={vi.fn()}
      />
    )
    expectFixture('csv', 'bunk-card-350', snip(q('button[title="Export bunk to CSV"]')))
    expectFixture(
      'button',
      'bunk-card-359',
      snip([
        ...q('button[aria-label="Swap bunk"]'),
        ...q('button[title="View social network"]'),
        ...q('button[aria-label="Lock cabin"]'),
      ])
    )
  })

  it('components/notes/SubjectNoteEditor.tsx:164,:171 cancel and save', () => {
    function Harness() {
      const scope = scopeValue([], { scenarioName: 'Draft A', scenarioId: '' })
      const model = useSubjectNoteEditor(scope, {
        subject: HOUSEHOLD,
        label: 'Johnson',
        surface: 'popover',
        anchorEl: null,
        scenarioId: '',
      })
      return <SubjectNoteEditor model={model} framed />
    }
    render(<Harness />)
    expectFixture(
      'button',
      'subject-note-editor-164',
      snip([...byText('Cancel'), ...byText('Save')])
    )
  })
})
