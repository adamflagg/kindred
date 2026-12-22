// Kit capture 11 (charts, legends): the post-check modal's per-gender capacity bars. Fixtures generated on
// the unmigrated code (commit A). The grade-ratio bar and its count dots (GradeRatioBar, reached only through
// IssueItem) are not captured: grade_ratio_warning is a bunk-level type, so IssueGroup never receives it and
// the markup cannot render from the app. See the plan-11 report.
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import PostValidationResultsModal from '../../components/PostValidationResultsModal'
import { normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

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
  capacity_by_gender: {
    female: { capacity: 65, assigned: 40 },
    male: { capacity: 85, assigned: 80 },
    other: { capacity: 10, assigned: 12 },
  },
}

function show() {
  return render(
    <PostValidationResultsModal
      sessionCmId={1000001}
      isOpen
      onClose={() => undefined}
      results={{
        statistics: stats,
        validated_at: '2025-06-01T12:00:00Z',
        issues: [
          {
            type: 'grade_ratio_warning',
            severity: 'warning',
            message: 'Bunk Pine 3 has 60.0% of campers from grade 7 (exceeds 50% limit)',
            details: {
              bunk_name: 'Pine 3',
              total: 15,
              all_grades: { '7': 9, '6': 3, '5': 1, '8': 1, '4': 1 },
            },
          },
        ],
      }}
    />
  )
}

describe('chart capture: post-check modal bars', () => {
  it('post-validation-capacity', () => {
    const { getByText } = show()
    const rows = getByText('Capacity by gender').parentElement!.parentElement!.nextElementSibling!
    expectFixture('chart', 'post-validation-capacity', normalisedOuterHtml(rows))
  })
})
