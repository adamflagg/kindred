// Kit capture 02b (cards): shared chrome and landing surfaces: the sign-in card, the board's session
// header bar and the program cards. Mocks follow SessionHeader.test.tsx, ProgramLandingPage.test.tsx
// and states.chrome.capture.test.tsx; data is fictional.
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import SessionHeader from '../../components/session/SessionHeader'
import type { SessionHeaderProps } from '../../components/session/SessionHeader'
import { ProgramProvider } from '../../contexts/ProgramContext'
import LoginPage from '../../pages/LoginPage'
import ProgramLandingPage from '../../pages/ProgramLandingPage'
import { renderCapture } from '../../test/captureStateHarness'
import type { Session } from '../../types/app-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ getFullList: () => new Promise(() => {}) }),
    authStore: { isValid: true, model: { id: 'user-1' }, onChange: vi.fn() },
  },
  getAuthMethods: () => new Promise(() => {}),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => false }),
}))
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

const headerProps: SessionHeaderProps = {
  session,
  allSessions: [session],
  currentYear: 2026,
  isProductionMode: false,
  currentScenario: { id: 'sc1', name: 'Draft A' },
  scenarios: [{ id: 'sc1', name: 'Draft A' }],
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

describe('card surfaces: shared chrome', () => {
  it('card-login-page', () => {
    const { container } = renderCapture(<LoginPage />)
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('sign-in card not found')
    expectFixture('card', 'login-page-135', normalisedOuterHtml(card))
  })

  it('card-session-header', () => {
    const { container } = render(
      <MemoryRouter>
        <SessionHeader {...headerProps} />
      </MemoryRouter>
    )
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('session header card not found')
    expectFixture('card', 'session-header-107', normalisedOuterHtml(card))
  })

  it('card-program-landing-page', () => {
    render(
      <ProgramProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<ProgramLandingPage />} />
          </Routes>
        </MemoryRouter>
      </ProgramProvider>
    )
    const cards = ['Summer Bunking', 'Weekend Housing', 'Camp Analytics'].map((name) => {
      const card = screen
        .getByRole('button', { name: new RegExp(name) })
        .querySelector('[data-glow-card]')
      if (!card) throw new Error(`${name} card not found`)
      return normalisedOuterHtml(card)
    })
    expectFixture('card', 'program-landing-page-120', cards.join('\n'))
  })
})
