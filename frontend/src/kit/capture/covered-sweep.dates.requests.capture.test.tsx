// Kit capture 12c (date): the request surfaces' date text (review panel, split modal, parsed panel,
// post-check footer) in two time zones (commit A). Their text uses the viewer's locale, so the zone
// is the only thing these fixtures vary.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import PostValidationResultsModal from '../../components/PostValidationResultsModal'
import RequestReviewPanel from '../../components/RequestReviewPanel'
import SplitRequestModal from '../../components/SplitRequestModal'
import { ParsedRequestsPanel } from '../../components/camper/ParsedRequestsPanel'
import type { PersonsResponse } from '../../types/pocketbase-types'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const requests = [
  {
    id: 'req-1',
    requester_id: 9100,
    requestee_id: 9101,
    session_id: 1001,
    year: 2025,
    status: 'pending',
    request_type: 'bunk_with',
    confidence_score: 0.9,
    source_field: 'share_bunk_with',
    created: '2026-07-04T23:30:00Z',
    updated: '2026-07-04 23:30:00.000Z',
  },
]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => ({
      getFullList: vi.fn().mockResolvedValue(name === 'bunk_requests' ? requests : []),
      getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
      update: vi.fn().mockResolvedValue({}),
    })),
    authStore: { isValid: true, token: 'mock-token', model: { id: 'admin' } },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'test-user', email: 'test@example.com', name: 'Test User' },
    isLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

const seedPersons = [
  { cm_id: 9100, first_name: 'Emma', last_name: 'Johnson', year: 2025 },
  { cm_id: 9101, first_name: 'Liam', last_name: 'Garcia', year: 2025 },
] as unknown as PersonsResponse[]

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

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe.each(ZONES)('request dates in %s', (zone, tag) => {
  useZone(zone)

  it('RequestReviewPanel created line', async () => {
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const expand = await screen.findByTestId('request-row-expand-button', undefined, CAPTURE_WAIT)
    fireEvent.click(expand)
    const detail = await screen.findByTestId(
      'request-row-expanded-content',
      undefined,
      CAPTURE_WAIT
    )
    const created = Array.from(detail.querySelectorAll('span')).find((s) =>
      s.textContent.startsWith('Created:')
    )
    if (!created) throw new Error('Created line not found')
    expectFixture('date', `request-review-panel-1408-${tag}`, normalisedOuterHtml(created))
  })

  it('SplitRequestModal added line', () => {
    render(
      <QueryClientProvider client={client()}>
        <SplitRequestModal
          isOpen
          onClose={() => {}}
          request={{ ...requests[0], source_fields: ['share_bunk_with', 'bunking_notes'] } as never}
          sourceLinks={[
            {
              original_request_id: 'orig_1',
              source_field: 'share_bunk_with',
              requested_person_name: 'Olivia Chen',
              is_primary: true,
              created: '2026-07-04 07:00:00.000Z',
            },
            {
              original_request_id: 'orig_2',
              source_field: 'bunking_notes',
              created: '2026-12-31 08:15:00.000Z',
            },
            {
              original_request_id: 'orig_3',
              source_field: 'bunking_notes',
              created: '2026-07-04T23:30:00Z',
            },
          ]}
          onSplitComplete={() => {}}
        />
      </QueryClientProvider>
    )
    const added = Array.from(document.body.querySelectorAll('span')).filter((s) =>
      s.textContent.startsWith('Added:')
    )
    if (added.length !== 3) throw new Error(`expected 3 Added lines, saw ${added.length}`)
    expectFixture(
      'date',
      `split-request-modal-392-${tag}`,
      added.map((a) => normalisedOuterHtml(a)).join('\n')
    )
  })

  it('ParsedRequestsPanel created and updated', () => {
    render(
      <QueryClientProvider client={client()}>
        <ParsedRequestsPanel
          requests={
            [
              {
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
                created: '2026-07-04 07:00:00.000Z',
                updated: '2026-12-31 08:15:00.000Z',
              },
              { id: 'req-2', request_type: 'bunk_with', status: 'pending', year: 2026 },
            ] as never
          }
        />
      </QueryClientProvider>
    )
    fireEvent.click(screen.getByText('Parsed Bunk Requests'))
    fireEvent.click(screen.getAllByText('Bunk With', { selector: 'span' })[0]!.closest('button')!)
    const label = screen.getAllByText('Created')[0]!
    expectFixture(
      'date',
      `parsed-requests-panel-309-${tag}`,
      normalisedOuterHtml(label.closest('.grid') ?? label.parentElement!.parentElement!)
    )
  })

  it('PostValidationResultsModal footer stamp', () => {
    render(
      <MemoryRouter>
        <PostValidationResultsModal
          sessionCmId={1000001}
          isOpen
          onClose={() => undefined}
          results={{
            statistics: stats,
            validated_at: '2026-07-04T23:30:00Z',
            issues: [],
          }}
        />
      </MemoryRouter>
    )
    const stamp = Array.from(document.body.querySelectorAll('span.text-muted-foreground')).find(
      (s) => /\d{1,2}:\d{2}/.test(s.textContent)
    )
    if (!stamp) throw new Error('validated_at stamp not found')
    expectFixture('date', `post-validation-results-modal-1364-${tag}`, normalisedOuterHtml(stamp))
  })
})
