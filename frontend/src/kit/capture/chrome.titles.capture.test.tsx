// Commit A for plan 10 (page chrome): the My Account title card, the Geographic title and the summer
// session header, pinned on the unmigrated User, GeoAnalysis and SessionHeader. Mocks follow
// components/User.test.tsx, pages/metrics/registration/GeoAnalysis.test.tsx and
// components/session/SessionHeader.test.tsx.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import type { Session } from '../../types/app-types'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: { files: { getURL: vi.fn().mockReturnValue('') } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      name: 'Emma Johnson',
      email: 'emma@example.com',
      avatar: '',
      last_login: '2026-03-17 10:30:00.000Z',
    },
    isLoading: false,
    isAuthenticated: true,
    isBypassMode: false,
    logout: vi.fn(),
    error: null,
  }),
}))

const emptyGeo = { year: 2026, by_city: [], by_school: [], by_synagogue: [] }
vi.mock('../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: () => ({
    primary: {
      data: emptyGeo,
      isLoading: false,
      error: null,
      isPlaceholderData: false,
      refetch: vi.fn(),
    },
    comparison: { data: undefined, isPlaceholderData: false },
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026 }),
}))
vi.mock('../../hooks/useGeoOverrideCoords', () => ({
  useGeoOverrideCoords: () => ({ data: undefined }),
}))
vi.mock('../../hooks/usePickedParts', () => ({ usePickedParts: () => null }))
vi.mock('../../hooks/useDrilldown', () => ({
  useDrilldown: () => ({ setFilter: vi.fn(), DrilldownModal: () => null }),
}))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: null,
    isComparing: false,
    durationParam: undefined,
    filterOptions: {},
  }),
}))
vi.mock('../../components/metrics/geo', () => ({
  GeoMap: () => null,
  GeoSummaryCards: () => null,
  GeoDetailList: () => null,
  GeoLayerToggles: () => null,
  GeoComparisonDetailList: () => null,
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

const { default: User } = await import('../../components/User')
const { default: GeoAnalysis } = await import('../../pages/metrics/registration/GeoAnalysis')
const { default: SessionHeader } = await import('../../components/session/SessionHeader')

const SESSION = {
  id: 's1',
  cm_id: 1001,
  name: 'Session 1',
  session_type: 'main',
  start_date: '',
  end_date: '',
  year: 2026,
} as unknown as Session

function header(canManage: boolean) {
  return (
    <MemoryRouter>
      <SessionHeader
        session={SESSION}
        allSessions={[SESSION]}
        currentYear={2026}
        isProductionMode={false}
        currentScenario={{ id: 'sc1', name: 'Draft A' }}
        scenarios={[{ id: 'sc1', name: 'Draft A' }]}
        scenarioLoading={false}
        isSolving={false}
        isApplyingResults={false}
        capturedScenarioId={null}
        onSessionChange={vi.fn()}
        onRunSolver={vi.fn()}
        respectLocks={false}
        onRespectLocksChange={vi.fn()}
        onShowClearDialog={vi.fn()}
        onShowNewScenarioModal={vi.fn()}
        onShowScenarioManagement={vi.fn()}
        onSelectScenario={vi.fn()}
        canManage={canManage}
      />
    </MemoryRouter>
  )
}

function anchor(el: Element | null | undefined): string {
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

describe('plan 10 capture: titles and session head', () => {
  it('account-title', () => {
    const view = render(
      <MemoryRouter>
        <User />
      </MemoryRouter>
    )
    expectFixture(
      'page-head',
      'account-title',
      anchor(view.container.querySelector('h1')?.parentElement)
    )
  })

  it('geo-title', () => {
    const view = render(<GeoAnalysis />)
    expectFixture(
      'page-head',
      'geo-title',
      anchor(view.container.querySelector('h1')?.parentElement)
    )
  })

  it('session-head-summer-manage', () => {
    const view = render(header(true))
    expectFixture(
      'page-head',
      'session-head-summer-manage',
      anchor(view.container.firstElementChild)
    )
  })

  it('session-head-summer-view', () => {
    const view = render(header(false))
    expectFixture('page-head', 'session-head-summer-view', anchor(view.container.firstElementChild))
  })
})
