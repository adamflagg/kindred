// Capture proof for family `state` (07b, commit A): the solver diagnostics modals' camper-details
// fallback. Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { stubWindowReportError } from '../../test/test-helpers'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { makeImpossibilityReport } from '../../test/impossibilityReport'

vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../../components/impossibility/LazyCamperDetailsPanel', () => ({
  LazyCamperDetailsPanel: () => {
    throw new Error('Panel exploded')
  },
}))

import SolverDebugImpossibilityModal from '../../components/SolverDebugImpossibilityModal'
import SolverDiagnosticsModal from '../../components/SolverDiagnosticsModal'
import { CAPTURE_WAIT } from './wait'

beforeEach(() => {})

const FLAT = [
  {
    request_id: 'r1',
    reason_code: 'cross_session',
    reason_message: 'Cross-session request',
    request_type: 'bunk_with',
    requester: { cm_id: 1000003, name: 'Olivia Chen', grade: 4, gender: 'F' },
    requestee: null,
    detail: {},
    bucket: 'material_parent' as const,
  },
]

let reportError: ReturnType<typeof stubWindowReportError>
beforeEach(() => {
  reportError = stubWindowReportError()
})
afterEach(() => {
  reportError.restore()
})

describe('state capture: solver modals', () => {
  it('SolverDiagnosticsModal camper fallback', async () => {
    render(
      <SolverDiagnosticsModal
        isOpen
        onClose={() => {}}
        diagnostics={{
          infeasibilityCause: 'The parent_paramount constraint is causing infeasibility',
          localization: {
            approach: 'singleton',
            candidate_count: 1,
            campers: [{ cm_id: 1000001, name: 'Emma Johnson', grade: 5, gender: 'F' }],
            notes: 'Each listed camper alone restores feasibility.',
          },
          impossibilityReport: makeImpossibilityReport({
            total_impossible: 1,
            affected_campers: 1,
            flat: FLAT,
          }),
        }}
        sessionCmId={1000001}
        year={2026}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Open details for Emma Johnson/i }))
    const el = await screen.findByText(/Couldn.t load camper details/, undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'solver-diagnostics-modal-camper-fallback',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('SolverDebugImpossibilityModal camper fallback', async () => {
    render(
      <SolverDebugImpossibilityModal
        isOpen
        onClose={() => {}}
        report={makeImpossibilityReport({ total_impossible: 1, affected_campers: 1, flat: FLAT })}
        sessionCmId={12}
        year={2026}
      />
    )
    fireEvent.click(
      screen.getAllByRole('button', { name: /Open details for Olivia Chen/i })[0] as HTMLElement
    )
    const el = await screen.findByText(/Couldn.t load camper details/, undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'solver-debug-impossibility-modal-camper-fallback',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
})
