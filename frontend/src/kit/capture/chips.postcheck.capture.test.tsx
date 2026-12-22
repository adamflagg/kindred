// Capture proof for family `chip` (03a, commit A): the post-check modal's issue badges, cohort pills,
// section counts and source-field satisfaction chips. Mocks follow charts.postvalidation.capture.test.tsx.
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import PostValidationResultsModal from '../../components/PostValidationResultsModal'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

process.env['TZ'] = 'UTC'

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { name: 'Test User' } }) }))
vi.mock('react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/session/1000001/bunking', search: '' }),
  Link: ({ children, ...p }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...p}>{children}</a>
  ),
}))
vi.mock('../../kit/Modal', () => ({
  Modal: ({
    isOpen,
    children,
    header,
    footer,
  }: {
    isOpen: boolean
    children: ReactNode
    header?: ReactNode
    footer?: ReactNode
  }) =>
    isOpen ? (
      <div data-testid="modal">
        {header}
        {children}
        {footer}
      </div>
    ) : null,
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

const stats = {
  total_campers: 50,
  assigned_campers: 48,
  unassigned_campers: 2,
  total_requests: 20,
  satisfied_requests: 18,
  request_satisfaction_rate: 0.9,
  bunks_at_capacity: 4,
  bunks_under_capacity: 0,
  bunks_over_capacity: 1,
  material_parent_requests: 12,
  satisfied_material_parent_requests: 10,
  material_parent_request_satisfaction_rate: 0.83,
  campers_with_unsatisfied_material_parent_requests: 2,
  best_effort_parent_requests: 8,
  satisfied_best_effort_parent_requests: 5,
  best_effort_parent_request_satisfaction_rate: 0.625,
  mp_campers_total: 10,
  mp_campers_with_all_satisfied: 6,
  field_stats: {
    share_bunk_with: { total: 10, satisfied: 9, satisfaction_rate: 0.9 },
    do_not_share_with: { total: 4, satisfied: 2, satisfaction_rate: 0.6 },
    bunking_notes: { total: 6, satisfied: 2, satisfaction_rate: 0.3 },
  },
  capacity_by_gender: {
    female: { capacity: 65, assigned: 40 },
    male: { capacity: 85, assigned: 80 },
    other: { capacity: 10, assigned: 12 },
  },
  mp_campers_entirely_impossible: [
    {
      cm_id: 500,
      name: 'Olivia Chen',
      grade: 6,
      gender: 'F',
      reason_codes: ['cross_session'],
      session_cm_id: 1000001,
      honored_in_plan: false,
      fully_honored: false,
    },
    {
      cm_id: 501,
      name: 'Riley Sam',
      grade: 5,
      gender: 'F',
      reason_codes: ['cross_session'],
      session_cm_id: 1000001,
      honored_in_plan: true,
      fully_honored: false,
      bunk_name: 'G-2',
    },
  ],
  negative_request_violations_detail: [
    {
      requester_cm_id: '502',
      requester_name: 'Samuel Johnson',
      requester_grade: 7,
      session_cm_id: '1000001',
      target_name: 'Noah Garcia',
      bunk_name: 'B-1',
    },
  ],
  priority_unsuccessfuls: [
    {
      requester_cm_id: '503',
      requester_name: 'Liam Garcia',
      requester_grade: 8,
      session_cm_id: '1000001',
      target_name: 'Emma Johnson',
      raw_text: 'bunk with Emma',
    },
  ],
  unsatisfied_material_parent_detail: [
    {
      requester_cm_id: '504',
      requester_name: 'Mia Johnson',
      request_type: 'bunk_with',
      target_name: 'Olivia Chen',
      requester_bunk_name: 'G-3',
    },
  ],
}

const issue = (
  type: string,
  severity: string,
  message: string,
  details?: Record<string, unknown>
) => ({ type, severity, message, ...(details ? { details } : {}) })

const issues = [
  issue('capacity_violation', 'error', 'Bunk B-1 is over capacity (14/12)', { bunk_name: 'B-1' }),
  issue('age_spread_warning', 'warning', 'Bunk G-2 has a wide age spread', { bunk_name: 'G-2' }),
  issue(
    'grade_spread_warning',
    'warning',
    'Bunk B-1 has too many different grades (4 grades, max allowed: 3)',
    {
      bunk_name: 'B-1',
    }
  ),
  issue('unassigned_camper', 'error', 'Emma Johnson (100) is not assigned to any bunk'),
  issue('unassigned_camper', 'error', 'Liam Garcia (101) is not assigned to any bunk'),
  issue(
    'level_regression',
    'warning',
    'Noah Garcia was in Galil last year but is now in Eilat (regression of 1 level)'
  ),
  issue('campers_note', 'info', '3 campers have bunking requests but none were satisfied'),
  issue('no_requests_satisfied', 'info', '2 campers have bunking requests but none were satisfied'),
]

describe('chip capture 03a: post-check modal', () => {
  it('components/PostValidationResultsModal.tsx:481 issues, cohorts, counts and source chips', () => {
    render(
      <PostValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => undefined}
        results={
          {
            statistics: stats,
            validated_at: '2025-06-01T12:00:00Z',
            issues,
          } as never
        }
        impossibilityReport={
          {
            total_impossible: 1,
            affected_campers: 1,
            by_reason: {},
            flat: [
              {
                request_id: 'r9',
                reason_code: 'target_not_in_solver',
                reason_message: '',
                request_type: 'bunk_with',
                requester: { cm_id: 505, name: 'Olivia Chen', grade: 4, gender: 'F' },
                requestee: null,
                detail: { requester_session: 1000001 },
                bucket: 'material_parent',
              },
            ],
          } as never
        }
      />
    )
    fireEvent.click(screen.getByText('Details by request source'))
    expectFixture('chip', 'post-validation-results-modal-full', normalisedHtml(document.body))
  })
})
