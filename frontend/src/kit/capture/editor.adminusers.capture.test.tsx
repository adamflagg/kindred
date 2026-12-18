// Kit capture 09c (editor): the Users admin fields (role drawer, permission note editor).
// Harness follows PermissionsTab.test.tsx and RoleDrawer.test.tsx. The users and audit searches
// are ToolbarSearch (captured by plan 06).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { RoleDrawer } from '../../components/admin/users/RoleDrawer'
import { makeProps } from '../../components/admin/users/testFixtures'
import { captionSites } from './captionSites'
import { expectFixture } from './fixture'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({
    data: [
      { id: 'o1', codename: 'metrics.geo', description: 'Edited.', base_description: 'Older.' },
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

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('editor capture: admin users', () => {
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
    expectFixture('editor', 'role-drawer-open', captionSites(document.body))
  })
})
