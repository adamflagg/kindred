// Capture proof for family `state` (07b, commit A): request modals' failed and empty lines.
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, it, vi } from 'vitest'

import AllCamperRequestsModal from '../../components/AllCamperRequestsModal'
import { CamperRequestSummary } from '../../components/CamperRequestSummary'
import CreateRequestModal from '../../components/CreateRequestModal'
import SplitRequestModal from '../../components/SplitRequestModal'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import EditableRequestTarget from '../../components/EditableRequestTarget'
import { CAPTURE_WAIT } from './wait'

const noop = () => {}

const pbState = vi.hoisted(() => ({ getFullList: vi.fn() }))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: (...a: unknown[]) => pbState.getFullList(...a),
      create: () => new Promise(() => {}),
      update: () => new Promise(() => {}),
    }),
    authStore: {
      isValid: true,
      model: { id: 'user-1' },
      record: { id: 'user-1', name: 'Emma Johnson', email: 'emma@example.com' },
      onChange: vi.fn(),
    },
    send: () => new Promise(() => {}),
    files: { getURL: vi.fn().mockReturnValue('') },
  },
  getAuthMethods: () => new Promise(() => {}),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => new Promise(() => {}),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../services/sync', () => ({
  syncService: { uploadBunkRequestsCSV: () => new Promise(() => {}) },
}))
vi.mock('../../hooks/useDeployedVersions', () => ({
  useDeployedVersions: () => ({ frontend: 'v1.0.0', newest: 'v1.0.0' }),
}))
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('../../components/SocialNetworkGraph', () => ({ default: () => null }))

beforeEach(() => {
  pbState.getFullList.mockReset().mockResolvedValue([])
})

function req(overrides: Record<string, unknown> = {}) {
  return {
    id: 'req_1',
    collectionId: 'bunk_requests',
    collectionName: 'bunk_requests',
    created: '2025-01-01T00:00:00Z',
    updated: '2025-01-01T00:00:00Z',
    requester_id: 12345,
    requestee_id: 67890,
    request_type: 'bunk_with',
    session_id: 1000001,
    confidence_score: 0.95,
    source_field: 'share_bunk_with',
    status: 'pending',
    year: 2025,
    metadata: {},
    ...overrides,
  } as never
}

describe('state capture: request modal lines', () => {
  it('AllCamperRequestsModal failed', async () => {
    pbState.getFullList.mockRejectedValue(new Error('Boom'))
    renderCapture(
      <AllCamperRequestsModal
        isOpen
        onClose={noop}
        requesterCmId={12345}
        requesterName="Emma Johnson"
        year={2026}
        currentRequestId={null}
      />
    )
    const el = await screen.findByText('Failed to load requests.', undefined, CAPTURE_WAIT)
    expectFixture('state', 'all-camper-requests-modal-failed', normalisedOuterHtml(el))
  })
  it('AllCamperRequestsModal empty', async () => {
    renderCapture(
      <AllCamperRequestsModal
        isOpen
        onClose={noop}
        requesterCmId={12345}
        requesterName="Emma Johnson"
        year={2026}
        currentRequestId={null}
      />
    )
    const el = await screen.findByText(
      'No other requests from this camper.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'all-camper-requests-modal-empty', normalisedOuterHtml(el))
  })
  // Scan follow-up (#3582): fixture generated on the unmigrated base tree, asserted at head.
  it('AllCamperRequestsModal request with no source text', async () => {
    pbState.getFullList.mockResolvedValue([req()])
    renderCapture(
      <AllCamperRequestsModal
        isOpen
        onClose={noop}
        requesterCmId={12345}
        requesterName="Emma Johnson"
        year={2026}
        currentRequestId={null}
      />
    )
    const el = await screen.findByText('No source text captured.', undefined, CAPTURE_WAIT)
    expectFixture('state', 'all-camper-requests-modal-no-source-text', normalisedOuterHtml(el))
  })
  it('CamperRequestSummary failed', async () => {
    pbState.getFullList.mockRejectedValue(new Error('Boom'))
    renderCapture(
      <CamperRequestSummary requesterCmId={12345} year={2026} currentRequestId="req_1" />
    )
    const el = await screen.findByText('Failed to load requests', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'camper-request-summary-failed',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('CamperRequestSummary empty', async () => {
    renderCapture(
      <CamperRequestSummary requesterCmId={12345} year={2026} currentRequestId="req_1" />
    )
    const el = await screen.findByText('No other requests', undefined, CAPTURE_WAIT)
    expectFixture('state', 'camper-request-summary-empty', normalisedOuterHtml(el))
  })
  it('SplitRequestModal no sources', async () => {
    renderCapture(
      <SplitRequestModal
        isOpen
        onClose={noop}
        request={req({ source_fields: ['share_bunk_with', 'bunking_notes'] })}
        sourceLinks={[]}
        isLoadingSourceLinks={false}
        onSplitComplete={noop}
      />
    )
    const el = await screen.findByText('No sources available to split.', undefined, CAPTURE_WAIT)
    expectFixture('state', 'split-request-modal-no-sources', normalisedOuterHtml(el))
  })
  it('CreateRequestModal campers failed', async () => {
    pbState.getFullList.mockRejectedValue(new Error('Boom'))
    renderCapture(<CreateRequestModal sessionId={1000001} year={2026} onClose={noop} />)
    const el = await screen.findByText(/Failed to load/, undefined, CAPTURE_WAIT)
    expectFixture('state', 'create-request-modal-campers-failed', normalisedOuterHtml(el))
  })
  it('EditableRequestTarget no campers', async () => {
    renderCapture(
      <EditableRequestTarget
        requestType="bunk_with"
        sessionId={1000001}
        year={2025}
        requesterCmId={99999}
        onChange={noop}
        requestedPersonName="Emma Johnson"
      />
    )
    fireEvent.click(screen.getByRole('button'))
    const el = await screen.findByText('No campers found', undefined, CAPTURE_WAIT)
    expectFixture('state', 'editable-request-target-none', normalisedOuterHtml(el))
  })
})
