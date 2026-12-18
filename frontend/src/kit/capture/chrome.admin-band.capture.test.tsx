// Commit A for plan 10 (page chrome): the Manage band and the Users band, pinned on the
// unmigrated ManageLayout and Users. Mocks follow components/ManageLayout.test.tsx and
// components/Users.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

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
    user: { id: 'user-1' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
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
      getList: vi.fn().mockResolvedValue({
        items:
          name === 'users'
            ? [
                {
                  id: 'user-1',
                  name: 'Emma Johnson',
                  email: 'emma@example.com',
                  is_admin: false,
                  created: '2026-01-01',
                  last_login: '2026-03-17 10:30:00.000Z',
                },
              ]
            : [],
      }),
      getFullList: vi.fn().mockResolvedValue([]),
    }),
    files: { getURL: vi.fn() },
  },
}))

const { ManageLayout } = await import('../../components/ManageLayout')
const Users = (await import('../../components/Users')).default

function bandOf(container: HTMLElement): string {
  const el = container.querySelector('h1')?.closest('.rounded-xl')
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

describe('plan 10 capture: admin bands', () => {
  it('manage-band', () => {
    const view = render(
      <MemoryRouter initialEntries={['/manage/sync']}>
        <Routes>
          <Route element={<ManageLayout />}>
            <Route path="/manage/sync" element={<div>Content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
    expectFixture('page-head', 'manage-band', bandOf(view.container))
  })

  it('users-band', async () => {
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/users']}>
          <Users />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await screen.findByRole('button', { name: /Users\s*1/ }, CAPTURE_WAIT)
    expectFixture('page-head', 'users-band', bandOf(view.container))
  })
})
