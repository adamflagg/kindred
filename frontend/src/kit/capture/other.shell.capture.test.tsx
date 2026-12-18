// Commit A for plan 13 (shell group): the nav avatars, pinned on the unmigrated AppLayout.
// Mocks follow layouts/AppLayout.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

let mockAvatar = ''
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Olivia Chen', email: 'test@example.com', avatar: mockAvatar },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => false, isAdmin: false }),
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
vi.mock('../../components/VersionInfo', () => ({ VersionMenuRow: () => <button /> }))
vi.mock('../../components/FeedbackModal', () => ({ FeedbackModal: () => null }))
vi.mock('../../components/ViewAsSwitcher', () => ({ ViewAsSwitcher: () => <div /> }))
vi.mock('../../hooks/useCanViewAs', () => ({ useCanViewAs: () => false }))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))

const { AppLayout } = await import('../../layouts/AppLayout')

function renderLayout() {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/']}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function menuButton(): HTMLElement {
  return screen.getByText('test@example.com', { selector: 'div' }).closest('button')!
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: shell', () => {
  it('avatar: nav bar and nav menu, no photo', () => {
    mockAvatar = ''
    const view = renderLayout()
    const button = menuButton()
    expectFixture('avatar', 'app-nav-bar', normalisedOuterHtml(button.firstElementChild!))
    fireEvent.click(button)
    const menuAvatar = screen
      .getByText('test@example.com', { selector: 'p' })
      .closest('div.min-w-0')!.previousElementSibling!
    expectFixture('avatar', 'app-nav-menu', normalisedOuterHtml(menuAvatar))
    view.unmount()
  })

  it('avatar: nav bar with a photo', () => {
    mockAvatar = 'olivia.png'
    const view = renderLayout()
    expectFixture(
      'avatar',
      'app-nav-bar-photo',
      normalisedOuterHtml(menuButton().firstElementChild!)
    )
    view.unmount()
  })
})
