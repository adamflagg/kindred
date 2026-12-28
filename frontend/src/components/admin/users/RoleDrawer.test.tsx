import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ClientResponseError } from 'pocketbase'
import { makeProps, REGISTRY } from './testFixtures'
import { withPermissionNames } from '../../../utils/permissionNames'
import { KIT_LINK_SM_DANGER } from '../../../kit/tokens'
import { queryKeys } from '../../../utils/queryKeys'

let mockIsAdmin = true
let mockOverrides: Array<Record<string, string>> | undefined = undefined
const create = vi.fn()
const update = vi.fn()
const remove = vi.fn()

vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: mockIsAdmin,
    permissions: [],
  }),
}))
vi.mock('../../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: mockOverrides }),
}))
vi.mock('../../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      create: (...a: unknown[]) => create(...a),
      update: (...a: unknown[]) => update(...a),
      delete: (...a: unknown[]) => remove(...a),
    }),
  },
}))

const { RoleDrawer } = await import('./RoleDrawer')

type Props = ReturnType<typeof makeProps>

function renderRoleDrawer(
  roleId: string | null,
  opts: { noRegistry?: boolean; mutate?: (p: Props) => void } = {}
) {
  const props = makeProps()
  opts.mutate?.(props)
  const registry = opts.noRegistry
    ? ({ data: undefined, isLoading: true, error: null } as unknown as Props['registry'])
    : props.registry
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const onClose = vi.fn()
  const onCreated = vi.fn()
  const setRole = props.url.setRole as ReturnType<typeof vi.fn>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RoleDrawer
          roleId={roleId}
          data={props.data}
          registry={registry}
          url={props.url}
          onClose={onClose}
          onCreated={onCreated}
        />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { invalidate, onClose, onCreated, setRole }
}

beforeEach(() => {
  mockIsAdmin = true
  mockOverrides = undefined
  create.mockReset().mockResolvedValue({ id: 'r-new' })
  update.mockReset().mockResolvedValue({})
  remove.mockReset().mockResolvedValue(true)
})

describe('RoleDrawer', () => {
  it('view mode shows description, holders and permissions by area; Edit only for admins', () => {
    mockIsAdmin = false
    renderRoleDrawer('r-exec')
    expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
    expect(screen.getByText('Executive access')).toBeInTheDocument()
    expect(screen.getByText('Geographic data')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Manage › Geo Data/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit role' })).not.toBeInTheDocument()
  })

  it('view mode shows holders with avatars and flags a permission nothing checks (#14)', () => {
    renderRoleDrawer('r-exec', {
      mutate: (p) => {
        p.data.roles.find((r) => r.id === 'r-exec')!.permissions.push('metrics.financial')
      },
    })
    const drawer = screen.getByTestId('role-drawer')
    expect(within(drawer).getAllByTestId('user-avatar').length).toBeGreaterThan(0)
    expect(drawer).toHaveTextContent('not checked anywhere')
  })

  it('heads the editor "Edit {role}" with what saving does (#13)', async () => {
    renderRoleDrawer('r-exec')
    const drawer = screen.getByTestId('role-drawer')
    expect(drawer).not.toHaveTextContent('Edit Executive')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    expect(drawer).toHaveTextContent('Edit Executive')
    expect(drawer).toHaveTextContent('Changes apply to everyone who holds it, when you save')
  })

  it('flags "not checked anywhere" in the editor too (#16)', async () => {
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    expect(screen.getByRole('checkbox', { name: /Financial projections/ })).toBeInTheDocument()
    expect(screen.getByTestId('role-drawer')).toHaveTextContent('not checked anywhere')
  })

  it('marks a lost permission in the impact list with the minus icon (#22)', async () => {
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Geographic data/ }))
    const footer = screen.getByTestId('role-footer')
    expect(footer.querySelector('li svg.lucide-minus')).not.toBeNull()
    expect(
      within(footer).getByRole('button', { name: 'Save changes' }).querySelector('svg.lucide-check')
    ).not.toBeNull()
  })

  it('shows the holders in Users on request', async () => {
    const { setRole } = renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: /Show in Users/ }))
    expect(setRole).toHaveBeenCalledWith('r-exec')
  })

  it('does not open the editor for a non-admin, even when creating', () => {
    mockIsAdmin = false
    renderRoleDrawer(null)
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
  })

  it('keeps the sticky footer opaque while editing (the tint must not be the background)', async () => {
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Google Sheets export/ }))
    const footer = screen.getByTestId('role-footer')
    expect(footer.className).toContain('bg-card')
    expect(footer.className).not.toContain('bg-primary/5')
  })

  it('editing shows live impact in the footer (R4b)', async () => {
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Bunking and housing/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Google Sheets export/ }))
    const footer = screen.getByTestId('role-footer')
    expect(footer).toHaveTextContent('2 changes: + Google Sheets export · − Bunking and housing')
    expect(footer).toHaveTextContent(
      'Bunking and housing: nobody loses it; Emma Johnson keeps it through another role'
    )
    expect(footer).toHaveTextContent('Google Sheets export: Emma Johnson gains it')
    expect(update).not.toHaveBeenCalled()
  })

  it('saves the edited permissions in registry order and invalidates roles', async () => {
    const { invalidate } = renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Google Sheets export/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(update).toHaveBeenCalledWith(
      'r-exec',
      expect.objectContaining({
        permissions: ['bunking.manage', 'metrics.geo', 'sheets.export', 'users.manage'],
      })
    )
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.roles() }))
  })

  it('uses description overrides from the hook (R4)', async () => {
    mockOverrides = [
      {
        id: 'o1',
        codename: 'metrics.geo',
        description: 'Staff-worded geo text.',
        base_description: 'See and edit the geographic data behind the maps.',
      },
    ]
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    expect(screen.getByText('Staff-worded geo text.')).toBeInTheDocument()
    expect(screen.getByText("Give and remove other staff's roles.")).toBeInTheDocument()
  })

  it('names a permission as an admin named it: the list, the editor and who gains it', async () => {
    renderRoleDrawer('r-fin', {
      mutate: (p) => {
        const names = [
          { codename: 'financial_aid.view', name: 'Aid details' },
          { codename: 'sheets.export', name: 'Spreadsheets' },
        ]
        p.registry = { ...p.registry, data: withPermissionNames(REGISTRY, names) }
        p.data.roles.find((r) => r.id === 'r-fin')!.permissions = ['sheets.export']
      },
    })
    expect(screen.getByTestId('role-drawer')).toHaveTextContent('Spreadsheets')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Aid details/ }))
    const footer = screen.getByTestId('role-footer')
    expect(footer).toHaveTextContent('+ Aid details')
    expect(footer).toHaveTextContent('Camperships: aid details:')
    expect(screen.getByTestId('role-drawer')).not.toHaveTextContent(/family detail/i)
  })

  it('does not badge a system role in the title', () => {
    renderRoleDrawer('r-bunk')
    expect(screen.queryByText(/^System$/)).not.toBeInTheDocument()
  })

  it('lets every role be deleted, after naming who loses it', async () => {
    renderRoleDrawer('r-bunk')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    expect(screen.getByTestId('role-drawer')).not.toHaveTextContent(/system/i)
    await userEvent.click(screen.getByRole('button', { name: /Delete this role/ }))
    expect(
      screen.getByText('Delete Bunking Staff? Emma Johnson, Liam Garcia will lose it.')
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete role' }))
    expect(remove).toHaveBeenCalledWith('r-bunk')
  })

  it.each(['r-bunk', 'r-exec', null])('shows no slug to type (%s)', async (roleId) => {
    renderRoleDrawer(roleId)
    if (roleId) await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    expect(screen.getByLabelText('Name')).toBeInTheDocument()
    expect(screen.getByTestId('role-drawer')).not.toHaveTextContent(/slug/i)
  })

  it('a renamed role keeps the slug it was made with', async () => {
    renderRoleDrawer('r-bunk')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.type(screen.getByLabelText('Name'), ' Team')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(update).toHaveBeenCalledTimes(1)
    const [id, form] = update.mock.calls[0] as [string, Record<string, unknown>]
    expect(id).toBe('r-bunk')
    expect(form).toMatchObject({ name: 'Bunking Staff Team' })
    expect(form).not.toHaveProperty('slug')
  })

  it('asks before deleting a role, inside the drawer', async () => {
    const { invalidate, onClose } = renderRoleDrawer('r-fin')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('button', { name: /Delete this role/ }))
    expect(screen.getByText(/Delete Finance\?/)).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Delete role' }))
    expect(remove).toHaveBeenCalledWith('r-fin')
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.roles() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.userRoles() })
  })

  it('writes "Delete this role" in red', async () => {
    renderRoleDrawer('r-fin')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    expect(screen.getByRole('button', { name: /Delete this role/ })).toHaveClass(
      ...KIT_LINK_SM_DANGER.split(' ')
    )
  })

  it('"Keep it" backs out of a delete', async () => {
    renderRoleDrawer('r-fin')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('button', { name: /Delete this role/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(screen.getByRole('button', { name: /Delete this role/ })).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
  })

  it('a new role takes its slug from the name', async () => {
    const { onCreated } = renderRoleDrawer(null)
    expect(screen.getByRole('button', { name: 'Create role' })).toBeDisabled()
    expect(screen.getByTestId('role-footer')).toHaveTextContent('Give it a name')
    await userEvent.type(screen.getByLabelText('Name'), 'Office Staff')
    await userEvent.click(screen.getByRole('checkbox', { name: /Google Sheets export/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Create role' }))
    expect(create).toHaveBeenCalledWith({
      name: 'Office Staff',
      slug: 'office-staff',
      description: '',
      permissions: ['sheets.export'],
      is_system: false,
    })
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith('r-new'))
  })

  // Nobody sees the slug, so an error about it would be one nobody could fix.
  it.each([
    ['Hiring Team', 'hiring-team-2'], // free as a name: the role that had it was renamed
    ['Finance', 'finance-3'],
    ['日本', 'role'],
  ])('gives a new role "%s" a slug no other role has', async (name, slug) => {
    renderRoleDrawer(null, {
      mutate: (p) => {
        p.data.roles.find((r) => r.id === 'r-empty')!.name = 'Recruiters'
        p.data.roles.push({ ...p.data.roles[2]!, id: 'r-fin2', name: 'Money', slug: 'finance-2' })
      },
    })
    await userEvent.type(screen.getByLabelText('Name'), name)
    await userEvent.click(screen.getByRole('button', { name: 'Create role' }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name, slug }))
  })

  it('keeps the editor and says so when a save fails', async () => {
    update.mockRejectedValue(new Error('Server said no'))
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Google Sheets export/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText(/Couldn't save: Server said no/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Google Sheets export/ })).toBeChecked()
  })

  const refusedField = (field: string, code: string, message: string) =>
    new ClientResponseError({
      status: 400,
      response: { message: 'Failed to update record.', data: { [field]: { code, message } } },
    })

  it.each([
    ['name', 'validation_not_unique', 'Value must be unique.', 'another role has this name'],
    ['name', 'validation_required', 'Cannot be blank.', 'the role needs a name'],
    ['permissions', 'validation_required', 'Cannot be blank.', 'no permissions are chosen'],
  ])('a save refused over its %s (%s) says so', async (field, code, message, says) => {
    update.mockRejectedValue(refusedField(field, code, message))
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Google Sheets export/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText(new RegExp(`Couldn't save: ${says}\\.`))).toBeInTheDocument()
  })

  it('keeps the delete box and says so when a delete fails', async () => {
    remove.mockRejectedValue(new Error('Still in use'))
    const { onClose } = renderRoleDrawer('r-fin')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('button', { name: /Delete this role/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete role' }))
    expect(await screen.findByText(/Couldn't delete: Still in use/)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText(/Delete Finance\?/)).toBeInTheDocument()
  })

  it('renders with an unresolved registry: bare codenames, role order kept', async () => {
    renderRoleDrawer('r-exec', { noRegistry: true })
    expect(screen.getByText('metrics.geo')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /metrics\.geo/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /metrics\.geo/ }))
    await userEvent.type(screen.getByLabelText('Description'), '!')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(update).toHaveBeenCalledWith(
      'r-exec',
      expect.objectContaining({ permissions: ['bunking.manage', 'metrics.geo', 'users.manage'] })
    )
  })

  it('counts only permissions the registry knows, so n never exceeds the total', async () => {
    renderRoleDrawer('r-exec', {
      mutate: (p) => {
        p.data.roles.find((r) => r.id === 'r-exec')!.permissions.push('legacy.gone')
      },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    expect(screen.getByText('3 of 7')).toBeInTheDocument()
  })

  it('names three people and then "and N more" in an impact line', async () => {
    renderRoleDrawer('r-exec', {
      mutate: (p) => {
        const exec = p.data.roleLikes.find((r) => r.id === 'r-exec')!
        for (const id of ['u-p1', 'u-p2', 'u-p3', 'u-p4']) p.data.held.set(id, [exec])
      },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Geographic data/ }))
    expect(screen.getByTestId('role-footer')).toHaveTextContent(
      'Geographic data: Emma Johnson, Person 01, Person 02 and 2 more lose it'
    )
  })

  it('tints the footer on an inner layer, only while the edit is valid', async () => {
    renderRoleDrawer('r-exec')
    await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    const footer = screen.getByTestId('role-footer')
    const layer = footer.firstElementChild as HTMLElement
    expect(layer.className).not.toContain('bg-primary/5')
    await userEvent.click(screen.getByRole('checkbox', { name: /Google Sheets export/ }))
    expect(layer.className).toContain('bg-primary/5')
    expect(footer.className).toContain('bg-card')
  })
})
