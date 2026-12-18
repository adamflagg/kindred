// Commit A for plan 06 (toolbars): the Users table toolbar (plain and with a role filter) and the Roles matrix
// head row, pinned on the unmigrated code. Mocks follow admin/users/UsersTable.test.tsx and RolesMatrix.test.tsx.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { makeProps } from '../../components/admin/users/testFixtures'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-admin' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../lib/pocketbase', () => ({ pb: { files: { getURL: vi.fn() } } }))
vi.mock('../../components/admin/users/UserDrawer', () => ({
  UserDrawer: () => <div data-testid="user-drawer" />,
}))
vi.mock('../../components/admin/users/RoleDrawer', () => ({
  RoleDrawer: () => <div data-testid="role-drawer" />,
}))

const { UsersTable } = await import('../../components/admin/users/UsersTable')
const { RolesMatrix } = await import('../../components/admin/users/RolesMatrix')

describe('plan 06 capture: users toolbars', () => {
  it('users-toolbar and users-toolbar-role', () => {
    const plain = render(
      <MemoryRouter>
        <UsersTable {...makeProps()} />
      </MemoryRouter>
    )
    expectFixture('toolbar', 'users-toolbar', outer(screen.getByTestId('users-toolbar')))
    plain.unmount()
    render(
      <MemoryRouter>
        <UsersTable {...makeProps({ roleId: 'r-bunk' })} />
      </MemoryRouter>
    )
    expectFixture('toolbar', 'users-toolbar-role', outer(screen.getByTestId('users-toolbar')))
  })

  it('roles-head', () => {
    render(
      <MemoryRouter>
        <RolesMatrix {...makeProps()} />
      </MemoryRouter>
    )
    const count = screen.getByText(/roles\. Roles bundle permissions/)
    expectFixture('toolbar', 'roles-head', outer(need(count.parentElement, 'roles head')))
  })
})
