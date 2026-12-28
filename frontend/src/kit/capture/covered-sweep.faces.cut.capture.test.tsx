// Capture proof for families `cut` and `type` (12b, commit A): the Audit log's value wrap, clamp and
// mono notes, drawn from the UNMIGRATED code. The harness follows AuditLogTab.test.tsx.
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'
import type { AuditEntry, AuditPage } from '../../types/auditLog'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { snip } from './snip'

const state = vi.hoisted((): { page: unknown } => ({ page: null }))

vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({ isLoading: false, error: null, data: state.page }),
  useAuditLogActors: () => ({
    data: { actors: [{ email: 'alex.rivera@example.com', name: 'Alex Rivera' }] },
  }),
}))

function entry(overrides: Partial<AuditEntry>): AuditEntry {
  return {
    id: `r${overrides.collection ?? 'x'}${overrides.type ?? ''}`,
    created: '2026-09-25T16:20:07Z',
    type: 'settings',
    action: 'update',
    actor_kind: 'user',
    actor_email: 'alex.rivera@example.com',
    actor_name: 'Alex Rivera',
    fields: [],
    ip: '10.0.20.5',
    ...overrides,
  }
}

const LONG = 'Registration opens for every returning family ahead of the general release. '.repeat(
  3
)

describe('cut capture 12b and type capture 12b', () => {
  // The audit row prints a local time; pin the zone so the fixture is the same on a UTC runner.
  const originalTz = process.env['TZ']
  beforeAll(() => {
    process.env['TZ'] = 'America/Los_Angeles'
  })
  afterAll(() => {
    if (originalTz === undefined) delete process.env['TZ']
    else process.env['TZ'] = originalTz
  })

  it('cut and type: AuditLogTab.tsx:112,:117 value wrap and clamp, :155,:206,:247,:253 mono notes and blocks', () => {
    const page: AuditPage = {
      items: [
        entry({
          type: 'roles',
          collection: 'roles',
          target_label: 'Finance',
          fields: ['permissions', 'description'],
          before: { permissions: 'financial_aid.view', description: LONG },
          after: { permissions: 'financial_aid.rules', description: 'Short' },
        }),
        entry({
          type: 'pb_admin',
          collection: 'config',
          record_id: 'k3j9x2m1q8r4t7w',
          target_label: 'solver.max_cabin_size',
          fields: ['value'],
          before: { value: 12 },
          after: { value: 14 },
        }),
      ],
      page: 1,
      per_page: 10,
      total: 2,
    }
    state.page = page
    const { container } = render(
      <MemoryRouter initialEntries={['/manage/audit']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    expectFixture(
      'cut',
      'audit-log-tab-112',
      snip(Array.from(container.querySelectorAll('[class*="overflow-wrap"]')))
    )
    expectFixture('type', 'audit-log-tab-155', normalisedHtml(container.querySelector('tbody')!))
    fireEvent.click(screen.getByRole('button', { name: 'full value' }))
    expectFixture(
      'type',
      'audit-log-tab-248',
      normalisedHtml(screen.getByTestId('audit-full-before').parentElement!.parentElement!)
    )
  })
})
