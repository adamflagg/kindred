// Capture proof for family `chip` (03c, commit A): admin Audit Log type pills, role chips and value marks.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'
import type { AuditEntry, AuditPage } from '../../types/auditLog'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const entry = (id: string, overrides: Partial<AuditEntry>): AuditEntry => ({
  id,
  created: '2026-09-25T16:20:07Z',
  type: 'settings',
  action: 'update',
  actor_kind: 'user',
  actor_email: 'alex.rivera@example.com',
  actor_name: 'Alex Rivera',
  fields: [],
  ip: '10.0.20.5',
  ...overrides,
})

const page: AuditPage = {
  items: [
    entry('a1', {
      type: 'access',
      collection: 'user_roles',
      action: 'create',
      target_label: 'Sam Patel',
      detail: { role: 'Registrar' },
    }),
    entry('a2', {
      type: 'roles',
      collection: 'roles',
      target_label: 'Finance',
      fields: ['permissions'],
      before: { permissions: ['financial_aid.view'] },
      after: { permissions: ['financial_aid.view', 'financial_aid.rules'] },
    }),
    entry('a3', {
      type: 'view_as',
      action: 'create',
      target_label: 'Registrar',
      fields: [],
    }),
    entry('a4', {
      type: 'settings',
      collection: 'config',
      target_label: 'solver.max_cabin_size',
      fields: ['value'],
      before: { value: 12 },
      after: { value: 14 },
    }),
    entry('a5', {
      type: 'pb_admin',
      collection: 'config',
      record_id: 'k3j9x2m1q8r4t7w',
      target_label: 'solver.min_cabin_size',
      fields: ['value'],
      before: { value: 6 },
      after: { value: 8 },
    }),
    entry('a6', { type: 'sign_in', action: 'create', fields: [] }),
  ],
  page: 1,
  per_page: 10,
  total: 6,
}

vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({ isLoading: false, error: null, data: page }),
  useAuditLogActors: () => ({
    data: { actors: [{ email: 'alex.rivera@example.com', name: 'Alex Rivera' }] },
  }),
}))

// The rendered times are local-time strings: pin the zone so the fixture is machine-independent.
process.env['TZ'] = 'UTC'

describe('chip capture 03c: admin Audit Log', () => {
  it('components/admin/audit/AuditLogTab.tsx:78,:158,:201 type pills, role chips, before/after marks', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/manage/audit?signins=1']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    expectFixture('chip', 'audit-log-tab-types-chips-values', normalisedHtml(container))
  })
})
