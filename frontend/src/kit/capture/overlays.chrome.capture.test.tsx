// Commit A for plan 08 (overlays), chrome group: the AppLayout program, account and help menus, the
// view-as menu and the CSV pipeline popover, pinned on the unmigrated code. Mocks follow
// layouts/AppLayout.test.tsx, components/ViewAsSwitcher.test.tsx and components/CsvPipelineIndicator.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, beforeEach, describe, it, vi } from 'vitest'

import { readViewAs, writeViewAs } from '../../auth/viewAs'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { canonical } from './overlaysCanonical'

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Olivia Chen', email: 'test@example.com', avatar: '' },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => true,
    hasAnyPermission: () => true,
    isAdmin: true,
    viewAs: readViewAs(),
  }),
}))
vi.mock('../../hooks/useTour', () => ({
  useTour: () => ({ tourId: 'test-tour', replay: vi.fn() }),
}))
vi.mock('../../contexts/ProgramContext', () => ({
  useProgram: () => ({ currentProgram: 'summer', setProgram: vi.fn(), clearProgram: vi.fn() }),
}))
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: () => ({ data: null }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/useTheme', () => ({
  useTheme: () => ({ theme: 'dark', toggleTheme: vi.fn() }),
}))
vi.mock('../../services/sync', () => ({
  syncService: { refreshBunking: vi.fn(), refreshFamilyCamp: vi.fn() },
}))
vi.mock('../../hooks/useWeekendShellSession', () => ({
  useWeekendShellSession: () => ({ session: undefined, isAdultWeekend: false }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn(() => '/api/files/users/user-1/olivia.png') },
    authStore: { record: { id: 'user-1' }, onChange: vi.fn() },
  },
}))
vi.mock('../../components/YearSelector', () => ({ default: () => <div>2026</div> }))
vi.mock('../../components/CacheStatus', () => ({ default: () => null }))
vi.mock('../../components/BunkRequestsUpload', () => ({ default: () => <div /> }))
vi.mock('../../components/BrandedLogo', () => ({ BrandedLogo: () => <div>Logo</div> }))
vi.mock('../../components/FeedbackModal', () => ({ FeedbackModal: () => null }))
vi.mock('../../hooks/useCanViewAs', () => ({ useCanViewAs: () => true }))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../hooks/usePermissionNames', () => ({
  usePermissionNames: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useRoles', () => ({
  useRoles: () => ({
    data: [
      {
        id: 'r2',
        name: 'Registrar',
        slug: 'registrar',
        permissions: ['registration.manage', 'metrics.geo'],
      },
    ],
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../config/branding', async (importActual) => ({
  ...(await importActual<typeof import('../../config/branding')>()),
  getDocsUrl: () => 'https://guide.example.test',
}))
vi.mock('../../hooks/useDeployedVersions', () => ({
  useDeployedVersions: () => ({ newest: 'v1.2.3-4-gabc1234' }),
}))
let pipelineData: unknown = { phase: 'idle' }
vi.mock('../../hooks/useCsvPipelineStatus', () => ({
  useCsvPipelineStatus: () => ({ data: pipelineData, isLoading: false, isError: false }),
}))

const { AppLayout } = await import('../../layouts/AppLayout')
const { ViewAsSwitcher } = await import('../../components/ViewAsSwitcher')
const CsvPipelineIndicator = (await import('../../components/CsvPipelineIndicator')).default

function renderLayout() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/']}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function renderViewAs() {
  return render(<ViewAsSwitcher open onOpenChange={() => {}} />)
}

function framed(el: Element): string {
  return normalisedHtml(canonical(el))
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})
beforeEach(() => {
  pipelineData = { phase: 'idle' }
  window.sessionStorage.clear()
})

describe('plan 08 capture: chrome menus', () => {
  it('popover/program-menu', () => {
    renderLayout()
    fireEvent.click(screen.getAllByRole('button', { name: /^Summer/ })[0]!)
    expectFixture(
      'popover',
      'program-menu',
      framed(document.querySelector('.absolute.rounded-xl.w-52')!)
    )
  })

  it('popover/account-menu', () => {
    renderLayout()
    fireEvent.click(screen.getByText('test@example.com', { selector: 'div' }).closest('button')!)
    expectFixture(
      'popover',
      'account-menu',
      framed(
        screen.getByText('test@example.com', { selector: 'p' }).closest('.absolute.rounded-xl')!
      )
    )
  })

  it('popover/help-menu', () => {
    renderLayout()
    fireEvent.click(screen.getByLabelText('Help menu'))
    expectFixture(
      'popover',
      'help-menu',
      framed(screen.getByText('Report a Problem').closest('.absolute.rounded-xl')!)
    )
  })
})

describe('plan 08 capture: view-as and pipeline', () => {
  it('popover/view-as', () => {
    writeViewAs({ label: 'Registrar', source: 'role', roleId: 'r2', permissions: ['metrics.geo'] })
    renderViewAs()
    expectFixture('popover', 'view-as', framed(screen.getByTestId('view-as-menu')))
  })

  it('popover/view-as-low', () => {
    renderViewAs()
    expectFixture('popover', 'view-as-low', framed(screen.getByTestId('view-as-menu')))
  })

  it('popover/csv-pipeline', () => {
    pipelineData = { phase: 'importing', startedAt: '2026-07-01T11:59:00Z' }
    render(<CsvPipelineIndicator />)
    fireEvent.click(screen.getByRole('button', { name: /CSV pipeline status/i }))
    expectFixture('popover', 'csv-pipeline', framed(screen.getByRole('region')))
  })
})
