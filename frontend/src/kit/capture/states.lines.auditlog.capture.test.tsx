// Capture proof for family `state` (07b, commit A): audit log lines.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { stateOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({
    isLoading: false,
    error: null,
    data: { items: [], page: 1, per_page: 10, total: 0 },
  }),
  useAuditLogActors: () => ({ data: { actors: [] } }),
}))

import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'

describe('state capture: request audit log lines', () => {
  it('AuditLogTab empty', () => {
    render(
      <MemoryRouter initialEntries={['/manage/audit']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    expectFixture(
      'state',
      'audit-log-tab-empty',
      stateOuterHtml(screen.getByText('No events match.'))
    )
  })
})
