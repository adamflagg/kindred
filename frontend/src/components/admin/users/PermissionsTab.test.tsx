import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, cleanup, render, screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { ClientResponseError } from 'pocketbase'
import { makeProps, REGISTRY } from './testFixtures'
import { withPermissionNames } from '../../../utils/permissionNames'
import type { UsersPageProps } from './types'

let mockIsAdmin = true
let mockOverrides: Array<{
  id: string
  codename: string
  name?: string
  base_name?: string
  description?: string
  base_description?: string
}> = []
let mockOverridesError = false
let mockOverridesUnread = false
let mockPending = false
let mockCurrentUserId = 'u-admin'
let mockCanManageUsers = false
const mutate = vi.fn()

vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => mockCanManageUsers && p === 'users.manage',
    hasAnyPermission: vi.fn(),
    isAdmin: mockIsAdmin,
    permissions: [],
  }),
}))
vi.mock('../../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({
    data: mockOverridesError || mockOverridesUnread ? undefined : mockOverrides,
    isError: mockOverridesError,
  }),
  useSaveDescription: () => ({ mutate, isPending: mockPending }),
}))

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: mockCurrentUserId } }),
}))
vi.mock('../../../lib/pocketbase', () => ({ pb: { files: { getURL: vi.fn() } } }))
vi.mock('./UserDrawer', () => ({
  UserDrawer: ({ user }: { user: { id: string } }) => (
    <div data-testid="user-drawer">{user.id}</div>
  ),
}))

const { PermissionsTab } = await import('./PermissionsTab')

function renderPerms(
  url: Partial<UsersPageProps['url']> = {},
  overrides: typeof mockOverrides = [],
  tweak?: (p: ReturnType<typeof makeProps>) => void
) {
  mockOverrides = overrides
  const props = makeProps(url)
  // As usePermissionNames hands it over: with the names admins gave.
  props.registry.data = withPermissionNames(
    REGISTRY,
    overrides.map((o) => ({ codename: o.codename, name: o.name ?? '' }))
  )
  tweak?.(props)
  render(
    <MemoryRouter>
      <PermissionsTab {...props} />
    </MemoryRouter>
  )
  return props
}

beforeEach(() => {
  mockIsAdmin = true
  mockOverrides = []
  mockOverridesError = false
  mockOverridesUnread = false
  mockPending = false
  mockCurrentUserId = 'u-admin'
  mockCanManageUsers = false
  mutate.mockReset()
})

describe('PermissionsTab', () => {
  it('renders one card for everybody, one per area, and one for admins only', () => {
    renderPerms()
    expect(screen.getAllByTestId(/^perm-area-/).map((a) => a.dataset['testid'])).toEqual([
      'perm-area-everybody',
      'perm-area-Summer and Weekend',
      'perm-area-Camperships',
      'perm-area-Analytics',
      'perm-area-Manage tools',
      'perm-area-People',
      'perm-area-admins',
    ])
  })

  describe('the whole map: open pages and admin areas too (owner ruling 261)', () => {
    const chip = (name: RegExp) =>
      within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name })

    it('says what everybody can open, how many people that is, and where it is', () => {
      renderPerms()
      const row = screen.getByTestId('access-weekend')
      expect(row).toHaveTextContent('look, not change')
      expect(row).toHaveTextContent('Without the notes and the medical answers.')
      expect(row).toHaveTextContent('Everybody20 people')
      expect(within(row).getByRole('link', { name: 'Weekends' })).toHaveAttribute(
        'href',
        '/weekend/sessions'
      )
    })

    it('says what only admins have; View as has no page to link to', () => {
      renderPerms()
      expect(screen.getByTestId('access-audit')).toHaveTextContent('Admins only1 person')
      const viewAs = screen.getByTestId('access-view-as')
      expect(viewAs).toHaveTextContent('any mix of permissions')
      expect(viewAs).not.toHaveTextContent('Find it in')
      expect(screen.getByTestId('permissions-tab')).toHaveTextContent(
        'Admins can do everything on this list.'
      )
    })

    it('counts the rows of each kind in its filter', () => {
      renderPerms()
      expect(chip(/^All 18$/)).toHaveAttribute('aria-pressed', 'true')
      expect(chip(/^Everybody 5$/)).toBeInTheDocument()
      expect(chip(/^Needs a permission 7$/)).toBeInTheDocument()
      expect(chip(/^Admins only 6$/)).toBeInTheDocument()
    })

    it.each([
      ['everybody', /^Everybody/, 'access-summer'],
      ['permission', /^Needs/, 'perm-metrics.geo'],
      ['admins', /^Admins/, 'access-syncs'],
    ] as const)('%s: the filter shows that kind alone', async (show, name, row) => {
      const props = renderPerms()
      await userEvent.click(chip(name))
      expect(props.url.setShow).toHaveBeenCalledWith(show)
      cleanup()
      renderPerms({ show })
      expect(chip(name)).toHaveAttribute('aria-pressed', 'true')
      for (const id of ['access-summer', 'perm-metrics.geo', 'access-syncs'])
        expect(screen.queryByTestId(id) !== null, id).toBe(id === row)
    })

    it('All takes the filter off', async () => {
      const props = renderPerms({ show: 'admins' })
      await userEvent.click(chip(/^All/))
      expect(props.url.setShow).toHaveBeenCalledWith(null)
    })

    it('a permission that is no use alone says what it needs, by the names on the page', () => {
      const aid = (codename: string, short: string) => ({
        codename,
        short,
        default_short: short,
        label: `Camperships: ${short.toLowerCase()}`,
        area: 'Camperships',
        screens: [{ name: 'Camperships', path: '/aid' }],
        description: `${short}.`,
      })
      renderPerms({}, [], (p) => {
        const reg = p.registry.data
        if (!reg) throw new Error('no registry')
        const view = reg.permissions.find((x) => x.codename === 'financial_aid.view')
        if (view) view.short = 'Aid details'
        reg.permissions.push(
          aid('financial_aid.summary', 'Totals only'),
          aid('financial_aid.casework', 'Casework'),
          aid('financial_aid.grantors', 'Grantors')
        )
      })
      expect(screen.getByTestId('perm-financial_aid.casework')).toHaveTextContent(
        'Needs Aid details too'
      )
      expect(screen.getByTestId('perm-financial_aid.grantors')).toHaveTextContent(
        /Needs Aid details\s*or Totals only/
      )
      expect(screen.getByTestId('perm-financial_aid.summary')).not.toHaveTextContent('Needs')
      expect(screen.getByTestId('perm-metrics.geo')).not.toHaveTextContent('Needs')
    })

    it('somebody who is no admin reads the same map, with nothing to edit', () => {
      mockIsAdmin = false
      renderPerms()
      expect(screen.getByTestId('access-roles')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Rename|Edit/ })).not.toBeInTheDocument()
    })
  })

  it('shows description, a ruled "Find it in" subsection with links, roles and people (M3, M5)', () => {
    renderPerms()
    const row = screen.getByTestId('perm-metrics.geo')
    expect(within(row).getByRole('link', { name: /Manage › Geo Data/ })).toHaveAttribute(
      'href',
      '/manage/geo'
    )
    expect(row).toHaveTextContent('Find it in')
    expect(
      within(screen.getByTestId('perm-metrics.financial')).getByText('No screen yet')
    ).toBeInTheDocument()
    expect(screen.getByTestId('perm-metrics.financial')).toHaveTextContent('Not checked anywhere')
    expect(screen.getByTestId('perm-bunking.manage')).toHaveTextContent('2 people')
  })

  it("a role chip opens the Roles tab with that role's drawer", async () => {
    const props = renderPerms()
    await userEvent.click(
      within(screen.getByTestId('perm-bunking.manage')).getByRole('button', { name: 'Executive' })
    )
    expect(props.url.setTab).toHaveBeenCalledWith('roles', 'r-exec')
  })

  it('scrolls inside its own box with sticky area headings (M2)', () => {
    renderPerms()
    expect(screen.getByTestId('perm-scroll').className).toMatch(/overflow-y-auto/)
    expect(screen.getByText('Analytics', { selector: 'h3' }).className).toMatch(/sticky/)
  })

  it('measures maxHeight and re-measures on resize, removing the listener on unmount', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    mockOverrides = []
    const props = makeProps()
    const { unmount } = render(
      <MemoryRouter>
        <PermissionsTab {...props} />
      </MemoryRouter>
    )
    const box = screen.getByTestId('perm-scroll')
    expect(box.style.maxHeight).toBe(`${Math.max(240, window.innerHeight - 24)}px`)
    Object.defineProperty(window, 'innerHeight', { value: 500, configurable: true })
    fireEvent(window, new Event('resize'))
    expect(box.style.maxHeight).toBe('476px')
    expect(add).toHaveBeenCalledWith('resize', expect.any(Function))
    unmount()
    const handler = add.mock.calls.find((c) => c[0] === 'resize')?.[1]
    expect(remove).toHaveBeenCalledWith('resize', handler)
    add.mockRestore()
    remove.mockRestore()
    Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true })
  })

  it('admins edit in place; blank resets to default (M6, Review Focus 2)', async () => {
    mockIsAdmin = true
    renderPerms({}, [
      { id: 'o1', codename: 'metrics.geo', description: 'Edited.', base_description: 'Older.' },
    ])
    const row = screen.getByTestId('perm-metrics.geo')
    expect(row).toHaveTextContent('Edited')
    expect(row).toHaveTextContent('Default changed')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit description' }))
    const box = within(row).getByRole('textbox')
    await userEvent.clear(box)
    await userEvent.type(box, '   ')
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }))
    expect(mutate).toHaveBeenCalledWith(
      {
        kind: 'update',
        id: 'o1',
        values: { description: '', base_description: '', base_name: 'Geographic data' },
      },
      expect.anything()
    )
  })

  it('saving an unchanged default with no override skips the write but closes the editor', async () => {
    renderPerms()
    const row = screen.getByTestId('perm-metrics.geo')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit description' }))
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }))
    expect(mutate).not.toHaveBeenCalled()
    expect(within(row).queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('a successful save closes the editor', async () => {
    mutate.mockImplementation((_w, opts) => opts.onSuccess())
    renderPerms()
    const row = screen.getByTestId('perm-metrics.geo')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit description' }))
    const box = within(row).getByRole('textbox')
    await userEvent.clear(box)
    await userEvent.type(box, 'Plain words.')
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }))
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'create', codename: 'metrics.geo' }),
      expect.anything()
    )
    expect(within(row).queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('a failed save keeps the editor open with its text and shows an error', async () => {
    mutate.mockImplementation((_w, opts) => opts.onError(new Error('rule refused')))
    renderPerms()
    const row = screen.getByTestId('perm-metrics.geo')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit description' }))
    const box = within(row).getByRole('textbox')
    await userEvent.clear(box)
    await userEvent.type(box, 'Plain words.')
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }))
    expect(within(row).getByRole('textbox')).toHaveValue('Plain words.')
    expect(row).toHaveTextContent("Couldn't save: rule refused")
  })

  it('a failed reset shows an error on that row and clears on the next attempt', async () => {
    mutate.mockImplementation((_w, opts) => opts.onError(new Error('rule refused')))
    renderPerms({}, [
      { id: 'o1', codename: 'metrics.geo', description: 'Edited.', base_description: 'x' },
    ])
    const row = screen.getByTestId('perm-metrics.geo')
    await userEvent.click(within(row).getByRole('button', { name: 'Reset to default' }))
    expect(row).toHaveTextContent("Couldn't reset: rule refused.")
    expect(screen.getByTestId('perm-bunking.manage')).not.toHaveTextContent("Couldn't")
    mutate.mockImplementation(() => {})
    await userEvent.click(within(row).getByRole('button', { name: 'Reset to default' }))
    expect(row).not.toHaveTextContent("Couldn't reset")
  })

  it('a save that ends after another edit was opened leaves that one open', async () => {
    let done = () => {}
    mutate.mockImplementation((_w, opts) => {
      done = opts.onSuccess
    })
    renderPerms()
    const geo = screen.getByTestId('perm-metrics.geo')
    await userEvent.click(within(geo).getByRole('button', { name: 'Edit description' }))
    await userEvent.type(within(geo).getByRole('textbox'), ' And more.')
    await userEvent.click(within(geo).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(geo).getByRole('button', { name: 'Rename' }))
    act(() => done())
    expect(within(geo).getByRole('textbox', { name: 'Name' })).toHaveValue('Geographic data')
  })

  it('an error goes when the next save has nothing to write', async () => {
    mutate.mockImplementation((_w, opts) => opts.onError(new Error('boom')))
    renderPerms()
    const row = screen.getByTestId('perm-metrics.geo')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit description' }))
    const box = within(row).getByRole('textbox')
    await userEvent.type(box, ' And more.')
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }))
    expect(row).toHaveTextContent("Couldn't save: boom.")
    await userEvent.clear(box)
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }))
    expect(within(row).queryByRole('textbox')).not.toBeInTheDocument()
    expect(row).not.toHaveTextContent("Couldn't save")
  })

  it('offers no editing until the changed names and words are read', () => {
    renderPerms({}, undefined, () => {
      mockOverridesUnread = true
    })
    expect(screen.queryByRole('button', { name: 'Edit description' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument()
  })

  it('opening the editor clears a row error', async () => {
    mutate.mockImplementation((_w, opts) => opts.onError(new Error('boom')))
    renderPerms({}, [
      { id: 'o1', codename: 'metrics.geo', description: 'Edited.', base_description: 'x' },
    ])
    const row = screen.getByTestId('perm-metrics.geo')
    await userEvent.click(within(row).getByRole('button', { name: 'Reset to default' }))
    expect(row).toHaveTextContent("Couldn't reset: boom.")
    await userEvent.click(within(row).getByRole('button', { name: 'Edit description' }))
    expect(row).not.toHaveTextContent("Couldn't reset")
  })

  it('reset is disabled while a save is pending', () => {
    mockPending = true
    renderPerms({}, [
      { id: 'o1', codename: 'metrics.geo', description: 'Edited.', base_description: 'x' },
    ])
    expect(
      within(screen.getByTestId('perm-metrics.geo')).getByRole('button', {
        name: 'Reset to default',
      })
    ).toBeDisabled()
  })

  it('reset icon removes an override', async () => {
    mockIsAdmin = true
    renderPerms({}, [
      {
        id: 'o1',
        codename: 'metrics.geo',
        description: 'Edited.',
        base_description: 'See and edit the geographic data behind the maps.',
      },
    ])
    await userEvent.click(
      within(screen.getByTestId('perm-metrics.geo')).getByRole('button', {
        name: 'Reset to default',
      })
    )
    expect(mutate).toHaveBeenCalledWith(
      {
        kind: 'update',
        id: 'o1',
        values: { description: '', base_description: '', base_name: 'Geographic data' },
      },
      expect.anything()
    )
  })

  it('non-admins see only the text (M7)', () => {
    mockIsAdmin = false
    renderPerms({}, [
      { id: 'o1', codename: 'metrics.geo', description: 'Edited.', base_description: 'Older.' },
    ])
    const row = screen.getByTestId('perm-metrics.geo')
    expect(row).toHaveTextContent('Edited.')
    expect(within(row).queryByRole('button', { name: 'Edit description' })).not.toBeInTheDocument()
    expect(row).not.toHaveTextContent('Default changed')
  })

  it('overrides query failed: defaults shown, no admin controls even for admins (§6)', () => {
    mockIsAdmin = true
    mockOverridesError = true
    renderPerms()
    const row = screen.getByTestId('perm-metrics.geo')
    expect(row).toHaveTextContent('See and edit the geographic data behind the maps.')
    expect(screen.queryByRole('button', { name: 'Edit description' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset to default' })).not.toBeInTheDocument()
  })

  it('registry loading: shows the guard, not the tab (§6)', () => {
    renderPerms({}, [], (p) => {
      p.registry = { data: undefined, isLoading: true, error: null } as unknown as typeof p.registry
    })
    expect(screen.getByText(/Loading permissions data/)).toBeInTheDocument()
    expect(screen.queryByTestId('permissions-tab')).not.toBeInTheDocument()
  })

  it('registry failed: shows the guard error (§6)', () => {
    renderPerms({}, [], (p) => {
      p.registry = {
        data: undefined,
        isLoading: false,
        error: new Error('nope'),
      } as unknown as typeof p.registry
    })
    expect(screen.getByText(/Failed to load permissions data: nope/)).toBeInTheDocument()
    expect(screen.queryByTestId('permissions-tab')).not.toBeInTheDocument()
  })

  it('highlights and scrolls to the focused permission without writing the URL (R5, R10)', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const props = renderPerms({ focus: 'metrics.geo' })
    expect(screen.getByTestId('perm-metrics.geo').className).toMatch(/ring|shadow-\[inset/)
    expect(scrollIntoView).toHaveBeenCalled()
    expect(props.url.setTab).not.toHaveBeenCalled()
  })

  describe('an admin renames a permission (#2955)', () => {
    const aid = () => screen.getByTestId('perm-financial_aid.view')
    const button = (name: string) => within(aid()).getByRole('button', { name })
    const typeName = async (text: string) => {
      await userEvent.click(button('Rename'))
      const box = within(aid()).getByRole('textbox', { name: 'Name' })
      await userEvent.clear(box)
      if (text) await userEvent.type(box, text)
    }
    const renamed = {
      id: 'o1',
      codename: 'financial_aid.view',
      name: 'Aid details',
      base_name: 'Family detail',
    }

    it('saves the name alone and closes', async () => {
      mutate.mockImplementation((_w, opts) => opts.onSuccess())
      renderPerms()
      await userEvent.click(button('Rename'))
      expect(within(aid()).getByRole('textbox', { name: 'Name' })).toHaveValue('Family detail')
      await userEvent.click(button('Cancel'))
      await typeName('Aid details{Enter}')
      expect(mutate).toHaveBeenCalledExactlyOnceWith(
        {
          kind: 'create',
          codename: 'financial_aid.view',
          values: { name: 'Aid details', base_name: 'Family detail' },
        },
        expect.anything()
      )
      expect(within(aid()).queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('shows the new name with the code and the default name the guide uses', () => {
      mockIsAdmin = false
      renderPerms({}, [renamed])
      expect(aid()).toHaveTextContent('Aid details')
      expect(aid()).toHaveTextContent('financial_aid.view')
      expect(aid()).toHaveTextContent('Default name: Family detail')
      expect(screen.getByTestId('perm-metrics.geo')).not.toHaveTextContent('Default name')
      expect(within(aid()).queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument()
      expect(
        within(aid()).queryByRole('button', { name: 'Reset name to default' })
      ).not.toBeInTheDocument()
    })

    it.each([
      ['', 'A permission needs a name.'],
      ['a'.repeat(41), '41 letters; 40 is the most.'],
      ['geographic data', 'Another permission is called “Geographic data”.'],
    ])('refuses "%s" and says why', async (typed, why) => {
      renderPerms()
      await typeName(typed)
      expect(aid()).toHaveTextContent(why)
      expect(button('Save')).toBeDisabled()
      await userEvent.type(within(aid()).getByRole('textbox', { name: 'Name' }), '{Enter}')
      expect(mutate).not.toHaveBeenCalled()
    })

    it('Reset brings the default name back and leaves the words', async () => {
      renderPerms({}, [
        { ...renamed, description: 'Mine.', base_description: "See each family's aid." },
      ])
      await userEvent.click(button('Reset name to default'))
      expect(mutate).toHaveBeenCalledWith(
        { kind: 'update', id: 'o1', values: { name: '', base_name: 'Family detail' } },
        expect.anything()
      )
    })

    it('a reset leaves an edit that is open elsewhere as it is', async () => {
      mutate.mockImplementation((_w, opts) => opts.onSuccess?.())
      renderPerms({}, [renamed])
      const geo = screen.getByTestId('perm-metrics.geo')
      await userEvent.click(within(geo).getByRole('button', { name: 'Edit description' }))
      await userEvent.type(within(geo).getByRole('textbox'), ' And more.')
      await userEvent.click(button('Reset name to default'))
      expect(mutate).toHaveBeenCalled()
      expect(within(geo).getByRole('textbox')).toHaveValue(
        'See and edit the geographic data behind the maps. And more.'
      )
    })

    it('"Default changed" says the code has since renamed it, beside the name', () => {
      renderPerms({}, [{ ...renamed, base_name: 'Family view' }])
      expect(within(aid()).getAllByText('Default changed')).toHaveLength(1)
      expect(button('Reset name to default')).toBeInTheDocument()
      // The words were never touched, so nothing says they were.
      expect(within(aid()).queryByText('Edited')).not.toBeInTheDocument()
      expect(within(aid()).queryByRole('button', { name: 'Reset to default' })).toBeNull()
    })

    it('a refused name stays in the box, with the reason under it', async () => {
      mutate.mockImplementation((_w, opts) =>
        opts.onError(
          new ClientResponseError({
            status: 400,
            response: {
              data: { name: { code: 'validation_not_unique', message: 'Value must be unique.' } },
            },
          })
        )
      )
      renderPerms()
      await typeName('Aid details')
      await userEvent.click(button('Save'))
      expect(within(aid()).getByRole('textbox', { name: 'Name' })).toHaveValue('Aid details')
      expect(aid()).toHaveTextContent("Couldn't save: another permission has this name.")
    })
  })

  describe('who holds it (popover, owner 2026-10-13 option B)', () => {
    const countButton = (code: string, label: RegExp) =>
      within(screen.getByTestId(`perm-${code}`)).getByRole('button', { name: label })
    const popover = () => screen.queryByTestId('perm-holders')
    const names = () =>
      within(screen.getByTestId('perm-holders'))
        .getAllByRole('listitem')
        .map((li) => li.querySelector('[data-testid="holder-name"]')?.textContent)

    it('the count is a button only when someone holds it; "0 people" stays text', () => {
      renderPerms()
      expect(countButton('bunking.manage', /^2 people$/)).toBeInTheDocument()
      const none = screen.getByTestId('perm-financial_aid.view')
      expect(none).toHaveTextContent('0 people')
      expect(within(none).queryByRole('button', { name: /people/ })).not.toBeInTheDocument()
      expect(popover()).not.toBeInTheDocument()
    })

    it('opens a card headed with the count, holders sorted by name', async () => {
      renderPerms({}, [], (p) => {
        p.data.users = [...p.data.users].reverse()
      })
      await userEvent.click(countButton('bunking.manage', /2 people/))
      const pop = screen.getByTestId('perm-holders')
      expect(within(pop).getByTestId('holders-head')).toHaveTextContent(/^Who holds it\s*2$/)
      expect(names()).toEqual(['Emma Johnson', 'Liam Garcia'])
      expect(countButton('bunking.manage', /2 people/)).toHaveAttribute('aria-expanded', 'true')
    })

    it('admins are left to the Admins only rows, not listed', async () => {
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      expect(screen.getByTestId('perm-holders')).not.toHaveTextContent('Riley Sam')
    })

    it('shows "via A + B" only for someone holding it through two or more roles', async () => {
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      const [emma, liam] = within(screen.getByTestId('perm-holders')).getAllByRole('listitem')
      expect(emma).toHaveTextContent('via Executive + Bunking Staff')
      expect(liam).not.toHaveTextContent('via')
    })

    it("clicking a name opens that person's drawer and closes the card", async () => {
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      await userEvent.click(
        within(screen.getByTestId('perm-holders')).getByRole('button', { name: /Liam Garcia/ })
      )
      expect(screen.getByTestId('user-drawer')).toHaveTextContent('u-liam')
      expect(popover()).not.toBeInTheDocument()
    })

    it('a name opens the drawer only where the Users table would (not yourself; managers only)', async () => {
      mockIsAdmin = false
      mockCanManageUsers = true
      mockCurrentUserId = 'u-liam'
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      const pop = screen.getByTestId('perm-holders')
      expect(within(pop).getByRole('button', { name: /Emma Johnson/ })).toBeInTheDocument()
      expect(within(pop).queryByRole('button', { name: /Liam Garcia/ })).not.toBeInTheDocument()
      expect(pop).toHaveTextContent('Liam Garcia')
    })

    it('without user management, names are plain text', async () => {
      mockIsAdmin = false
      mockCanManageUsers = false
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      expect(
        within(screen.getByTestId('perm-holders')).queryByRole('button')
      ).not.toBeInTheDocument()
    })

    it('Escape closes it', async () => {
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      await userEvent.keyboard('{Escape}')
      expect(popover()).not.toBeInTheDocument()
    })

    it('a click outside closes it; a click inside does not', async () => {
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      await userEvent.click(within(screen.getByTestId('perm-holders')).getByTestId('holders-head'))
      expect(popover()).toBeInTheDocument()
      await userEvent.click(screen.getByText('Admins can do everything on this list.'))
      expect(popover()).not.toBeInTheDocument()
    })

    it('the count toggles it closed again', async () => {
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      await userEvent.click(countButton('bunking.manage', /2 people/))
      expect(popover()).not.toBeInTheDocument()
    })

    it('closes, rather than showing an empty card, when a refetch leaves nobody holding it', async () => {
      const props = makeProps()
      const { rerender } = render(
        <MemoryRouter>
          <PermissionsTab {...props} />
        </MemoryRouter>
      )
      await userEvent.click(countButton('metrics.geo', /1 person/))
      expect(popover()).toBeInTheDocument()
      const held = new Map(
        [...props.data.held].map(([id, roles]) => [
          id,
          roles.filter((r) => !r.permissions.includes('metrics.geo')),
        ])
      )
      rerender(
        <MemoryRouter>
          <PermissionsTab {...props} data={{ ...props.data, held }} />
        </MemoryRouter>
      )
      expect(screen.getByTestId('perm-metrics.geo')).toHaveTextContent('0 people')
      expect(popover()).not.toBeInTheDocument()
    })

    it('hides the card when a window resize leaves its count outside the scroll box', async () => {
      renderPerms()
      const count = countButton('bunking.manage', /2 people/)
      await userEvent.click(count)
      const rect = (top: number, bottom: number) =>
        ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top }) as DOMRect
      vi.spyOn(screen.getByTestId('perm-scroll'), 'getBoundingClientRect').mockReturnValue(
        rect(0, 300)
      )
      const anchorRect = vi.spyOn(count, 'getBoundingClientRect').mockReturnValue(rect(100, 120))
      // The window shrinks: the count's row slides below the box's bottom edge.
      anchorRect.mockReturnValue(rect(400, 420))
      fireEvent(window, new Event('resize'))
      expect(screen.getByTestId('perm-holders').className).toContain('invisible')
      // It grows back: the count is inside the box again, so the card shows.
      anchorRect.mockReturnValue(rect(100, 120))
      fireEvent(window, new Event('resize'))
      expect(screen.getByTestId('perm-holders').className).not.toContain('invisible')
    })

    it("opening another row's card closes the first", async () => {
      renderPerms()
      await userEvent.click(countButton('bunking.manage', /2 people/))
      await userEvent.click(countButton('metrics.geo', /1 person/))
      expect(screen.getAllByTestId('perm-holders')).toHaveLength(1)
      expect(screen.getByTestId('holders-head')).toHaveTextContent(/^Who holds it\s*1$/)
      expect(names()).toEqual(['Emma Johnson'])
      expect(countButton('bunking.manage', /2 people/)).toHaveAttribute('aria-expanded', 'false')
    })
  })
})
