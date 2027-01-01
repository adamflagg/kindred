// Commit A for plan 06 (toolbars): the audit log's toolbar card and its count line, pinned on the unmigrated code.
// Mocks follow admin/audit/AuditLogTab.test.tsx and tabs.audit.capture.test.tsx.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'
import { expectFixture } from './fixture'
import { need, outerAll } from './toolbars.shared'

vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({
    isLoading: false,
    error: null,
    data: {
      items: [
        {
          id: 'r0000000000001',
          created: '2026-09-25T16:20:07Z',
          type: 'settings',
          action: 'update',
          actor_kind: 'user',
          actor_email: 'alex.rivera@example.com',
          actor_name: 'Alex Rivera',
          fields: [],
          ip: '10.0.20.5',
        },
      ],
      page: 1,
      per_page: 10,
      total: 1,
    },
  }),
  useAuditLogActors: () => ({
    data: { actors: [{ email: 'alex.rivera@example.com', name: 'Alex Rivera' }] },
  }),
}))

describe('plan 06 capture: audit log toolbar', () => {
  it('audit-toolbar and audit-count-line', () => {
    render(
      <MemoryRouter initialEntries={['/manage/audit']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    const row = need(screen.getByRole('searchbox').closest('[class~="min-h-[30px]"]'), 'audit row')
    // The row and its explanatory sentence are one fixture, as the plan names them.
    expectFixture('toolbar', 'audit-toolbar', outerAll(row, need(row.nextElementSibling, 'hint')))
    const count = need(screen.getByText(/^1 event$/).parentElement, 'audit count line')
    expectFixture('toolbar', 'audit-count-line', outerAll(count))
  })
})
