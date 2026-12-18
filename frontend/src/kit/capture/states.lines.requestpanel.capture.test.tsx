// Capture proof for family `state` (07b, commit A): review panel and audit log lines.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'

const pbState = vi.hoisted(() => ({ requests: 'never' }))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: () =>
        pbState.requests === 'never' ? new Promise(() => {}) : Promise.resolve([]),
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
      getOne: () => Promise.resolve({}),
      update: () => Promise.resolve({}),
    }),
    authStore: { isValid: true, token: 't', model: { id: 'u1' } },
  },
}))
vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({
    isLoading: false,
    error: null,
    data: { items: [], page: 1, per_page: 10, total: 0 },
  }),
  useAuditLogActors: () => ({ data: { actors: [] } }),
}))

import RequestReviewPanel from '../../components/RequestReviewPanel'
import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'
import { CAPTURE_WAIT } from './wait'

beforeEach(() => {
  pbState.requests = 'never'
  localStorage.setItem(
    'kindred-requests-filters-1',
    JSON.stringify({ filters: { requestTypes: [], statuses: [], searchQuery: '' } })
  )
})

describe('state capture: request review panel and audit log lines', () => {
  it('RequestReviewPanel loading', async () => {
    renderCapture(<RequestReviewPanel sessionId={1} year={2026} />)
    const el = await screen.findByText('Loading requests...', undefined, CAPTURE_WAIT)
    expectFixture('state', 'request-review-panel-loading', normalisedOuterHtml(el))
  })
  it('RequestReviewPanel empty', async () => {
    pbState.requests = 'empty'
    renderCapture(<RequestReviewPanel sessionId={1} year={2026} />)
    const el = await screen.findByText(
      'No requests match the current filters',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'request-review-panel-empty', normalisedOuterHtml(el))
  })
  it('AuditLogTab empty', () => {
    render(
      <MemoryRouter initialEntries={['/manage/audit']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    expectFixture(
      'state',
      'audit-log-tab-empty',
      normalisedOuterHtml(screen.getByText('No events match.'))
    )
  })
})
