// Commit A for plan 04 (tables, Admin / Manage): sheets, audit log, users, roles and permissions.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { SheetsTab } from '../../components/admin/SheetsTab'
import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'
import { makeProps } from '../../components/admin/users/testFixtures'
import type { SheetsWorkbook } from '../../hooks/useSheetsWorkbooks'
import type { AuditEntry, AuditPage } from '../../types/auditLog'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

let mockCurrentUserId = 'u-emma'
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => true,
    hasAnyPermission: () => true,
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: mockCurrentUserId },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../lib/pocketbase', () => ({ pb: { files: { getURL: vi.fn() } } }))
vi.mock('../../components/admin/users/UserDrawer', () => ({
  UserDrawer: ({ user }: { user: { id: string } }) => (
    <div data-testid="user-drawer">{user.id}</div>
  ),
}))
vi.mock('../../components/admin/users/RoleDrawer', () => ({
  RoleDrawer: ({ roleId }: { roleId: string | null }) => (
    <div data-testid="role-drawer">{roleId ?? 'new'}</div>
  ),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({
    data: [
      {
        id: 'd1',
        codename: 'metrics.geo',
        description: 'Geo data, reworded.',
        base_description: 'See and edit the geographic data behind the maps.',
      },
    ],
    isError: false,
  }),
  useSaveDescription: () => ({ mutate: vi.fn(), isPending: false }),
}))

const WORKBOOKS: SheetsWorkbook[] = [
  {
    id: 'w1',
    spreadsheet_id: 'sheet-globals',
    workbook_type: 'globals',
    year: 0,
    title: 'Globals',
    url: 'https://example.com/globals',
    tab_count: 6,
    total_records: 120,
    status: 'ok',
    error_message: '',
    created: '2026-01-02 10:00:00.000Z',
    last_sync: '2026-09-25 16:20:00.000Z',
  },
  {
    id: 'w2',
    spreadsheet_id: 'sheet-2026',
    workbook_type: 'year',
    year: 2026,
    title: '2026',
    url: 'https://example.com/2026',
    tab_count: 12,
    total_records: 4800,
    status: 'error',
    error_message: 'Quota exceeded',
    created: '2026-01-02 10:00:00.000Z',
    last_sync: '2026-09-25 16:20:00.000Z',
  },
  {
    id: 'w3',
    spreadsheet_id: 'sheet-2025',
    workbook_type: 'year',
    year: 2025,
    title: '2025',
    url: 'https://example.com/2025',
    tab_count: 12,
    total_records: 4500,
    status: 'syncing',
    error_message: '',
    created: '2025-01-02 10:00:00.000Z',
    last_sync: '',
  },
]
vi.mock('../../hooks/useSheetsWorkbooks', () => ({
  useSheetsWorkbooks: () => ({ data: WORKBOOKS, isLoading: false, error: null }),
  useMultiWorkbookExport: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

let page: AuditPage = { items: [], page: 1, per_page: 10, total: 0 }
vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({ isLoading: false, error: null, data: page }),
  useAuditLogActors: () => ({
    data: { actors: [{ email: 'alex.rivera@example.com', name: 'Alex Rivera' }] },
  }),
}))

import { PermissionsTab } from '../../components/admin/users/PermissionsTab'
import { RolesMatrix } from '../../components/admin/users/RolesMatrix'
import { UsersTable } from '../../components/admin/users/UsersTable'

function entry(id: string, overrides: Partial<AuditEntry>): AuditEntry {
  return {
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
  }
}

const originalTz = process.env['TZ']

beforeEach(() => {
  // The fixtures format 16:20Z as 09:20, so the zone is part of the fixture; CI runs in UTC.
  process.env['TZ'] = 'America/Los_Angeles'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  mockCurrentUserId = 'u-emma'
})
afterEach(() => {
  vi.useRealTimers()
  if (originalTz === undefined) delete process.env['TZ']
  else process.env['TZ'] = originalTz
})

describe('Admin tables', () => {
  it('sheets-tab', () => {
    const { container } = render(<SheetsTab />)
    expectFixture('table', 'sheets-tab', tablesOf(container, 'table', 1))
  })

  it('audit-log-tab', () => {
    page = {
      items: [
        entry('r1', {
          type: 'roles',
          action: 'update',
          collection: 'roles',
          target_label: 'Finance',
          fields: ['permissions'],
          before: { permissions: ['financial_aid.view'] },
          after: { permissions: ['financial_aid.view', 'financial_aid.rules'] },
        }),
        entry('r2', {
          type: 'pb_admin',
          action: 'update',
          collection: 'config',
          record_id: 'k3j9x2m1q8r4t7w',
          target_label: 'solver.max_cabin_size',
          fields: ['value'],
          before: { value: 12 },
          after: { value: 14 },
        }),
        entry('r3', {
          type: 'access',
          collection: 'user_roles',
          action: 'create',
          target_label: 'Sam Patel',
          detail: { role: 'Registrar' },
        }),
      ],
      page: 1,
      per_page: 10,
      total: 3,
    }
    const { container } = render(
      <MemoryRouter initialEntries={['/manage/audit']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    expectFixture('table', 'audit-log-tab', tablesOf(container, 'table', 2))
  })

  it('users-table', async () => {
    // Date-only fake clock: relative "last seen" text and freshness dots must not drift.
    vi.setSystemTime(new Date('2026-12-18T12:00:00Z'))
    const props = makeProps()
    const { container } = render(
      <MemoryRouter>
        <UsersTable {...props} />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByTestId('user-row-u-liam'))
    expectFixture('table', 'users-table', tablesOf(container))
  })

  it('roles-matrix', async () => {
    // Date-only fake clock: relative "last seen" text and freshness dots must not drift.
    vi.setSystemTime(new Date('2026-12-18T12:00:00Z'))
    const props = makeProps()
    const { container } = render(
      <MemoryRouter>
        <RolesMatrix {...props} />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByTestId('role-open-r-fin'))
    expectFixture('table', 'roles-matrix', tablesOf(container))
  })

  it('permissions-tab', () => {
    const props = makeProps({ focus: 'metrics.geo' })
    const { container } = render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <PermissionsTab {...props} />
        </QueryClientProvider>
      </MemoryRouter>
    )
    expectFixture(
      'table',
      'permissions-tab',
      tablesOf(container, '[data-testid="permissions-tab"]')
    )
  })
})
