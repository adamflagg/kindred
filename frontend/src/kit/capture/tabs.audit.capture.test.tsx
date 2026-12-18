// Commit A for plan 01, AuditLogTab: the type and sign-in button groups, pinned on the unmigrated code.
// Mocks follow admin/audit/AuditLogTab.test.tsx.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({
    isLoading: false,
    error: null,
    data: { items: [], page: 1, per_page: 10, total: 0 },
  }),
  useAuditLogActors: () => ({
    data: { actors: [{ email: 'alex.rivera@example.com', name: 'Alex Rivera' }] },
  }),
}))

describe('plan 01 capture: AuditLogTab', () => {
  it('switch: the type group and the Sign-ins group', () => {
    render(
      <MemoryRouter initialEntries={['/manage/audit']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    const types = screen.getByRole('button', { name: 'All' }).parentElement!
    const signIns = screen.getByRole('button', { name: 'Sign-ins' }).parentElement!
    expect(types).not.toBe(signIns)
    expectFixture('switch', 'audit-types', normalisedOuterHtml(types))
    expectFixture('switch', 'audit-sign-ins', normalisedOuterHtml(signIns))
  })
})
