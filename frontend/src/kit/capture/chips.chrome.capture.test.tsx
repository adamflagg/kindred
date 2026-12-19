// Capture proof for family `chip` (03a, commit A): shared chrome chips (optimize menu, upload chip and
// changes dialog, identity cohort badge, view-as switcher).
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import { IdentityPanel } from '../../components/camper/IdentityPanel'
import OptimizeBunksButton from '../../components/OptimizeBunksButton'
import SessionLastUploadChip from '../../components/session/SessionLastUploadChip'
import SessionUploadChangesModal from '../../components/session/SessionUploadChangesModal'
import { ViewAsSwitcher } from '../../components/ViewAsSwitcher'
import { AuthContext } from '../../contexts/AuthContext'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { clearViewAs } from '../../auth/viewAs'
import { cohortsFixture, matchedAttendee } from '../../test/cohortFixtures'
import { createWrapper } from '../../test/testUtils'
import { createMockAuthContext, createMockUser } from '../../test/test-helpers'
import type { Camper } from '../../types/app-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../hooks/session/useLastUploadSummary', () => ({
  useLastUploadSummary: () => ({
    runId: 'run-1',
    finishedAt: '2026-06-01T00:00:00Z',
    global: null,
    session: { total: 5, autoMatched: 3, needReview: 2 },
  }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthLoading: false }),
}))
vi.mock('../../services/sessionUploadChanges', () => ({
  fetchSessionUploadChanges: vi.fn(() =>
    Promise.resolve([
      {
        requester_cm_id: 1000001,
        requester_name: 'Emma Johnson',
        target_name: 'Liam Garcia',
        request_type: 'bunk_with',
        final_status: 'PENDING',
        session_cm_id: 1000002,
      },
      {
        requester_cm_id: 1000001,
        requester_name: 'Emma Johnson',
        target_name: 'Olivia Chen',
        request_type: 'bunk_with',
        final_status: 'RESOLVED',
        session_cm_id: 1000002,
      },
    ])
  ),
  countsFromUploadChangeRows: vi.fn(),
}))
vi.mock('../../hooks/useCamperCohorts', () => ({
  useCamperCohorts: () => ({
    cohorts: cohortsFixture({
      school: {
        label: 'Riverside Elementary',
        count: 1,
        attendees: [matchedAttendee(1000002, 'Liam')],
      },
    }),
    isLoading: false,
  }),
}))
vi.mock('../../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map(), isLoading: false }),
}))
vi.mock('../../hooks/useCohortBunkAssignments', () => ({
  useCohortBunkAssignments: () => ({ bunkByPerson: new Map(), isLoading: false }),
}))
vi.mock('../../hooks/useRoles', () => ({
  useRoles: () => ({
    data: [{ id: 'r1', name: 'Bunking Staff', slug: 'bunking-staff', permissions: [] }],
    isLoading: false,
    error: null,
  }),
}))

const noop = () => {}

describe('chip capture 03a: shared chrome', () => {
  it('OptimizeBunksButton.tsx:354 level menu open with each warmth', () => {
    window.localStorage.clear()
    render(
      <OptimizeBunksButton
        isSolving={false}
        isApplyingResults={false}
        onRunSolver={noop}
        respectLocks={false}
        onRespectLocksChange={noop}
        lockedCount={0}
        unlockedCount={0}
      />
    )
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    expectFixture('chip', 'optimize-bunks-button-menu-open', normalisedHtml(document.body))
  })

  it.each([
    ['quick', 'Quick Check'],
    ['thorough', 'Thorough'],
    ['deep-think', 'Deep Think'],
  ])('OptimizeBunksButton.tsx:354 level %s selected', (key, name) => {
    window.localStorage.clear()
    render(
      <OptimizeBunksButton
        isSolving={false}
        isApplyingResults={false}
        onRunSolver={noop}
        respectLocks={false}
        onRespectLocksChange={noop}
        lockedCount={0}
        unlockedCount={0}
      />
    )
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }))
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    expectFixture('chip', `optimize-bunks-button-${key}-selected`, normalisedHtml(document.body))
  })

  it('SessionLastUploadChip.tsx:33 total with needs review', () => {
    const { container } = render(
      <SessionLastUploadChip sessionCmId={1000002} agSessionCmIds={[]} sessionName="Session 2" />,
      { wrapper: createWrapper() }
    )
    expectFixture('chip', 'session-last-upload-chip', normalisedHtml(container))
  })

  it('SessionUploadChangesModal.tsx:106 review and auto-matched rows', async () => {
    render(
      <SessionUploadChangesModal
        isOpen
        runId="run-1"
        sessionCmIds={[1000002]}
        sessionName="Session 2"
        onClose={noop}
      />,
      { wrapper: createWrapper() }
    )
    await screen.findByText('⚠ needs review', undefined, CAPTURE_WAIT)
    expectFixture('chip', 'session-upload-changes-modal-rows', normalisedHtml(document.body))
  })

  it('IdentityPanel.tsx:263 cohort badge', async () => {
    const camper = {
      id: 'c1',
      cm_id: 1000001,
      first_name: 'Emma',
      last_name: 'Johnson',
      birthdate: '2014-03-05',
      gender: 'F',
      grade: 6,
      school: 'Riverside Elementary',
    } as unknown as Camper
    const Base = createWrapper()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Base>
        <CurrentYearContext.Provider
          value={{
            currentYear: 2026,
            setCurrentYear: noop,
            availableYears: [2026],
            isTransitioning: false,
            isYearReady: true,
          }}
        >
          {children}
        </CurrentYearContext.Provider>
      </Base>
    )
    const { container } = render(
      <IdentityPanel
        camper={camper}
        location={null}
        congregation={null}
        pronouns="she/her"
        defaultExpanded
        cohortContext={{
          personCmId: 1000001,
          sessionCmId: 201,
          year: 2026,
          selfDisplayName: 'Emma',
        }}
      />,
      { wrapper }
    )
    await screen.findByTestId('cohort-badge-school', undefined, CAPTURE_WAIT)
    expectFixture('chip', 'identity-panel-cohort-badge', normalisedHtml(container))
  })

  it('ViewAsSwitcher.tsx:167 menu open as admin', () => {
    window.sessionStorage.clear()
    clearViewAs()
    const ctx = createMockAuthContext({ user: createMockUser({ is_admin: true }) })
    render(
      <AuthContext.Provider value={ctx}>
        <ViewAsSwitcher open onOpenChange={noop} />
      </AuthContext.Provider>
    )
    expectFixture('chip', 'view-as-switcher-menu-open', normalisedHtml(document.body))
  })
})
