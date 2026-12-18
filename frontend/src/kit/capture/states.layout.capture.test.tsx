// Capture proof for family `state` (07a, commit A): the shell's Refresh Bunking button while a
// refresh is pending. Mock header follows layouts/AppLayout.test.tsx.
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { SyncStatusResponse } from '../../hooks/useSyncStatusAPI'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

// Mock all heavy dependencies before importing AppLayout
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Jane Smith', email: 'jane@example.com', avatar: '' },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}))

// Mutable so individual tests can override permission behavior
const mockPerms = {
  hasPermission: (_p: string) => true,
  isAdmin: true,
}
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => mockPerms,
}))

vi.mock('../../hooks/useTour', () => ({
  useTour: () => ({
    tourId: 'test-tour',
    replay: vi.fn(),
  }),
}))

vi.mock('../../contexts/ProgramContext', () => ({
  useProgram: () => ({
    currentProgram: 'summer',
    setProgram: vi.fn(),
    clearProgram: vi.fn(),
  }),
}))

// Spy so tests can assert on what args AppLayout passes
// Return type is `{ data: SyncStatusResponse | null }` to allow sentinel-shape tests
const syncStatusSpy = vi.fn((_opts?: unknown): { data: SyncStatusResponse | null } => ({
  data: null,
}))
// Only the HOOK is faked. The nav's freshness line no longer reads this at all
// (kindred#2617) — it reads the weekend's own `housing_synced_at` — but the
// bunk-notes line beside it still does, and so does everything else in the nav.
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: (...args: unknown[]) => syncStatusSpy(...args),
}))

vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
}))

vi.mock('../../hooks/useTheme', () => ({
  useTheme: () => ({
    theme: 'dark',
    toggleTheme: vi.fn(),
  }),
}))

vi.mock('../../services/sync', () => ({
  syncService: {
    refreshBunking: () => new Promise(() => {}),
    refreshFamilyCamp: () => new Promise(() => {}),
  },
}))

const mockWeekendShell: { session: unknown; isAdultWeekend: boolean } = {
  session: undefined,
  isAdultWeekend: false,
}
vi.mock('../../hooks/useWeekendShellSession', () => ({
  useWeekendShellSession: () => mockWeekendShell,
}))

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn(() => '') },
    authStore: {
      record: { id: 'user-1' },
      onChange: vi.fn(),
    },
  },
}))

vi.mock('../../components/YearSelector', () => ({
  default: () => <div data-testid="year-selector">2026</div>,
}))

vi.mock('../../components/CacheStatus', () => ({
  default: () => null,
}))

vi.mock('../../components/BunkRequestsUpload', () => ({
  // The label goes in an ATTRIBUTE, not text: the fresh-login guard below
  // asserts that no /Requests/ text renders when sync end_times are absent,
  // and a mock that printed "Upload Requests" would break that unrelated test.
  default: ({ label }: { label?: string }) => (
    <div data-testid="bunk-requests-upload" data-label={label ?? '(default)'} />
  ),
}))

// Mutable so a test can give the build a guide address, as branding.local.json does in prod.
const mockDocsUrl: string | null = null
vi.mock('../../config/branding', async (importActual) => ({
  ...(await importActual<typeof import('../../config/branding')>()),
  getDocsUrl: () => mockDocsUrl,
}))

vi.mock('../../components/BrandedLogo', () => ({
  BrandedLogo: () => <div>Logo</div>,
}))

vi.mock('../../components/VersionInfo', () => ({
  VersionMenuRow: ({ onNavigate }: { onNavigate?: () => void }) => (
    <button data-testid="version-menu-row" onClick={onNavigate} />
  ),
}))

vi.mock('../../components/FeedbackModal', () => ({
  FeedbackModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="feedback-modal">Feedback Modal</div> : null,
}))

// The real switcher is covered in ViewAsSwitcher.test.tsx; here it is a stub that
// shows the menu only when AppLayout opens it through the controlled props.
const mockCanViewAs = false
vi.mock('../../components/ViewAsSwitcher', () => ({
  ViewAsSwitcher: ({ open }: { open?: boolean }) => (
    <div data-testid="view-as-switcher">{open && <div data-testid="view-as-menu" />}</div>
  ),
}))
vi.mock('../../hooks/useCanViewAs', () => ({ useCanViewAs: () => mockCanViewAs }))

const toastError = vi.fn()
const toastSuccess = vi.fn()
const toastPlain = vi.fn()
vi.mock('react-hot-toast', () => ({
  default: Object.assign((...a: unknown[]) => toastPlain(...a), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  }),
}))

import { AppLayout } from '../../layouts/AppLayout'
import { CAPTURE_WAIT } from './wait'

function renderAppLayout(route = '/') {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('state capture: app layout', () => {
  it('AppLayout Refresh Bunking pending', async () => {
    renderAppLayout('/summer/sessions')
    fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/i }))
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: /Refresh Bunking/i })
      if (!btn.querySelector('.animate-spin')) throw new Error('not pending')
    }, CAPTURE_WAIT)
    expectFixture(
      'state',
      'app-layout-refresh-bunking-pending',
      normalisedOuterHtml(screen.getByRole('button', { name: /Refresh Bunking/i }))
    )
  })
})
