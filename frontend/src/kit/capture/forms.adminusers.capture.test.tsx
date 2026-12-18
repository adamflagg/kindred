// Kit capture 09a (checkbox): UserDrawer and RoleDrawer role/permission boxes. Harness follows
// UserDrawer.test.tsx and RoleDrawer.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { RoleDrawer } from '../../components/admin/users/RoleDrawer'
import { makeProps, USERS } from '../../components/admin/users/testFixtures'
import { UserDrawer } from '../../components/admin/users/UserDrawer'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: undefined }),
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

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('checkbox capture: admin users', () => {
  it('UserDrawer.open', () => {
    const props = makeProps()
    const user = USERS.find((u) => u.id === 'u-emma')!
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <UserDrawer user={user} data={props.data} registry={props.registry} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture('checkbox', 'user-drawer-open', boxSites(document.body))
  })

  it('RoleDrawer.open', async () => {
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
    expectFixture('checkbox', 'role-drawer-open', boxSites(document.body))
  })
})
