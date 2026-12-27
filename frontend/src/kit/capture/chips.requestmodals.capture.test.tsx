// Capture proof for family `chip` (03a, commit A): request rows, headers, summaries and modals.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render as plainRender, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import AllCamperRequestsModal from '../../components/AllCamperRequestsModal'
import { BunkRequestRow } from '../../components/BunkRequestRow'
import { CamperRequestSummary } from '../../components/CamperRequestSummary'
import { CohortDrillDownModal } from '../../components/CohortDrillDownModal'
import MergeRequestsModal from '../../components/MergeRequestsModal'
import { RequestEditableHeader } from '../../components/RequestEditableHeader'
import SplitRequestModal from '../../components/SplitRequestModal'
import { ParsedRequestsPanel } from '../../components/camper/ParsedRequestsPanel'
import type { CohortMatchedAttendee } from '../../hooks/useCamperCohorts'
import { render } from '../../test/testUtils'
import type { BunkRequestsResponse, PersonsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const noop = () => {}

function req(overrides: Record<string, unknown> = {}): BunkRequestsResponse {
  return {
    id: 'req_1',
    collectionId: 'bunk_requests',
    collectionName: 'bunk_requests',
    created: '2025-01-01T00:00:00Z',
    updated: '2025-01-01T00:00:00Z',
    requester_id: 100,
    requestee_id: 200,
    request_type: 'bunk_with',
    session_id: 1000001,
    confidence_score: 0.95,
    source_field: 'share_bunk_with',
    status: 'pending',
    year: 2025,
    is_reciprocal: false,
    requested_person_name: 'Olivia Chen',
    metadata: {},
    ...overrides,
  } as unknown as BunkRequestsResponse
}

const olivia = {
  id: 'p1',
  cm_id: 200,
  first_name: 'Olivia',
  last_name: 'Chen',
  year: 2025,
  grade: 5,
  created: '2025-01-01',
  updated: '2025-01-01',
} as unknown as PersonsResponse

const REQUESTS = [
  req({ id: 'r1', is_reciprocal: true, status: 'pending', confidence_score: 0.97 }),
  req({ id: 'r2', status: 'resolved', confidence_score: 0.9, staff_touched: true }),
  req({ id: 'r3', status: 'declined', confidence_score: 0.6, source_field: 'bunking_notes' }),
  req({ id: 'r4', status: 'archived', confidence_score: 0.3, source_field: 'internal_notes' }),
  req({
    id: 'r5',
    request_type: 'age_preference',
    requestee_id: null,
    age_preference_target: 'older',
  }),
]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () =>
        Promise.resolve(name === 'bunk_requests' ? REQUESTS : name === 'persons' ? [olivia] : []),
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
      update: () => new Promise(() => {}),
    }),
    authStore: { isValid: true, model: { id: 'user-1' }, onChange: vi.fn() },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'test-user', email: 'test@example.com', cached_permissions: ['bunking.manage'] },
    isLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

function makeMatch(overrides: Partial<CohortMatchedAttendee> = {}): CohortMatchedAttendee {
  return {
    attendeeId: 'a1',
    personCmId: 1000002,
    firstName: 'Liam',
    lastName: 'Garcia',
    preferredName: null,
    grade: 7,
    gender: 'M',
    ...overrides,
  }
}

describe('chip capture 03a: request rows and modals', () => {
  it('BunkRequestRow.tsx:96 met, unmet, age preference P and S, mutual', () => {
    const { container } = render(
      <div>
        <BunkRequestRow
          request={req({ is_reciprocal: true, requestee_id: 200 })}
          targetPerson={olivia}
          showSatisfaction
          satisfied
        />
        <BunkRequestRow
          request={req({ requestee_id: 200 })}
          targetPerson={olivia}
          showSatisfaction
          satisfied={false}
        />
        <BunkRequestRow
          request={req({
            request_type: 'age_preference',
            requestee_id: null,
            age_preference_target: 'older',
          })}
          isMaterialAgePreference
          staffAgeBadge
        />
        <BunkRequestRow
          request={req({ requestee_id: 200 })}
          targetPerson={olivia}
          badge={<span>stub</span>}
          isCurrent
        />
      </div>
    )
    expectFixture('chip', 'bunk-request-row-badges', normalisedHtml(container))
  })

  it('RequestEditableHeader.tsx:54 reciprocal and current', () => {
    const { container } = render(
      <RequestEditableHeader
        request={req({ is_reciprocal: true })}
        year={2025}
        personMap={new Map([[200, olivia]])}
        onUpdate={noop}
        isCurrent
      />
    )
    expectFixture('chip', 'request-editable-header-reciprocal-current', normalisedHtml(container))
  })

  it('CamperRequestSummary.tsx:170 current request expanded', async () => {
    const { container } = render(
      <CamperRequestSummary requesterCmId={100} year={2025} currentRequestId="r1" />
    )
    await screen.findByText('Current request', undefined, CAPTURE_WAIT)
    expectFixture('chip', 'camper-request-summary-current', normalisedHtml(container))
  })

  it('AllCamperRequestsModal.tsx:63 every status, staff edited, source field', async () => {
    render(
      <AllCamperRequestsModal
        isOpen
        onClose={noop}
        requesterCmId={100}
        requesterName="Emma Johnson"
        year={2025}
        currentRequestId="r1"
      />
    )
    await screen.findByText('Staff edited', undefined, CAPTURE_WAIT)
    expectFixture('chip', 'all-camper-requests-modal-cards', normalisedHtml(document.body))
  })

  it('CohortDrillDownModal.tsx:214 bunk with, not bunk with, mutual', () => {
    render(
      <CohortDrillDownModal
        open
        kind="school"
        label="Riverside Elementary"
        selfDisplayName="Emma"
        attendees={[
          makeMatch({ attendeeId: 'a1', personCmId: 1000002 }),
          makeMatch({ attendeeId: 'a2', personCmId: 1000003, firstName: 'Riley' }),
          makeMatch({ attendeeId: 'a3', personCmId: 1000004, firstName: 'Noah' }),
        ]}
        requestRelations={
          new Map([
            [1000002, { type: 'bunk_with', mutual: false }],
            [1000003, { type: 'not_bunk_with', mutual: false }],
            [1000004, { type: 'bunk_with', mutual: true }],
          ])
        }
        onClose={noop}
      />
    )
    expectFixture('chip', 'cohort-drill-down-modal-relations', normalisedHtml(document.body))
  })

  it('SplitRequestModal.tsx:365 primary source', () => {
    render(
      <SplitRequestModal
        isOpen
        onClose={noop}
        request={req({ source_fields: ['share_bunk_with', 'bunking_notes'] })}
        sourceLinks={[
          {
            original_request_id: 'orig_1',
            source_field: 'share_bunk_with',
            requested_person_name: 'Olivia Chen',
            is_primary: true,
          },
          { original_request_id: 'orig_2', source_field: 'bunking_notes' },
        ]}
        onSplitComplete={noop}
      />
    )
    expectFixture('chip', 'split-request-modal-primary', normalisedHtml(document.body))
  })

  it('MergeRequestsModal.tsx:258 selected target and combined source fields', () => {
    render(
      <MergeRequestsModal
        isOpen
        onClose={noop}
        requests={[req(), req({ id: 'req_2', requestee_id: 201, source_field: 'bunking_notes' })]}
        onMergeComplete={noop}
      />
    )
    expectFixture('chip', 'merge-requests-modal-selected', normalisedHtml(document.body))
  })

  it('ParsedRequestsPanel.tsx:151 statuses, source fields, reciprocal, unresolved', () => {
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
    const { container } = plainRender(
      <QueryClientProvider client={new QueryClient()}>
        <ParsedRequestsPanel
          requests={[
            request({ is_reciprocal: true }),
            request({
              id: 'req-2',
              status: 'pending',
              source_field: 'bunking_notes',
              requestee_id: -3,
              requestedPersonName: 'Olivia',
            }),
            request({ id: 'req-3', status: 'declined', source_field: 'internal_notes' }),
            request({ id: 'req-4', status: 'resolved', source_field: 'staff_not_bunk_with' }),
            request({ id: 'req-5', status: 'resolved', source_field: 'mystery_field' }),
          ]}
        />
      </QueryClientProvider>
    )
    fireEvent.click(screen.getByText('Parsed Bunk Requests'))
    expectFixture('chip', 'parsed-requests-panel-statuses', normalisedHtml(container))
  })
})
