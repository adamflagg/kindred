// Capture proof for family `state` (07b, commit A): validation modals' all-clear panels and the
// camper-details fallback. Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { stubWindowReportError } from '../../test/test-helpers'
import { expectFixture } from './fixture'
import { stateOuterHtml } from './renderSnapshot'
import { makeImpossibilityReport } from '../../test/impossibilityReport'

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test User' } }),
}))
vi.mock('../../components/CamperDetailsPanel', () => ({
  default: () => {
    throw new Error('Panel exploded')
  },
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import PostValidationResultsModal from '../../components/PostValidationResultsModal'
import PreValidationResultsModal from '../../components/PreValidationResultsModal'
import { CAPTURE_WAIT } from './wait'

const BASE_STATS = {
  total_campers: 30,
  total_bunks: 4,
  total_capacity: 48,
  total_requests: 25,
  campers_with_requests: 18,
  campers_without_requests: 12,
}
const NO_ISSUES = {
  valid: true,
  errors: [],
  warnings: [],
  statistics: BASE_STATS,
  impossibility_report: makeImpossibilityReport({}),
}
const RED_SECTION = {
  ...NO_ISSUES,
  impossibility_report: makeImpossibilityReport({
    total_impossible: 1,
    affected_campers: 1,
    by_reason: {
      cross_session: [
        {
          request_id: 'r1',
          reason_code: 'cross_session',
          reason_message: '',
          request_type: 'bunk_with',
          requester: { cm_id: 500, name: 'Olivia Chen', grade: 6, gender: 'F' },
          requestee: null,
          detail: {},
          bucket: 'material_parent' as const,
        },
      ],
    },
    mp_campers_entirely_impossible: [
      {
        cm_id: 500,
        name: 'Olivia Chen',
        grade: 6,
        gender: 'F',
        reason_codes: ['cross_session'],
        session_cm_id: 1000001,
      },
    ],
  }),
}

let reportError: ReturnType<typeof stubWindowReportError>
beforeEach(() => {
  reportError = stubWindowReportError()
})
afterEach(() => {
  reportError.restore()
})

describe('state capture: validation modals', () => {
  it('PreValidationResultsModal all clear', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={NO_ISSUES}
        sessionLookup={() => 'Session'}
      />
    )
    expectFixture(
      'state',
      'pre-validation-results-modal-all-clear',
      stateOuterHtml(screen.getByText(/No conflicts found\./).parentElement as Element)
    )
  })
  it('PreValidationResultsModal camper fallback', async () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={RED_SECTION}
        sessionLookup={() => 'Session'}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Olivia Chen/ }))
    const el = await screen.findByText(/Couldn.t load camper details/, undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'pre-validation-results-modal-camper-fallback',
      stateOuterHtml(el.parentElement as Element)
    )
  })
  it('PostValidationResultsModal all clear', () => {
    render(
      <PostValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          statistics: {
            total_campers: 50,
            assigned_campers: 50,
            unassigned_campers: 0,
            total_requests: 20,
            satisfied_requests: 18,
            request_satisfaction_rate: 0.9,
            bunks_at_capacity: 4,
            bunks_under_capacity: 0,
            bunks_over_capacity: 0,
            material_parent_requests: 12,
            satisfied_material_parent_requests: 10,
            material_parent_request_satisfaction_rate: 0.83,
            campers_with_unsatisfied_material_parent_requests: 2,
            best_effort_parent_requests: 8,
            satisfied_best_effort_parent_requests: 5,
            best_effort_parent_request_satisfaction_rate: 0.625,
            field_stats: {},
          },
          issues: [],
          validated_at: '2025-06-01T12:00:00Z',
        }}
      />,
      { wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter> }
    )
    expectFixture(
      'state',
      'post-validation-results-modal-all-clear',
      stateOuterHtml(screen.getByText(/No issues detected\./).parentElement as Element)
    )
  })
  it('PostValidationResultsModal camper fallback', async () => {
    render(
      <PostValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          statistics: {
            total_campers: 50,
            assigned_campers: 48,
            unassigned_campers: 2,
            total_requests: 20,
            satisfied_requests: 18,
            request_satisfaction_rate: 0.9,
            bunks_at_capacity: 4,
            bunks_under_capacity: 0,
            bunks_over_capacity: 0,
            material_parent_requests: 0,
            satisfied_material_parent_requests: 0,
            material_parent_request_satisfaction_rate: 0,
            campers_with_unsatisfied_material_parent_requests: 0,
            negative_request_violations_detail: [
              {
                requester_cm_id: '1001',
                target_cm_id: '1002',
                requester_name: 'Emma Johnson',
                target_name: 'Liam Garcia',
                bunk_cm_id: '2001',
                bunk_name: 'Pine 3',
                session_cm_id: '1000001',
                requester_grade: 5,
              },
            ],
            field_stats: {},
          },
          issues: [],
          validated_at: '2025-06-01T12:00:00Z',
        }}
      />,
      { wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter> }
    )
    fireEvent.click(screen.getAllByRole('button', { name: /Emma Johnson/ })[0] as HTMLElement)
    const el = await screen.findByText(/Couldn.t load camper details/, undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'post-validation-results-modal-camper-fallback',
      stateOuterHtml(el.parentElement as Element)
    )
  })
})
