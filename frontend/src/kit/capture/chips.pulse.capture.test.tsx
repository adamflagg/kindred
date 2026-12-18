// Capture proof for family `chip` (03a, commit A): the animate-pulse status dots. Mocks follow
// components/session/SessionHeader.test.tsx.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import SolverProgressModal from '../../components/SolverProgressModal'
import SessionHeader, { type SessionHeaderProps } from '../../components/session/SessionHeader'
import type { Session } from '../../types/app-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

vi.mock('../../components/PreValidateRequestsButton', () => ({
  default: () => <button>Pre-check</button>,
}))
vi.mock('../../components/ValidateBunkingButton', () => ({
  default: () => <button>Validate Bunking</button>,
}))
vi.mock('../../components/BunkingLegend', () => ({
  BunkingLegendButton: () => <button>Legend</button>,
}))
vi.mock('../../components/ModeBadge', () => ({
  default: ({ isProductionMode }: { isProductionMode: boolean }) => (
    <span>{isProductionMode ? 'CM' : 'Draft'}</span>
  ),
}))
vi.mock('../../components/OptimizeBunksButton', () => ({
  default: () => <button>Optimize Bunks</button>,
}))
vi.mock('../../utils/sessionDisplay', () => ({
  getFormattedSessionName: () => 'Session 1',
}))
vi.mock('../../utils/sessionUtils', () => ({
  sessionNameToUrl: (n: string) => n.toLowerCase().replace(/\s+/g, '-'),
  sortSessionsByDate: (s: unknown[]) => s,
  filterSelectableSessions: (s: unknown[]) => s,
}))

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
  currentScenario: { id: 'sc1', name: 'Draft A' },
  scenarios: [{ id: 'sc1', name: 'Draft A' }],
  scenarioLoading: false,
  isSolving: true,
  isApplyingResults: false,
  capturedScenarioId: 'sc1',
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

describe('chip capture 03a: pulse dots', () => {
  it('SessionHeader.tsx:165 scenario pulse while solving', () => {
    const { container } = render(
      <MemoryRouter>
        <SessionHeader {...props} />
      </MemoryRouter>
    )
    expectFixture('chip', 'session-header-pulse-solving', normalisedHtml(container))
  })

  it('SolverProgressModal.tsx:364 optimizing phase', () => {
    render(
      <SolverProgressModal
        state={{ isOpen: true, phase: 'optimizing', elapsedSeconds: 12, timeLimit: 60 }}
        onClose={() => {}}
      />
    )
    expectFixture('chip', 'solver-progress-modal-optimizing', normalisedHtml(document.body))
  })
})
