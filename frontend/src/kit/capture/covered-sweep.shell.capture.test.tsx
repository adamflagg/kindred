// Capture proof for family `button` (12a, commit A): the nav's Refresh Bunking action.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { AppLayout } from '../../layouts/AppLayout'
import { expectFixture } from './fixture'
import { snip } from './snip'

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Jane Smith', email: 'jane@example.com', avatar: '' },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isAdmin: true }),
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
    files: { getURL: vi.fn(() => '') },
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

describe('button capture 12a: shell', () => {
  it('layouts/AppLayout.tsx:709 Refresh Bunking (btn-primary nav-btn-icon-only px-4 py-2)', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/summer/sessions']}>
          <AppLayout />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture(
      'button',
      'app-layout-709',
      snip([screen.getByRole('button', { name: /Refresh Bunking/i })])
    )
  })
})
