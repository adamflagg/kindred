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

// Stamps at 23:30Z fall on different calendar days in Los Angeles and Auckland, so these
// two captures tell a local-time date apart from a pinned-zone one.
const EDGE_USER = {
  ...USERS[0]!,
  id: 'u-edge',
  is_admin: false,
  name: 'Zone Edge',
  email: 'edge@example.com',
  created: '2026-07-04 23:30:00.000Z',
  last_seen: '2026-07-04 23:30:00.000Z',
  last_login: '2026-07-04 23:30:00.000Z',
} as (typeof USERS)[number]
// First, so the table's 15-row page still shows it.
const CAPTURE_USERS = [EDGE_USER, ...USERS]

describe.each(ZONES)('users dates in %s', (zone, tag) => {
  useZone(zone)

  it('UsersTable last-active and created cells', () => {
    const props = makeProps()
    props.data.users = CAPTURE_USERS
    render(
      <MemoryRouter>
        <UsersTable {...props} />
      </MemoryRouter>
    )
    const rows = CAPTURE_USERS.map((u) => screen.queryByTestId(`user-row-${u.id}`)).filter(Boolean)
    expectFixture(
      'date',
      `users-table-268-${tag}`,
      rows.map((r) => normalisedHtml(r!.querySelectorAll('td')[0]!.parentElement!)).join('\n')
    )
  })

  it('UserDrawer facts line', () => {
    const props = makeProps()
    const out = CAPTURE_USERS.map((user) => {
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
