// Commit A for plan 01, Users group: the System Access band tabs and the user bucket switch, pinned on the
// unmigrated code. Mocks follow Users.test.tsx and admin/users/UsersTable.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { makeProps } from '../../components/admin/users/testFixtures'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => false,
    hasAnyPermission: () => false,
    isAdmin: false,
    permissions: [],
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))

const mockUsers = [
  {
    id: 'user-1',
    name: 'Emma Johnson',
    email: 'emma@example.com',
    is_admin: false,
    created: '2026-01-01',
    last_login: '2026-03-17 10:30:00.000Z',
  },
  {
    id: 'user-2',
    name: 'Liam Garcia',
    email: 'liam@example.com',
    is_admin: false,
    created: '2026-01-02',
    last_login: '2026-03-16 08:00:00.000Z',
  },
  {
    id: 'user-admin',
    name: 'Olivia Chen',
    email: 'olivia@example.com',
    is_admin: true,
    created: '2026-01-03',
    last_login: '2026-03-17 12:00:00.000Z',
  },
]

vi.mock('../../hooks/usePermissionRegistry', () => ({
  usePermissionRegistry: () => ({
    data: { permissions: [], areas: [], admin_only: [], total: 11 },
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: [] }),
  useSaveDescription: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getList: vi.fn().mockResolvedValue({ items: name === 'users' ? mockUsers : [] }),
      getFullList: vi.fn().mockResolvedValue([]),
    }),
    files: { getURL: vi.fn() },
  },
}))
vi.mock('../../components/admin/users/UserDrawer', () => ({
  UserDrawer: () => <div data-testid="user-drawer" />,
}))

const Users = (await import('../../components/Users')).default
const { UsersTable } = await import('../../components/admin/users/UsersTable')

describe('plan 01 capture: Users', () => {
  it('page-tabs: the band tabs while loading, then loaded', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/users']}>
          <Users />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const row = () => screen.getByRole('button', { name: /^Users/ }).parentElement!
    expectFixture('page-tabs', 'users-loading', normalisedOuterHtml(row()))
    expect(
      await screen.findByRole('button', { name: /Users\s*3/ }, CAPTURE_WAIT)
    ).toBeInTheDocument()
    expectFixture('page-tabs', 'users-loaded', normalisedOuterHtml(row()))
  })

  it('switch: the user bucket buttons', () => {
    const props = makeProps()
    const view = render(
      <MemoryRouter>
        <UsersTable {...props} />
      </MemoryRouter>
    )
    const first = view.container.querySelector('button[aria-pressed]')
    expect(first).not.toBeNull()
    expectFixture('switch', 'users-buckets', normalisedOuterHtml(first!.parentElement!))
  })
})
