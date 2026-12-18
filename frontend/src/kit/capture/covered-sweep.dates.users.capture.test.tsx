// Kit capture 12c (date): the users table and drawer's date text in two time zones (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { makeProps, USERS } from '../../components/admin/users/testFixtures'
import { expectFixture } from './fixture'
import { useZone, ZONES } from './dateZones'
import { normalisedHtml } from './renderSnapshot'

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
    user: { id: 'u-emma' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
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

import { UserDrawer } from '../../components/admin/users/UserDrawer'
import { UsersTable } from '../../components/admin/users/UsersTable'

describe.each(ZONES)('users dates in %s', (zone, tag) => {
  useZone(zone)

  it('UsersTable last-active and created cells', () => {
    const props = makeProps()
    render(
      <MemoryRouter>
        <UsersTable {...props} />
      </MemoryRouter>
    )
    const rows = USERS.map((u) => screen.queryByTestId(`user-row-${u.id}`)).filter(Boolean)
    expectFixture(
      'date',
      `users-table-268-${tag}`,
      rows.map((r) => normalisedHtml(r!.querySelectorAll('td')[0]!.parentElement!)).join('\n')
    )
  })

  it('UserDrawer facts line', () => {
    const props = makeProps()
    const out = USERS.map((user) => {
      const { container, unmount } = render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <UserDrawer user={user} data={props.data} registry={props.registry} onClose={vi.fn()} />
          </MemoryRouter>
        </QueryClientProvider>
      )
      const facts = container.ownerDocument.querySelector('[data-testid="drawer-facts"]')
      const text = facts ? normalisedHtml(facts) : ''
      unmount()
      return text
    })
    expectFixture('date', `user-drawer-235-${tag}`, out.join('\n'))
  })
})
