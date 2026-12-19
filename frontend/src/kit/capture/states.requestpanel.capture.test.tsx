// Capture proof for family `state` (07a, commit A): the review panel's merged-row source loading.
// Mock shape follows components/RequestReviewPanel.status.test.tsx.
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import RequestReviewPanel from '../../components/RequestReviewPanel'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

const requests = [
  {
    id: 'r-merged',
    requester_id: 42,
    requestee_id: 100,
    request_type: 'bunk_with',
    year: 2026,
    session_id: 1,
    status: 'pending',
    is_reciprocal: false,
    merged_into: '',
    priority: 1,
    confidence_score: 0.9,
    disposition_reason: '',
    source_fields: ['bunk_request_form', 'bunking_notes'],
  },
]
const persons = [42, 100].map((cm_id) => ({
  cm_id,
  first_name: `P${String(cm_id)}`,
  last_name: 'Test',
  year: 2026,
}))

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () => {
        if (name === 'bunk_request_sources') return new Promise(() => {})
        return Promise.resolve(name === 'bunk_requests' ? requests : persons)
      },
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
      getOne: () => Promise.resolve({}),
      update: () => Promise.resolve({}),
    }),
    authStore: { isValid: true, token: 't', model: { id: 'u1' } },
  },
}))

describe('state capture: request review panel', () => {
  it('RequestReviewPanel source details loading', async () => {
    localStorage.setItem(
      'kindred-requests-filters-1',
      JSON.stringify({ filters: { requestTypes: [], statuses: [], searchQuery: '' } })
    )
    renderCapture(<RequestReviewPanel sessionId={1} year={2026} />)
    const [expand] = await screen.findAllByRole(
      'button',
      { name: 'Expand request details' },
      CAPTURE_WAIT
    )
    await userEvent.click(expand as HTMLElement)
    const el = await screen.findByText('Loading source details...', undefined, CAPTURE_WAIT)
    expectFixture('state', 'request-review-panel-source-details-loading', normalisedOuterHtml(el))
  })
})
