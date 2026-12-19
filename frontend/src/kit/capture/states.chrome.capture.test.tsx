// Capture proof for family `state` (07a, commit A): shared chrome, modals and request panels.
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, it, vi } from 'vitest'

import AllCamperRequestsModal from '../../components/AllCamperRequestsModal'
import BunkRequestsUpload from '../../components/BunkRequestsUpload'
import { CamperRequestSummary } from '../../components/CamperRequestSummary'
import CreateRequestModal from '../../components/CreateRequestModal'
import { FeedbackModal } from '../../components/FeedbackModal'
import FriendGroupsView from '../../components/FriendGroupsView'
import MergeRequestsModal from '../../components/MergeRequestsModal'
import OptimizeBunksButton from '../../components/OptimizeBunksButton'
import SplitRequestModal from '../../components/SplitRequestModal'
import User from '../../components/User'
import { RosterExportButton } from '../../components/weekend/RosterExportButton'
import LoginPage from '../../pages/LoginPage'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

const noop = () => {}
const never = () => new Promise<never>(() => {})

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
  pbState.getFullList.mockReset().mockImplementation(never)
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

describe('state capture: chrome and pages', () => {
  it('FriendGroupsView suspense fallback', () => {
    const { container } = renderCapture(<FriendGroupsView sessionCmId={1000001} />)
    expectFixture('state', 'friend-groups-view-fallback', normalisedHtml(container))
  })
  it('User auth loading', () => {
    const { container } = renderCapture(<User />, { auth: { isLoading: true } })
    expectFixture('state', 'user-auth-loading', normalisedHtml(container))
  })
  it('LoginPage preparing', () => {
    const { container } = renderCapture(<LoginPage />)
    const el = container.querySelector('.spinner-lodge, .animate-spin') as Element
    expectFixture('state', 'login-page-preparing', normalisedOuterHtml(el.parentElement as Element))
  })
  it('OptimizeBunksButton solving', () => {
    renderCapture(
      <OptimizeBunksButton
        isSolving
        isApplyingResults={false}
        onRunSolver={noop}
        respectLocks={false}
        onRespectLocksChange={noop}
        lockedCount={0}
        unlockedCount={0}
      />
    )
    const btn = screen.getByLabelText(/optimize bunks using/i)
    expectFixture('state', 'optimize-bunks-button-solving', normalisedOuterHtml(btn))
  })
  it('RosterExportButton exporting', async () => {
    renderCapture(<RosterExportButton year={2026} sessionCmId={1000001} sessionType="family" />)
    await userEvent.click(screen.getByRole('button', { name: /export roster/i }))
    const btn = await screen.findByRole('button', { name: /exporting/i }, CAPTURE_WAIT)
    expectFixture('state', 'roster-export-button-exporting', normalisedOuterHtml(btn))
  })
  it('FeedbackModal submitting', async () => {
    renderCapture(<FeedbackModal isOpen onClose={noop} />)
    fireEvent.click(screen.getByText('Bug'))
    fireEvent.change(screen.getByPlaceholderText(/what happened/i), {
      target: { value: 'The save button is broken' },
    })
    await userEvent.click(screen.getByRole('button', { name: /submit/i }))
    const btn = await screen.findByRole('button', { name: /submitting/i }, CAPTURE_WAIT)
    expectFixture('state', 'feedback-modal-submitting', normalisedOuterHtml(btn))
  })
  it('BunkRequestsUpload uploading', async () => {
    renderCapture(<BunkRequestsUpload />)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['name,target\nEmma,Liam'], 'test.csv', { type: 'text/csv' })
    fireEvent.change(input, { target: { files: [file] } })
    const buttons = await screen.findAllByRole('button', { name: /Upload/i }, CAPTURE_WAIT)
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement)
    const btn = (await screen.findByText('Uploading...', undefined, CAPTURE_WAIT)).closest(
      'button'
    ) as HTMLElement
    expectFixture('state', 'bunk-requests-upload-uploading', normalisedOuterHtml(btn))
  })
})

describe('state capture: request modals', () => {
  it('AllCamperRequestsModal loading', async () => {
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
    const el = await screen.findByText('Loading requests…', undefined, CAPTURE_WAIT)
    expectFixture('state', 'all-camper-requests-modal-loading', normalisedOuterHtml(el))
  })
  it('CamperRequestSummary loading', async () => {
    renderCapture(
      <CamperRequestSummary requesterCmId={12345} year={2026} currentRequestId="req_1" />
    )
    const el = await screen.findByText('Loading requests...', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'camper-request-summary-loading',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('MergeRequestsModal merging', async () => {
    renderCapture(
      <MergeRequestsModal
        isOpen
        onClose={noop}
        requests={[req(), req({ id: 'req_2', requestee_id: 67891 })]}
        onMergeComplete={noop}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /merge requests/i }))
    const btn = (await screen.findByText('Merging...', undefined, CAPTURE_WAIT)).closest(
      'button'
    ) as HTMLElement
    expectFixture('state', 'merge-requests-modal-merging', normalisedOuterHtml(btn))
  })
  it('SplitRequestModal source links loading', async () => {
    renderCapture(
      <SplitRequestModal
        isOpen
        onClose={noop}
        request={req({ source_fields: ['share_bunk_with', 'bunking_notes'] })}
        sourceLinks={[]}
        isLoadingSourceLinks
        onSplitComplete={noop}
      />
    )
    const el = await screen.findByText('Loading source links...', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'split-request-modal-source-links-loading',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('SplitRequestModal splitting', async () => {
    renderCapture(
      <SplitRequestModal
        isOpen
        onClose={noop}
        request={req({ source_fields: ['share_bunk_with', 'bunking_notes'] })}
        sourceLinks={[
          { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
          { original_request_id: 'orig_2', source_field: 'bunking_notes' },
        ]}
        onSplitComplete={noop}
      />
    )
    for (const box of screen.queryAllByRole('checkbox')) {
      if (!(box as HTMLInputElement).checked) fireEvent.click(box)
    }
    await userEvent.click(screen.getByRole('button', { name: /split request/i }))
    const btn = (await screen.findByText('Splitting...', undefined, CAPTURE_WAIT)).closest(
      'button'
    ) as HTMLElement
    expectFixture('state', 'split-request-modal-splitting', normalisedOuterHtml(btn))
  })
  it('CreateRequestModal campers loading', async () => {
    renderCapture(<CreateRequestModal sessionId={1000001} year={2026} onClose={noop} />)
    await waitFor(() => {
      if (!document.querySelector('.animate-spin')) throw new Error('not loading')
    }, CAPTURE_WAIT)
    const spinner = document.querySelector('.animate-spin') as Element
    expectFixture(
      'state',
      'create-request-modal-campers-loading',
      normalisedOuterHtml(spinner.parentElement as Element)
    )
  })

  it('CreateRequestModal submitting', async () => {
    pbState.getFullList.mockResolvedValue([
      { expand: { person: { id: 'p1', cm_id: 1001, first_name: 'Emma', last_name: 'Johnson' } } },
    ])
    renderCapture(<CreateRequestModal sessionId={1000001} year={2026} onClose={noop} />)
    fireEvent.change(await screen.findByLabelText('Request Type', undefined, CAPTURE_WAIT), {
      target: { value: 'age_preference' },
    })
    fireEvent.change(screen.getByLabelText('Requester'), { target: { value: 'Emma' } })
    await userEvent.click(await screen.findByRole('button', { name: 'Emma Johnson' }, CAPTURE_WAIT))
    await userEvent.click(screen.getByRole('button', { name: 'Create Request' }))
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: 'Create Request' })
      if (!btn.querySelector('.animate-spin')) throw new Error('not submitting')
    }, CAPTURE_WAIT)
    expectFixture(
      'state',
      'create-request-modal-submitting',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Create Request' }))
    )
  })
})
