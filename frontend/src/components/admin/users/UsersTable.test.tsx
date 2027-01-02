import { AIRY_LIST_SHAPE, litRows, shapeOfTable } from '../../../test/tableShape'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { makeProps } from './testFixtures'
import type { UsersPageProps } from './types'
import { expectOneRow } from '../../../test/listRow'

const mockHasPermission = vi.fn()
let mockIsAdmin = false
let mockCurrentUserId = 'u-emma'

vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: mockHasPermission,
    hasAnyPermission: (...perms: string[]) => perms.some(mockHasPermission),
    isAdmin: mockIsAdmin,
    permissions: [],
  }),
}))
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: mockCurrentUserId },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../../lib/pocketbase', () => ({ pb: { files: { getURL: vi.fn() } } }))
vi.mock('./UserDrawer', () => ({
  UserDrawer: ({ user }: { user: { id: string } }) => (
    <div data-testid="user-drawer">{user.id}</div>
  ),
}))

const { UsersTable } = await import('./UsersTable')

function renderTable(
  url: Partial<UsersPageProps['url']> = {},
  mutate?: (props: UsersPageProps) => void
) {
  const props = makeProps(url)
  mutate?.(props)
  render(
    <MemoryRouter>
      <UsersTable {...props} />
    </MemoryRouter>
  )
  return props
}

beforeEach(() => {
  mockHasPermission.mockReset()
  mockIsAdmin = false
  mockCurrentUserId = 'u-emma'
})

describe('UsersTable', () => {
  it('ignores a ?role= for a role that no longer exists instead of filtering to nobody', () => {
    renderTable({ roleId: 'r-deleted' })
    expect(screen.queryByTestId('role-filter')).not.toBeInTheDocument()
    expect(screen.getByTestId('users-toolbar')).toHaveTextContent('1–15 of 20')
  })

  it('shows the empty state when there are no users at all', () => {
    const props = makeProps()
    props.data = { ...props.data, users: [], held: new Map() }
    render(
      <MemoryRouter>
        <UsersTable {...props} />
      </MemoryRouter>
    )
    expect(
      screen.getByText('Users will appear here after signing in via Pocket ID')
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows Executive-split buckets whose counts sum to All', () => {
    renderTable()
    for (const [label, n] of [
      ['All', 20],
      ['Admin', 1],
      ['Executive', 1],
      ['Other roles', 1],
      ['No role', 17],
    ] as const) {
      expect(
        screen.getByRole('button', { name: new RegExp(`^${label}\\s*${n}$`) })
      ).toBeInTheDocument()
    }
  })

  it('names the Executive filter as that role is named now', () => {
    renderTable({}, ({ data }) => {
      data.roles.find((r) => r.id === 'r-exec')!.name = 'Directors'
    })
    const filters = within(screen.getByRole('group', { name: 'Show' }))
    expect(filters.getByRole('button', { name: /^Directors\s*1$/ })).toBeInTheDocument()
    expect(filters.queryByRole('button', { name: /^Executive/ })).not.toBeInTheDocument()
  })

  it('drops the Executive filter with its role, from an old link too', () => {
    renderTable({ bucket: 'exec' }, ({ data }) => {
      data.roles = data.roles.filter((r) => r.id !== 'r-exec')
      const bunking = data.roleLikes.filter((r) => r.id === 'r-bunk')
      data.held = new Map(data.held).set('u-emma', bunking).set('u-admin', [])
    })
    expect(
      within(screen.getByRole('group', { name: 'Show' }))
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['All 20', 'Admin 1', 'Other roles 2', 'No role 17'])
    expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('users-toolbar')).toHaveTextContent('1–15 of 20')
  })

  it('pages at 15 with the pager in the toolbar', () => {
    renderTable()
    expect(screen.getByTestId('users-toolbar')).toHaveTextContent('1–15 of 20')
    expect(screen.getAllByTestId(/^user-row-/)).toHaveLength(15)
  })

  it('is one row: whom to show, the key, the page, then the small search at the right', () => {
    renderTable()
    const search = screen.getByPlaceholderText('Search name or email')
    expectOneRow(
      screen.getByRole('button', { name: /^All/ }),
      screen.getByText('8–45 days'),
      screen.getByTestId('users-pager'),
      search
    )
    expect(search).toHaveClass('h-[26px]')
  })

  it('rules the pager off from the freshness legend', () => {
    renderTable()
    expect(screen.getByTestId('users-pager')).toHaveClass('border-l')
  })

  it('shows an initial avatar in each row', () => {
    renderTable()
    expect(screen.getAllByTestId('user-avatar')).toHaveLength(15)
  })

  it('clamps the page when a search shrinks the list (Review Focus 1)', async () => {
    renderTable({ page: 2 })
    await userEvent.type(screen.getByPlaceholderText('Search name or email'), 'garcia')
    expect(screen.getAllByTestId(/^user-row-/)).toHaveLength(1)
    expect(screen.getByTestId('users-toolbar')).toHaveTextContent('1–1 of 1')
  })

  it('shows a specific role as a removable chip', async () => {
    const { url } = renderTable({ roleId: 'r-bunk' })
    expect(
      screen.getByText('Bunking Staff', { selector: '[data-testid="role-filter"] b' })
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear role filter' }))
    expect(url.setRole).toHaveBeenCalledWith(null)
  })

  it('says why a row cannot be managed, and ignores the click (U9, Review Focus 5)', async () => {
    mockHasPermission.mockReturnValue(true)
    renderTable()
    const adminRow = screen.getByTestId('user-row-u-admin')
    expect(adminRow).toHaveTextContent('Admin')
    await userEvent.click(adminRow)
    expect(screen.queryByTestId('user-drawer')).not.toBeInTheDocument()
    await userEvent.click(screen.getByTestId('user-row-u-liam'))
    expect(screen.getByTestId('user-drawer')).toHaveTextContent('u-liam')
  })

  it('shows Last active to somebody without a role (ruling 311)', () => {
    mockHasPermission.mockReturnValue(false)
    renderTable()
    expect(screen.getByRole('columnheader', { name: 'Last active' })).toBeInTheDocument()
    expect(screen.getByTestId('last-active-u-emma')).toHaveTextContent(/ago$/)
    expect(screen.getByTestId('last-active-u-olivia')).toHaveTextContent('Never')
  })

  it('opens the drawer with Enter when a manageable row name button is focused', async () => {
    mockHasPermission.mockImplementation((perm: string) => perm === 'users.manage')
    renderTable()
    const row = screen.getByTestId('user-row-u-liam')
    const btn = within(row).getByRole('button', { name: /Liam Garcia/ })
    btn.focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('user-drawer')).toHaveTextContent('u-liam')
  })

  it('renders a non-manageable row with no button at all', () => {
    mockHasPermission.mockReturnValue(false)
    renderTable()
    expect(screen.queryByRole('button', { name: /Liam Garcia/ })).not.toBeInTheDocument()
  })

  it('lets an admin open a row', async () => {
    mockIsAdmin = true
    renderTable()
    await userEvent.click(screen.getByTestId('user-row-u-liam'))
    expect(screen.getByTestId('user-drawer')).toHaveTextContent('u-liam')
  })

  it("does not make the current user's own row manageable", async () => {
    mockHasPermission.mockImplementation((perm: string) => perm === 'users.manage')
    renderTable()
    const own = screen.getByTestId('user-row-u-emma')
    expect(within(own).queryByRole('button', { name: /Emma Johnson/ })).not.toBeInTheDocument()
    await userEvent.click(own)
    expect(screen.queryByTestId('user-drawer')).not.toBeInTheDocument()
  })

  it('makes no row manageable without users.manage', async () => {
    mockHasPermission.mockReturnValue(false)
    renderTable()
    for (const row of screen.getAllByTestId(/^user-row-/)) {
      const id = row.getAttribute('data-testid')?.replace('user-row-', '')
      expect(within(row).queryByTestId(`manage-${String(id)}`)).not.toBeInTheDocument()
    }
    await userEvent.click(screen.getByTestId('user-row-u-liam'))
    expect(screen.queryByTestId('user-drawer')).not.toBeInTheDocument()
  })

  it('marks no bucket active while a specific role filters the list (#11)', () => {
    renderTable({ roleId: 'r-bunk' })
    for (const label of ['All', 'Admin', 'Executive', 'Other roles', 'No role']) {
      expect(
        screen.getByRole('button', { name: new RegExp(`^${label}\\s*\\d+$`) })
      ).toHaveAttribute('aria-pressed', 'false')
    }
  })

  it('marks the active bucket pressed when no role filters', () => {
    renderTable({ bucket: 'admin' })
    expect(screen.getByRole('button', { name: /^Admin/ })).toHaveAttribute('aria-pressed', 'true')
  })

  // Owner, 2026-12-31: "users with a bit more air lines only figures works".
  it('is a list with air: grey heads and no line between columns', () => {
    renderTable()
    expect(shapeOfTable(screen.getByRole('table'))).toEqual(AIRY_LIST_SHAPE)
  })

  it('writes its heads as every list does, not in capitals', () => {
    renderTable()
    for (const button of screen.getByRole('table').querySelectorAll('thead button'))
      expect(button.className).not.toMatch(/uppercase/)
  })

  it('lights only the rows a click opens', () => {
    mockHasPermission.mockImplementation((perm: string) => perm === 'users.manage')
    renderTable()
    const rows = screen.getAllByTestId(/^user-row-/)
    const opens = rows.filter((r) => r.querySelector('[data-testid^="manage-"]'))
    expect(opens.length).toBeGreaterThan(0)
    expect(opens.length).toBeLessThan(rows.length)
    expect(litRows(rows)).toEqual(opens)
  })

  it('marks the row whose drawer is open (#12)', async () => {
    mockHasPermission.mockImplementation((perm: string) => perm === 'users.manage')
    renderTable()
    const row = screen.getByTestId('user-row-u-liam')
    expect(row).not.toHaveAttribute('data-selected')
    await userEvent.click(row)
    expect(row).toHaveAttribute('data-selected', 'true')
  })

  it('tells a viewer without users.manage that rows are view only (#20)', () => {
    mockHasPermission.mockReturnValue(false)
    renderTable()
    expect(screen.getByTestId('user-row-u-liam')).toHaveTextContent('View only')
    expect(screen.getByTestId('user-row-u-admin')).not.toHaveTextContent('View only')
  })

  it('bolds only the numbers in the range text (owner ruling 1)', () => {
    renderTable()
    const pager = screen.getByTestId('users-pager')
    expect([...pager.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['1–15', '20'])
  })

  it('keys the 8–45 day grey dot in the freshness legend (#22)', () => {
    renderTable()
    expect(screen.getByTestId('users-toolbar')).toHaveTextContent('8–45 days')
  })

  it('has a Joined column header', () => {
    renderTable()
    expect(screen.getByRole('columnheader', { name: 'Joined' })).toBeInTheDocument()
  })

  const shownIds = () =>
    screen
      .getAllByTestId(/^user-row-/)
      .map((r) => r.getAttribute('data-testid')?.replace('user-row-', ''))

  it('sorts the whole list before paging, not just the page on screen', () => {
    renderTable({ sort: { key: 'person', dir: 'desc' } })
    expect(shownIds().slice(0, 3)).toEqual(['u-admin', 'u-p16', 'u-p15'])
  })

  it('asks for a sort when any column header is clicked', async () => {
    const { url } = renderTable()
    for (const [label, key] of [
      ['Person', 'person'],
      ['Email', 'email'],
      ['Roles', 'roles'],
      ['Last active', 'last_active'],
      ['Joined', 'joined'],
    ] as const) {
      const header = screen.getByRole('columnheader', { name: label })
      await userEvent.click(within(header).getByRole('button'))
      expect(url.toggleSort).toHaveBeenLastCalledWith(key)
    }
  })

  it('marks only the sorted column, with its direction', () => {
    renderTable({ sort: { key: 'joined', dir: 'desc' } })
    expect(screen.getByRole('columnheader', { name: 'Joined' })).toHaveAttribute(
      'aria-sort',
      'descending'
    )
    expect(screen.getByRole('columnheader', { name: 'Person' })).not.toHaveAttribute('aria-sort')
    const arrowOf = (name: string) =>
      screen.getByRole('columnheader', { name }).querySelector('button svg')
    expect(arrowOf('Joined')).not.toHaveClass('opacity-0')
    expect(arrowOf('Person')).toHaveClass('opacity-0')
  })

  it('sorts by Last active for somebody without a role', () => {
    mockHasPermission.mockReturnValue(false)
    renderTable({ sort: { key: 'last_active', dir: 'desc' } })
    expect(shownIds().slice(0, 3)).toEqual(['u-admin', 'u-emma', 'u-liam'])
    expect(screen.getByRole('columnheader', { name: 'Last active' })).toHaveAttribute(
      'aria-sort',
      'descending'
    )
  })

  it("shows a person's role chips A to Z, not in the order they were given", () => {
    renderTable()
    const chips = within(screen.getByTestId('user-row-u-emma')).getAllByRole('button')
    expect(chips.map((c) => c.textContent)).toEqual(['Bunking Staff', 'Executive'])
  })
})
