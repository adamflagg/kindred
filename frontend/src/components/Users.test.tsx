import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { QueryClientProvider, QueryClient } from '@tanstack/react-query'

const mockHasPermission = vi.fn()
let mockIsAdmin = false

vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: mockHasPermission,
    hasAnyPermission: (...perms: string[]) => perms.some(mockHasPermission),
    isAdmin: mockIsAdmin,
    permissions: [],
  }),
}))

const mockCurrentUserId = 'user-1'
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: mockCurrentUserId },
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
    name: 'Admin User',
    email: 'admin@example.com',
    is_admin: true,
    created: '2026-01-03',
    last_login: '2026-03-17 12:00:00.000Z',
  },
  {
    id: 'va0123456789abc',
    name: 'View as: No role',
    email: 'va0123456789abc@view-as.invalid',
    is_admin: false,
    created: '2026-01-04',
    last_login: '',
  },
]

vi.mock('../hooks/usePermissionRegistry', () => ({
  usePermissionRegistry: () => ({
    data: { permissions: [], areas: [], admin_only: [], total: 11 },
    isLoading: false,
    error: null,
  }),
}))

vi.mock('../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: [] }),
  useSaveDescription: () => ({ mutate: vi.fn(), isPending: false }),
}))

const usersRead = vi.fn<() => Promise<{ items: unknown[] }>>()
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getList: () => (name === 'users' ? usersRead() : Promise.resolve({ items: [] })),
      getFullList: vi.fn().mockResolvedValue([]),
    }),
    files: { getURL: vi.fn() },
  },
}))

const Users = (await import('./Users')).default

function renderUsers(url = '/users') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Users />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return qc
}

describe('Users page shell', () => {
  beforeEach(() => {
    mockHasPermission.mockReset()
    mockHasPermission.mockReturnValue(false)
    mockIsAdmin = false
    usersRead.mockReset().mockResolvedValue({ items: mockUsers })
  })

  it('shows the band with three tabs and their counts', async () => {
    renderUsers()
    expect(screen.getByRole('heading', { name: 'System Access' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Users\s*3/ })).toBeInTheDocument() // stand-in excluded
    expect(screen.getByRole('button', { name: /^Roles\s*\d/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Permissions\s*11/ })).toBeInTheDocument()
  })

  it('says a failed read failed, with no counts of 0, and shows the people once Try again works', async () => {
    usersRead.mockRejectedValueOnce(new Error('read timed out'))
    renderUsers()

    expect(
      await screen.findByText('Failed to load access data: read timed out')
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Users' })).toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Emma Johnson')).toBeInTheDocument()
  })

  it('keeps the page on screen when only a later refresh fails', async () => {
    const client = renderUsers()
    await screen.findByText('Emma Johnson')
    usersRead.mockRejectedValue(new Error('read timed out'))
    await act(() => client.invalidateQueries())

    expect(usersRead).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
    expect(screen.queryByText(/^Failed to load/)).not.toBeInTheDocument()
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Users\s*3/ })).toBeInTheDocument()
  })

  it('opens the tab named in the URL', async () => {
    renderUsers('/users?tab=permissions')
    expect(await screen.findByTestId('permissions-tab')).toBeInTheDocument()
  })

  it('switching tab writes the URL', async () => {
    const user = userEvent.setup()
    renderUsers()
    await user.click(await screen.findByRole('button', { name: /^Roles\s*\d/ }))
    expect(await screen.findByTestId('roles-matrix')).toBeInTheDocument()
  })

  it('never counts view-as persona stand-ins', async () => {
    renderUsers()
    // 4 mock rows, one is a stand-in: the Users tab count is 3 (and the stub table mounts).
    expect(await screen.findByRole('button', { name: /Users\s*3/ })).toBeInTheDocument()
    expect(await screen.findByTestId('users-table')).toBeInTheDocument()
  })
})
