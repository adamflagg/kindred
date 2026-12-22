// Kit capture 12d2, commit A (validation modals): the button faces the pre- and post-check modals draw with raw
// classes today, pinned on the UNMIGRATED code. Mocks follow the modals' own tests; fictional throughout.
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import PostValidationResultsModal from '../../components/PostValidationResultsModal'
import PreValidationResultsModal from '../../components/PreValidationResultsModal'
import { makeImpossibilityReport } from '../../test/impossibilityReport'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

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
vi.mock('../../components/CamperDetailsPanel', () => ({ default: () => null }))

const postStats = {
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
  field_stats: {
    share_bunk_with: { total: 10, satisfied: 8, satisfaction_rate: 0.8 },
  },
  capacity_by_gender: {
    female: { capacity: 65, assigned: 40 },
    male: { capacity: 85, assigned: 80 },
    other: { capacity: 10, assigned: 12 },
  },
}

function showPost() {
  return render(
    <PostValidationResultsModal
      sessionCmId={1000001}
      isOpen
      onClose={() => undefined}
      results={{ statistics: postStats, validated_at: '2025-06-01T12:00:00Z', issues: [] }}
    />
  )
}

describe('button faces, validation modals (12d2, unmigrated)', () => {
  it('post-validation-results-modal:964 renders as captured', () => {
    showPost()
    expectFixture(
      'button',
      'post-validation-results-modal-964',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Open in popout' }))
    )
  })

  it('post-validation-results-modal:1286 renders as captured', () => {
    showPost()
    expectFixture(
      'button',
      'post-validation-results-modal-1286',
      normalisedOuterHtml(screen.getByText(/details by request source/i).closest('button')!)
    )
  })

  it('pre-validation-results-modal:607 renders as captured', () => {
    const item = {
      request_id: 'r1',
      reason_code: 'grade_compatibility',
      reason_message: 'Emma and Riley Sam span 2 grade levels',
      request_type: 'bunk_with',
      requester: { cm_id: 1, name: 'Emma', grade: 3, gender: 'F' },
      requestee: { cm_id: 2, name: 'Riley Sam', grade: 5, gender: 'F' },
      detail: { gap: 2, max_gap_allowed: 1 },
      bucket: 'material_parent' as const,
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        sessionLookup={() => 'Session'}
        results={{
          valid: true,
          errors: [],
          warnings: [],
          statistics: {
            total_campers: 30,
            total_bunks: 4,
            total_capacity: 48,
            total_requests: 25,
            campers_with_requests: 18,
            campers_without_requests: 12,
          },
          impossibility_report: makeImpossibilityReport({
            total_impossible: 1,
            affected_campers: 2,
            by_reason: { grade_compatibility: [item] },
            flat: [item],
          }),
        }}
      />
    )
    expectFixture(
      'button',
      'pre-validation-results-modal-607',
      normalisedOuterHtml(screen.getByText('Details for nerds').closest('button')!)
    )
  })
})
