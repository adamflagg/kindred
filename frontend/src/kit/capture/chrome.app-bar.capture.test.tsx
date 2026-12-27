// Commit A for plan 10 (page chrome): the app top bar, secondary bar and the three open menus,
// pinned on the unmigrated AppLayout in the summer, weekend and analytics programs, plus the
// help-menu rows and the Analytics freshness line. Mocks follow layouts/AppLayout.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import type { SyncStatusResponse } from '../../hooks/useSyncStatusAPI'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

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
    permissions: [],
  }),
}))
vi.mock('../../hooks/useTour', () => ({
  useTour: () => ({ tourId: 'test-tour', replay: vi.fn() }),
}))
vi.mock('../../contexts/ProgramContext', () => ({
  useProgram: () => ({ currentProgram: 'summer', setProgram: vi.fn(), clearProgram: vi.fn() }),
}))
const STATUS = {
  _configured_year: 2026,
  bunk_assignments: { status: 'success', end_time: '2026-10-15T20:00:00Z' },
  _bunk_requests_uploads: { 2026: { uploaded_at: '2026-10-14T18:00:00Z' } },
} as unknown as SyncStatusResponse
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: () => ({ data: STATUS }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026 }),
}))
vi.mock('../../hooks/useTheme', () => ({
  useTheme: () => ({ theme: 'dark', toggleTheme: vi.fn() }),
}))
vi.mock('../../services/sync', () => ({
  syncService: { refreshBunking: vi.fn(), refreshFamilyCamp: vi.fn() },
}))
vi.mock('../../hooks/useWeekendShellSession', () => ({
  useWeekendShellSession: () => ({
    session: { housing_synced_at: '2026-10-15T19:00:00Z' },
    isAdultWeekend: false,
  }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn(() => '') },
    authStore: { record: { id: 'user-1' }, onChange: vi.fn() },
  },
}))
let analyticsFreshness: unknown = {
  kind: 'synced',
  at: '2026-10-15T20:30:00Z',
  running: false,
  failed: false,
}
vi.mock('../../hooks/useAnalyticsFreshness', () => ({
  useAnalyticsFreshness: () => analyticsFreshness,
}))
vi.mock('../../hooks/useAnalyticsSyncRefetch', () => ({ useAnalyticsSyncRefetch: () => undefined }))
vi.mock('../../hooks/useStaleSync', () => ({
  useMinuteClock: () => new Date('2026-10-15T23:12:00Z').getTime(),
  useStaleSyncRefetch: () => undefined,
}))
vi.mock('../../hooks/useDeployedVersions', () => ({
  useDeployedVersions: () => ({ newest: 'v0.8.0-5-gabc1234' }),
}))
vi.mock('../../config/branding', async (importActual) => ({
  ...(await importActual<typeof import('../../config/branding')>()),
  getDocsUrl: () => 'https://guide.example.test/',
}))
vi.mock('../../components/YearSelector', () => ({ default: () => <div>2026</div> }))
vi.mock('../../components/CacheStatus', () => ({ default: () => null }))
vi.mock('../../components/BunkRequestsUpload', () => ({ default: () => <div /> }))
vi.mock('../../components/BrandedLogo', () => ({ BrandedLogo: () => <div>Logo</div> }))
vi.mock('../../components/FeedbackModal', () => ({ FeedbackModal: () => null }))
vi.mock('../../components/ViewAsSwitcher', () => ({ ViewAsSwitcher: () => <div /> }))
vi.mock('../../hooks/useCanViewAs', () => ({ useCanViewAs: () => false }))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))

const { AppLayout } = await import('../../layouts/AppLayout')
const { AnalyticsFreshness } = await import('../../components/metrics/AnalyticsFreshness')
const { StaffGuideMenuItem } = await import('../../help/StaffGuideMenuItem')
const { VersionMenuRow } = await import('../../components/VersionInfo')

function layout(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function anchor(el: Element | null | undefined): string {
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

// The upload chip's title is a local clock time, and the fixtures were written in
// Pacific time: pin the zone so a UTC runner (CI) renders the same string.
const originalTz = process.env['TZ']
beforeAll(() => {
  process.env['TZ'] = 'America/Los_Angeles'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-15T23:12:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
  if (originalTz === undefined) delete process.env['TZ']
  else process.env['TZ'] = originalTz
})

describe('plan 10 capture: app bar and secondary bar', () => {
  it.each([
    ['summer', '/summer'],
    ['analytics', '/analytics/registration'],
    ['weekend', '/weekend/1000001/housing'],
  ])('app-bar-%s + sub-bar-%s', (program, path) => {
    const view = layout(path)
    expectFixture('nav', `app-bar-${program}`, anchor(view.container.querySelector('nav')))
    expectFixture(
      'nav',
      `sub-bar-${program}`,
      anchor(view.container.querySelectorAll('[data-app-chrome]')[1])
    )
  })

  it('menu-program-open', () => {
    const view = layout('/summer')
    fireEvent.click(screen.getByText('Summer'))
    expectFixture('nav', 'menu-program-open', anchor(view.container.querySelector('nav')))
  })

  it('menu-user-open', () => {
    const view = layout('/summer')
    fireEvent.click(screen.getByText('test@example.com', { selector: 'div' }).closest('button')!)
    expectFixture('nav', 'menu-user-open', anchor(view.container.querySelector('nav')))
  })

  it('menu-help-open', () => {
    const view = layout('/summer')
    fireEvent.click(screen.getByLabelText('Help menu'))
    expectFixture('nav', 'menu-help-open', anchor(view.container.querySelector('nav')))
  })
})

describe('plan 10 capture: help rows and Analytics freshness', () => {
  it('staff-guide-item', () => {
    const view = render(
      <MemoryRouter initialEntries={['/aid/today']}>
        <div>
          <StaffGuideMenuItem onNavigate={() => {}} />
        </div>
      </MemoryRouter>
    )
    expectFixture('nav', 'staff-guide-item', anchor(view.container.firstElementChild))
  })

  it('version-row', () => {
    const view = render(
      <MemoryRouter>
        <div>
          <VersionMenuRow onNavigate={() => {}} />
        </div>
      </MemoryRouter>
    )
    expectFixture('nav', 'version-row', anchor(view.container.firstElementChild))
  })

  it.each([['syncing'], ['none']])('analytics-freshness-%s', (kind) => {
    analyticsFreshness = { kind }
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <AnalyticsFreshness />
      </QueryClientProvider>
    )
    expectFixture('nav', `analytics-freshness-${kind}`, anchor(view.container.firstElementChild))
  })

  it('analytics-freshness-synced', () => {
    analyticsFreshness = {
      kind: 'synced',
      at: '2026-10-15T20:30:00Z',
      running: false,
      failed: false,
    }
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <AnalyticsFreshness />
      </QueryClientProvider>
    )
    expectFixture('nav', 'analytics-freshness-synced', anchor(view.container.firstElementChild))
  })
})
