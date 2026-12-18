// Capture proof for family `chip` (03c, commit A): admin Users page chips (roles, permissions, drafts).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { CanDoItem } from '../../components/admin/users/CanDo'
import { makeProps, USERS } from '../../components/admin/users/testFixtures'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => p === 'users.manage',
    hasAnyPermission: vi.fn(),
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({
    data: [
      {
        id: 'o1',
        codename: 'metrics.geo',
        description: 'Edited.',
        base_description: 'Older.',
      },
    ],
    isError: false,
  }),
  useSaveDescription: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-emma' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn() },
    collection: () => ({ create: vi.fn(), update: vi.fn(), delete: vi.fn() }),
    createBatch: () => ({
      collection: () => ({ create: vi.fn(), delete: vi.fn() }),
      send: () => Promise.resolve([]),
    }),
  },
}))
vi.mock('../../components/admin/users/RoleDrawer', () => ({
  RoleDrawer: () => <div data-testid="role-drawer" />,
}))

const { PermissionsTab } = await import('../../components/admin/users/PermissionsTab')
const { UsersTable } = await import('../../components/admin/users/UsersTable')
const { UserDrawer } = await import('../../components/admin/users/UserDrawer')
const { RolesMatrix } = await import('../../components/admin/users/RolesMatrix')
const { RoleDrawer } = await vi.importActual<
  typeof import('../../components/admin/users/RoleDrawer')
>('../../components/admin/users/RoleDrawer')

// UsersTable and UserDrawer print `last_seen` relative to now ("3 months ago"): pin the clock to
// the day the fixtures were captured, or they drift as the calendar moves.
beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('chip capture 03c: admin Users page', () => {
  it('components/admin/users/PermissionsTab.tsx:194,:235,:239,:294 not checked, edited, default changed, role chips', () => {
    const props = makeProps()
    const { container } = render(
      <MemoryRouter>
        <PermissionsTab {...props} />
      </MemoryRouter>
    )
    expectFixture('chip', 'permissions-tab-tags-and-roles', normalisedHtml(container))
  })

  it('components/admin/users/UsersTable.tsx:109,:222,:234,:246 role filter, self row, admin row, role chips', () => {
    const props = makeProps({ roleId: 'r-exec' })
    const { container } = render(
      <MemoryRouter>
        <UsersTable {...props} />
      </MemoryRouter>
    )
    expectFixture('chip', 'users-table-filter-self-admin-roles', normalisedHtml(container))
  })

  it('components/admin/users/CanDo.tsx:58-61 gain, lose, not checked', () => {
    const { container } = render(
      <ul>
        <CanDoItem short="Family detail" screens={[{ name: 'Camperships', path: '/aid' }]} />
        <CanDoItem
          short="Assign roles"
          screens={[{ name: 'Users', path: '/users' }]}
          state="gain"
        />
        <CanDoItem
          short="Geographic data"
          screens={[{ name: 'Geo Data', path: '/manage/geo' }]}
          state="lose"
        />
        <CanDoItem short="Financial projections" screens={[]} via="Finance" />
      </ul>,
      { wrapper: MemoryRouter }
    )
    expectFixture('chip', 'can-do-item-states', normalisedHtml(container))
  })

  it('components/admin/users/UserDrawer.tsx:145,:146,:152 adding, removing, permission chips', async () => {
    const props = makeProps()
    const user = USERS.find((u) => u.id === 'u-emma')!
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <UserDrawer user={user} data={props.data} registry={props.registry} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await userEvent.click(screen.getByRole('checkbox', { name: /Finance/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Bunking Staff/ }))
    expectFixture('chip', 'user-drawer-adding-removing', normalisedHtml(document.body))
  })

  it('components/admin/users/RoleDrawer.tsx:367,:369 adding, removing, not checked', async () => {
    const props = makeProps()
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <RoleDrawer
            roleId="r-exec"
            data={props.data}
            registry={props.registry}
            url={props.url}
            onClose={vi.fn()}
            onCreated={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Geographic data/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Financial projections/ }))
    expectFixture('chip', 'role-drawer-adding-removing', normalisedHtml(document.body))
  })

  it('components/admin/users/RolesMatrix.tsx:217 not checked anywhere', () => {
    const props = makeProps()
    const { container } = render(
      <MemoryRouter>
        <RolesMatrix {...props} />
      </MemoryRouter>
    )
    expectFixture('chip', 'roles-matrix-not-checked', normalisedHtml(container))
  })
})
