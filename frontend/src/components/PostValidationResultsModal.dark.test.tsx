// Check Bunking in dark mode, in its own window and over the board (release check, 2026-12-26): its cards kept their light
// colours, so the words and the labels on them could not be read.
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { unpairedLight } from '../test/unpairedLight'
import { PostCheckContents } from './PostValidationResultsModal'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test User' } }),
}))
vi.mock('react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/session/2/post-check' }),
}))
vi.mock('../providers/BunkRequestProvider', () => ({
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
  placed_by_area: {
    girls: { placed: 40, enrolled: 65 },
    boys: { placed: 85, enrolled: 85 },
    all_gender: { placed: 9, enrolled: 10 },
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

const impossible = {
  total_impossible: 1,
  affected_campers: 1,
  by_reason: { cross_session: [{ request_id: 'r9' }] },
  flat: [],
}

function show(rate: number, report: unknown = impossible) {
  const { container } = render(
    <PostCheckContents
      sessionCmId={1000001}
      sessionName="Session 2"
      year={2026}
      results={
        {
          statistics: { ...stats, material_parent_request_satisfaction_rate: rate },
          validated_at: '2025-06-01T12:00:00Z',
          issues,
        } as never
      }
      {...(report !== null && { impossibilityReport: report as never })}
      preCheckError={report === null}
      hideCloseButton
    />
  )
  fireEvent.click(screen.getByText('Details by request source'))
  return container
}

describe('Check Bunking in dark mode', () => {
  it.each([0.9, 0.7, 0.3])('gives every card, word and label a dark colour (rate %s)', (rate) => {
    const container = show(rate)
    for (const heading of [
      'Families to contact',
      'Impossible by reason',
      'Placed by gender',
      'Cabins to review',
      'Other issues',
    ])
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument()
    expect(unpairedLight(container)).toEqual([])
  })

  it('gives the line about a missing Pre-Check a dark colour', () => {
    const container = show(0.9, null)
    expect(screen.getByText(/Pre-check unavailable/)).toBeInTheDocument()
    expect(unpairedLight(container)).toEqual([])
  })
})
