// Capture proof for family `chip` (03a, commit A, review follow-up): the five solver-drawer
// breakdown chips and the expanded ParsedRequestsPanel details (reciprocal flag, source badges
// inside RequestDetails), pinned on the unmigrated code.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { ParsedRequestsPanel } from '../../components/camper/ParsedRequestsPanel'
import type { SolverRun } from '../../hooks/useSolverRuns'
import { DrillDownDrawer } from '../../pages/summer/SolverDebugPage/DrillDownDrawer'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

// The fixtures show local times (written under America/Los_Angeles); pin the zone so a UTC
// runner, or a worker another capture file left on UTC, renders the same words.
process.env['TZ'] = 'America/Los_Angeles'

vi.mock('../../components/CamperDetailsPanel', () => ({
  default: () => <div />,
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

describe('chip capture 03a: debug rows', () => {
  it('DrillDownDrawer.tsx:191-279 all five breakdown chips', () => {
    const run = {
      id: 'a',
      run_id: 'run_abc',
      status: 'success',
      created: '2026-05-08T10:14:00Z',
      stats: {
        status: 'OPTIMAL',
        walltime_seconds: 23.1,
        num_branches: 3210,
        num_conflicts: 147,
        model_num_variables: 14801,
        model_num_constraints: 46719,
        constraint_type_breakdown: { bool_and: 12403, bool_or: 96, linear: 33890 },
        solution_info: 'feasibility_jump_search worker 3',
        objective_value: 12847,
        soft_constraints_by_module: { must_satisfy: 83, grade_ratio: 420, age_spread: 17 },
        soft_constraint_penalty_by_module: { must_satisfy: 1600, grade_ratio: 30000 },
        request_density_histogram_by_bucket: {
          material_parent: { 1: 142, 2: 38 },
          immaterial_parent: { 1: 12 },
          staff: {},
        },
        request_validation: {
          total_requests: 240,
          possible_requests: 236,
          impossible_requests: 4,
          affected_campers: 3,
          impossible_by_reason: {
            material_parent: { target_not_in_solver: 2, cross_session: 1 },
            immaterial_parent: {},
            staff: { malformed: 1 },
          },
        },
      },
      details: {
        git_sha: '8c9d2e7',
        source_label: '2 · CM',
        sweep_label: 'post-cleanup',
        config_snapshot: { 'constraint.grade_spread.max': '2' },
      },
    } as unknown as SolverRun
    render(<DrillDownDrawer run={run} onClose={vi.fn()} />)
    expectFixture('chip', 'drill-down-drawer-breakdown-chips', normalisedHtml(document.body))
  })

  it('ParsedRequestsPanel.tsx:212,:332 expanded details: every source field, reciprocal true and false', () => {
    const request = (overrides: Record<string, unknown>) =>
      ({
        id: 'req-1',
        requester_id: 1000001,
        requestee_id: 1000002,
        request_type: 'bunk_with',
        status: 'resolved',
        requestedPersonName: 'Liam Garcia',
        original_text: 'bunk with Liam Garcia',
        confidence_score: 0.9,
        source_field: 'share_bunk_with',
        session_id: 1000001,
        year: 2026,
        is_reciprocal: false,
        keywords_found: ['bunk with'],
        ai_reasoning: { reasoning: 'Named camper' },
        ...overrides,
      }) as never
    const requests = [
      request({ is_reciprocal: true, source_field: 'bunk_request_form' }),
      request({ id: 'req-2', source_field: 'socialize_with' }),
      request({ id: 'req-3', source_field: 'bunking_notes', is_reciprocal: true }),
      request({ id: 'req-4', source_field: 'internal_notes' }),
      request({ id: 'req-5', source_field: 'staff_not_bunk_with' }),
      request({ id: 'req-6', source_field: 'mystery_field' }),
    ]
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <ParsedRequestsPanel requests={requests} />
      </QueryClientProvider>
    )
    fireEvent.click(screen.getByText('Parsed Bunk Requests'))
    for (const label of screen.getAllByText('Bunk With')) {
      fireEvent.click(label.closest('button')!)
    }
    expectFixture('chip', 'parsed-requests-panel-expanded-details', normalisedHtml(container))
  })
})
