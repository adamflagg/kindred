// Capture proof for family `state` (07b, commit A): admin / Manage lines and panels.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { makeProps } from '../../components/admin/users/testFixtures'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'

interface Query {
  data: unknown
  isLoading: boolean
  error: Error | null
}
const solver = vi.hoisted((): { query: Query } => ({
  query: { data: undefined, isLoading: false, error: null },
}))
vi.mock('../../hooks/useSolverConfig', () => ({ useSolverConfig: () => solver.query }))
vi.mock('../../hooks/useSolverConfigMutation', () => ({
  useUpdateSolverConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useResetSolverConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
const sheets = vi.hoisted((): { workbooks: Query } => ({
  workbooks: { data: undefined, isLoading: false, error: null },
}))
vi.mock('../../hooks/useSheetsWorkbooks', () => ({
  useSheetsWorkbooks: () => sheets.workbooks,
  useMultiWorkbookExport: () => ({ isPending: false, mutate: vi.fn() }),
}))
const pbState = vi.hoisted(() => ({ getFullList: vi.fn() }))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    files: { getURL: vi.fn() },
    collection: (name: string) => ({
      getFullList: (...a: unknown[]) => pbState.getFullList(name, ...a),
      create: () => new Promise(() => {}),
      update: () => new Promise(() => {}),
    }),
    autoCancellation: vi.fn(),
  },
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => Promise.reject(new Error('Boom')),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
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
vi.mock('../../contexts/AuthContext', async (orig) => ({
  ...(await orig<typeof import('../../contexts/AuthContext')>()),
  useAuth: () => ({
    user: { id: 'u-emma' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))

import { ConfigTab } from '../../components/admin/ConfigTab'
import { PopulateFromPreviousYear } from '../../components/admin/PopulateFromPreviousYear'
import { SessionConfigTable } from '../../components/admin/SessionConfigTable'
import { SheetsTab } from '../../components/admin/SheetsTab'
import { RoleDrawer } from '../../components/admin/users/RoleDrawer'
import { UserDrawer } from '../../components/admin/users/UserDrawer'
import { UsersTable } from '../../components/admin/users/UsersTable'
import { CAPTURE_WAIT } from './wait'

beforeEach(() => {
  solver.query = { data: undefined, isLoading: false, error: null }
  sheets.workbooks = { data: undefined, isLoading: false, error: null }
  pbState.getFullList.mockReset().mockResolvedValue([])
})

const SOLVER_DATA = {
  sections: [
    {
      id: 'test-section',
      name: 'Test Section',
      description: 'Test',
      configs: [
        {
          config_key: 'test_key',
          value: '10',
          description: 'A test config',
          metadata: {
            friendly_name: 'Test Setting',
            business_category: 'solver',
            component_type: 'number',
          },
        },
      ],
    },
  ],
}

describe('state capture: admin lines', () => {
  it('ConfigTab failed', () => {
    solver.query = { data: undefined, isLoading: false, error: new Error('Boom') }
    renderCapture(<ConfigTab />, { route: '/manage/config/solver' })
    expectFixture(
      'state',
      'config-tab-failed',
      normalisedOuterHtml(screen.getByText('Failed to load configuration').parentElement as Element)
    )
  })
  it('ConfigTab no settings', () => {
    solver.query = { data: SOLVER_DATA, isLoading: false, error: null }
    renderCapture(<ConfigTab />, { route: '/manage/config/solver' })
    fireEvent.change(screen.getByPlaceholderText('Search settings...'), {
      target: { value: 'zzzzzz' },
    })
    expectFixture(
      'state',
      'config-tab-no-settings',
      normalisedOuterHtml(screen.getByText('No settings found').parentElement as Element)
    )
  })
  it('SheetsTab failed', () => {
    sheets.workbooks = { data: undefined, isLoading: false, error: new Error('Boom') }
    renderCapture(<SheetsTab />)
    const el = document.querySelector('p.text-sm.text-red-600') as Element
    expectFixture(
      'state',
      'sheets-tab-failed',
      normalisedOuterHtml((el.parentElement as Element).parentElement as Element)
    )
  })
  it('SheetsTab no workbooks', () => {
    sheets.workbooks = { data: [], isLoading: false, error: null }
    renderCapture(<SheetsTab />)
    expectFixture(
      'state',
      'sheets-tab-none',
      normalisedOuterHtml(screen.getByText('No workbooks yet').parentElement as Element)
    )
  })
  it('SessionConfigTable failed', async () => {
    pbState.getFullList.mockRejectedValue(new Error('Boom'))
    renderCapture(<SessionConfigTable />)
    const el = await screen.findByText(/Failed to load session config/, undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'session-config-table-failed',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('PopulateFromPreviousYear no sessions', async () => {
    // last year has sessions, this year has none: the card shows, with its sync hint
    pbState.getFullList.mockImplementation((name: string, options?: { filter?: string }) => {
      const last = (options?.filter ?? '').includes('2025')
      if (name === 'camp_sessions' && last)
        return Promise.resolve([
          { cm_id: 1001, name: 'Session 1', session_type: 'main', year: 2025 },
        ])
      if (name === 'config' && last)
        return Promise.resolve([
          {
            id: 'prev_reg1',
            category: 'registration',
            subcategory: '2025',
            config_key: 'priority_reg_date',
            value: '2024-11-10',
          },
        ])
      return Promise.resolve([])
    })
    renderCapture(<PopulateFromPreviousYear />)
    const el = await screen.findByText(/No sessions found for/, undefined, CAPTURE_WAIT)
    expectFixture('state', 'populate-from-previous-year-no-sessions', normalisedOuterHtml(el))
  })
  it('UsersTable empty', () => {
    const props = makeProps()
    props.data = { ...props.data, users: [], held: new Map() }
    render(
      <MemoryRouter>
        <UsersTable {...props} />
      </MemoryRouter>
    )
    expectFixture(
      'state',
      'users-table-empty',
      normalisedOuterHtml(screen.getByText('Users will appear here after signing in via Pocket ID'))
    )
  })
  it('UserDrawer no roles', () => {
    const props = makeProps()
    const user = props.data.users.find((u) => u.id === 'u-olivia')!
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <UserDrawer user={user} data={props.data} registry={props.registry} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture(
      'state',
      'user-drawer-no-roles',
      normalisedOuterHtml(screen.getByText(/No roles yet\. They can sign in/))
    )
  })
  it('RoleDrawer no holders', () => {
    const props = makeProps()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <RoleDrawer
            roleId="r-empty"
            data={props.data}
            registry={props.registry}
            url={props.url}
            onClose={vi.fn()}
            onCreated={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture(
      'state',
      'role-drawer-no-holders',
      normalisedOuterHtml(screen.getByText('No one has this role.'))
    )
    void userEvent
  })
})
