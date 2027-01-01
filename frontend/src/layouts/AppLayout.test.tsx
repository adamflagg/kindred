import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { SyncStatus, SyncStatusResponse } from '../hooks/useSyncStatusAPI'
import { queryKeys } from '../utils/queryKeys'

// Mock all heavy dependencies before importing AppLayout
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Jane Smith', email: 'jane@example.com', avatar: '' },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}))

// Mutable so individual tests can override permission behavior
let mockPerms = {
  hasPermission: (_p: string) => false,
  isAdmin: false,
}
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => mockPerms,
}))

vi.mock('../hooks/useTour', () => ({
  useTour: () => ({
    tourId: 'test-tour',
    replay: vi.fn(),
  }),
}))

vi.mock('../contexts/ProgramContext', () => ({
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
vi.mock('../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../hooks/useSyncStatusAPI')>()),
  // The server names its seasons in every answer, and Summer's bar asks for the viewed one's own runs by them.
  useSyncStatusAPI: (...args: unknown[]) => {
    const { data } = syncStatusSpy(...args)
    return { data: data && { _configured_year: 2026, ...data }, refetch: vi.fn() }
  },
}))

// 0 is the year before the season is known
let mockYear = 2026
vi.mock('../hooks/useCurrentYear', () => ({
  useYear: () => mockYear,
}))

vi.mock('../hooks/useTheme', () => ({
  useTheme: () => ({
    theme: 'dark',
    toggleTheme: vi.fn(),
  }),
}))

vi.mock('../services/sync', () => ({
  syncService: { refreshBunking: vi.fn(), refreshFamilyCamp: vi.fn() },
}))

let mockWeekendShell: { session: unknown; isAdultWeekend: boolean } = {
  session: undefined,
  isAdultWeekend: false,
}
vi.mock('../hooks/useWeekendShellSession', () => ({
  useWeekendShellSession: () => mockWeekendShell,
}))

vi.mock('../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn(() => '') },
    authStore: {
      record: { id: 'user-1' },
      onChange: vi.fn(),
    },
  },
}))

vi.mock('../components/YearSelector', () => ({
  default: () => <div data-testid="year-selector">2026</div>,
}))

vi.mock('../components/CacheStatus', () => ({
  default: () => <div data-testid="loading-pill" />,
}))

vi.mock('../components/BunkRequestsUpload', () => ({
  // The label goes in an ATTRIBUTE, not text: the fresh-login guard below
  // asserts that no /Requests/ text renders when sync end_times are absent,
  // and a mock that printed "Upload Requests" would break that unrelated test.
  default: ({ label, look }: { label?: string; look?: string }) => (
    <div
      data-testid="bunk-requests-upload"
      data-label={label ?? '(default)'}
      data-look={look ?? 'kit'}
    />
  ),
}))

// Mutable so a test can give the build a guide address, as branding.local.json does in prod.
let mockDocsUrl: string | null = null
vi.mock('../config/branding', async (importActual) => ({
  ...(await importActual<typeof import('../config/branding')>()),
  getDocsUrl: () => mockDocsUrl,
}))

vi.mock('../components/BrandedLogo', () => ({
  BrandedLogo: () => <div>Logo</div>,
}))

vi.mock('../components/VersionInfo', () => ({
  VersionMenuRow: ({ onNavigate }: { onNavigate?: () => void }) => (
    <button data-testid="version-menu-row" onClick={onNavigate} />
  ),
}))

vi.mock('../components/FeedbackModal', () => ({
  FeedbackModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="feedback-modal">Feedback Modal</div> : null,
}))

// The real switcher is covered in ViewAsSwitcher.test.tsx; here it is a stub that
// shows the menu only when AppLayout opens it through the controlled props.
let mockCanViewAs = false
vi.mock('../components/ViewAsSwitcher', () => ({
  ViewAsSwitcher: ({ open }: { open?: boolean }) => (
    <div data-testid="view-as-switcher">{open && <div data-testid="view-as-menu" />}</div>
  ),
}))
vi.mock('../hooks/useCanViewAs', () => ({ useCanViewAs: () => mockCanViewAs }))

const toastError = vi.fn()
const toastSuccess = vi.fn()
const toastPlain = vi.fn()
vi.mock('react-hot-toast', () => ({
  default: Object.assign((...a: unknown[]) => toastPlain(...a), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  }),
}))

import { AppLayout } from './AppLayout'
import { syncService } from '../services/sync'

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

describe('Program Switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: () => false, isAdmin: false }
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })

  it('renders all program labels in the desktop dropdown', () => {
    renderAppLayout()
    // Open the program dropdown
    const programButton = screen.getByText('Summer')
    fireEvent.click(programButton)

    expect(screen.getByText('Summer Bunking')).toBeInTheDocument()
    expect(screen.getByText('Weekend Housing')).toBeInTheDocument()
    expect(screen.getByText('Camp Analytics')).toBeInTheDocument()
  })

  it('no longer renders a mobile hamburger toggle (#1611)', () => {
    renderAppLayout()
    expect(screen.queryByLabelText('Toggle navigation menu')).toBeNull()
  })

  it('keeps the season in the address on the logo, Sessions and Campers links and a program switch', () => {
    const Where = () => <p data-testid="where">{useLocation().pathname + useLocation().search}</p>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/summer/session/2/bunks?year=2025&units=galil']}>
          <AppLayout />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs.filter((h) => h === '/summer/sessions?year=2025')).toHaveLength(2)
    expect(hrefs).toContain('/campers?year=2025')
    fireEvent.click(screen.getByText('Summer'))
    fireEvent.click(screen.getByText('Weekend Housing'))
    expect(screen.getByTestId('where')).toHaveTextContent('/weekend/sessions?year=2025')
  })

  it('renders Switch Programs button in desktop dropdown', () => {
    renderAppLayout()
    const programButton = screen.getByText('Summer')
    fireEvent.click(programButton)

    expect(screen.getByText('Switch Programs')).toBeInTheDocument()
  })
})

describe('the page body waits for the season', () => {
  const renderPage = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/weekend/sessions']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/weekend/sessions" element={<p>0 family weekends</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
  beforeEach(() => {
    mockPerms = { hasPermission: () => false, isAdmin: false }
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })
  afterEach(() => void (mockYear = 2026))

  it('keeps the page out until the season is known, with the header in place', () => {
    mockYear = 0
    renderPage()
    expect(screen.queryByText('0 family weekends')).toBeNull()
    expect(screen.getByTestId('year-selector')).toBeInTheDocument()
  })

  it('leaves the floating "Loading..." pill out: it would blink with every ask', () => {
    mockYear = 0
    renderPage()
    expect(screen.queryByTestId('loading-pill')).toBeNull()
  })

  it('shows the page once it is known', () => {
    renderPage()
    expect(screen.getByTestId('loading-pill')).toBeInTheDocument()
    expect(screen.getByText('0 family weekends')).toBeInTheDocument()
  })
})

describe('Weekend › Setup link (#3511)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: (p: string) => p === 'bunking.manage', isAdmin: false }
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })
  const setup = () => screen.queryByRole('link', { name: 'Setup' })

  it('sits after Campers in Weekend, keeps the season, and is not lit elsewhere', () => {
    renderAppLayout('/weekend/fc4/roster?year=2025')
    expect(setup()).toHaveAttribute('href', '/weekend/setup?year=2025')
    expect(setup()).not.toHaveClass('active')
    const campers = screen.getByRole('link', { name: 'Campers' })
    expect(campers.compareDocumentPosition(setup()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('is lit on any Setup section', () => {
    renderAppLayout('/weekend/setup/aliases')
    expect(setup()).toHaveClass('active')
  })

  it('is Weekend’s only', () => {
    renderAppLayout('/summer/sessions')
    expect(setup()).toBeNull()
  })

  it('is hidden without the bunking permission', () => {
    mockPerms = { hasPermission: () => false, isAdmin: false }
    renderAppLayout('/weekend/sessions')
    expect(setup()).toBeNull()
  })

  it('leaves Manage out of the account menu for someone whose only page there moved', () => {
    renderAppLayout('/weekend/sessions')
    fireEvent.click(screen.getByText('Jane Smith'))
    expect(screen.getByRole('link', { name: 'My Account' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Manage' })).toBeNull()
  })
})

describe('Summer › Setup link (#3511)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: () => true, isAdmin: true }
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })
  const setup = () => screen.queryByRole('link', { name: 'Setup' })

  it('sits between Campers and Debug, keeps the season, and is not lit elsewhere', () => {
    renderAppLayout('/summer/sessions?year=2025')
    expect(setup()).toHaveAttribute('href', '/summer/setup?year=2025')
    expect(setup()).not.toHaveClass('active')
    const names = screen.getAllByRole('link').map((link) => link.textContent)
    expect(names.slice(names.indexOf('Campers'), names.indexOf('Debug') + 1)).toEqual([
      'Campers',
      'Setup',
      'Debug',
    ])
  })

  it('is lit on either Setup tab', () => {
    renderAppLayout('/summer/setup/requests')
    expect(setup()).toHaveClass('active')
  })

  it('is hidden from everyone but administrators, Bunking Staff included', () => {
    mockPerms = { hasPermission: () => true, isAdmin: false }
    renderAppLayout('/summer/sessions')
    expect(setup()).toBeNull()
  })
})

describe('View as switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCanViewAs = false
    mockPerms = { hasPermission: () => false, isAdmin: false }
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })

  // Owner ruling 2026-10-01: the preview strip sits above the nav, inside the
  // same sticky block, never in the nav bar itself.
  it('mounts the View as switcher above the nav, in the same sticky block', () => {
    renderAppLayout()
    const switcher = screen.getByTestId('view-as-switcher')
    const nav = document.querySelector('nav')!
    expect(nav.contains(switcher)).toBe(false)
    expect(switcher.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(switcher.parentElement).toBe(nav.parentElement)
    expect(switcher.parentElement).toHaveClass('sticky')
  })

  // Owner ruling 2026-10-01: "View as" lives in the user menu; the bar shows it
  // only while previewing (that part is the switcher's own concern).
  it('adds "View as…" to the user menu for a real admin; clicking it closes the menu and opens the View as menu', () => {
    mockCanViewAs = true
    renderAppLayout()
    expect(screen.queryByTestId('view-as-menu')).toBeNull()
    fireEvent.click(screen.getByText('Jane Smith'))
    expect(screen.getByText('My Account')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /View as…/ }))
    expect(screen.getByTestId('view-as-menu')).toBeInTheDocument()
    expect(screen.queryByText('My Account')).toBeNull()
  })

  // Owner ruling 2026-10-12: the version moved out of the user menu into the Help menu.
  it('no longer shows the version in the user menu', () => {
    renderAppLayout()
    fireEvent.click(screen.getByText('Jane Smith'))
    expect(screen.getByText('My Account')).toBeInTheDocument()
    expect(screen.queryByTestId('version-menu-row')).toBeNull()
  })

  it('has no "View as…" item for anyone who cannot switch', () => {
    mockCanViewAs = false
    renderAppLayout()
    fireEvent.click(screen.getByText('Jane Smith'))
    expect(screen.getByText('My Account')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /View as…/ })).toBeNull()
  })
})

describe('Help Menu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: () => false, isAdmin: false }
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })

  it('renders the help button with ? icon', () => {
    renderAppLayout()
    const helpButton = screen.getByLabelText('Help menu')
    expect(helpButton).toBeInTheDocument()
  })

  it('opens help dropdown on click', () => {
    renderAppLayout()
    const helpButton = screen.getByLabelText('Help menu')
    fireEvent.click(helpButton)

    expect(screen.getByText('Report a Problem')).toBeInTheDocument()
    expect(screen.getByText('Tour This Page')).toBeInTheDocument()
  })

  it('hides the Staff Guide item when the build has no docs_url', () => {
    mockDocsUrl = null
    renderAppLayout()
    fireEvent.click(screen.getByLabelText('Help menu'))
    expect(screen.queryByText('Staff Guide')).toBeNull()
    expect(screen.getByText('Report a Problem')).toBeInTheDocument()
  })

  it('puts Staff Guide first in the Help menu when docs_url is set, and closes the menu on click', () => {
    mockDocsUrl = 'https://guide.example.test'
    try {
      renderAppLayout()
      fireEvent.click(screen.getByLabelText('Help menu'))
      const guide = screen.getByRole('link', { name: /Staff Guide/ })
      const report = screen.getByText('Report a Problem')
      expect(guide.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const menu = guide.closest('.absolute')
      expect(menu).not.toBeNull()
      expect(report.closest('.absolute')).toBe(menu)
      fireEvent.click(guide)
      expect(screen.queryByText('Report a Problem')).toBeNull()
    } finally {
      mockDocsUrl = null
    }
  })

  it('puts the version row in the Help menu after the other items, and closes the menu on click', () => {
    renderAppLayout()
    expect(screen.queryByTestId('version-menu-row')).toBeNull()
    fireEvent.click(screen.getByLabelText('Help menu'))
    const row = screen.getByTestId('version-menu-row')
    const tour = screen.getByText('Tour This Page')
    expect(tour.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(row.closest('.absolute')).toHaveClass('w-64')
    fireEvent.click(row)
    expect(screen.queryByText('Report a Problem')).toBeNull()
  })

  it('opens feedback modal when Report a Problem is clicked', () => {
    renderAppLayout()
    fireEvent.click(screen.getByLabelText('Help menu'))
    fireEvent.click(screen.getByText('Report a Problem'))

    expect(screen.getByTestId('feedback-modal')).toBeInTheDocument()
  })

  it('shows Tour This Page when tourId is truthy', () => {
    renderAppLayout()
    fireEvent.click(screen.getByLabelText('Help menu'))

    expect(screen.getByText('Report a Problem')).toBeInTheDocument()
    expect(screen.getByText('Tour This Page')).toBeInTheDocument()
  })

  it('hides Tour This Page when tourId is falsy', async () => {
    const useTourModule = await import('../hooks/useTour')
    vi.spyOn(useTourModule, 'useTour').mockReturnValue({
      tourId: null,
      replay: vi.fn(),
    })

    renderAppLayout()
    fireEvent.click(screen.getByLabelText('Help menu'))

    expect(screen.getByText('Report a Problem')).toBeInTheDocument()
    expect(screen.queryByText('Tour This Page')).not.toBeInTheDocument()
  })
})

describe('AppLayout sync-status polling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })

  /**
   * The shell is no longer the only consumer of this query: `useSyncSequenceRun`
   * subscribes to the same cache entry for the two refresh chains
   * (kindred#2478 §4, kindred#2587), and `RefreshHousingButton` reads it for the
   * modal's last-refreshed line. So the assertion is over EVERY call rather than
   * the last one — the spec being pinned is that NO consumer in the shell reads
   * the protected endpoint without `bunking.manage`, which is stronger than what
   * a single-call assertion said.
   */
  function resolvedEnabledFlags(): boolean[] {
    return syncStatusSpy.mock.calls.map(
      (call) => (call[0] as { enabled?: boolean } | undefined)?.enabled ?? true
    )
  }

  it('passes enabled: false to every consumer when user lacks bunking.manage', () => {
    mockPerms = { hasPermission: () => false, isAdmin: false }
    renderAppLayout()
    const flags = resolvedEnabledFlags()
    expect(flags.length).toBeGreaterThan(0)
    expect(flags.every((enabled) => enabled === false)).toBe(true)
  })

  it('passes enabled: true when user has bunking.manage', () => {
    mockPerms = {
      hasPermission: (p: string) => p === 'bunking.manage',
      isAdmin: false,
    }
    renderAppLayout()
    const flags = resolvedEnabledFlags()
    expect(flags.length).toBeGreaterThan(0)
    expect(flags.every((enabled) => enabled === true)).toBe(true)
  })
})

describe('AppLayout sync-status labels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = {
      hasPermission: (p: string) => p === 'bunking.manage',
      isAdmin: false,
    }
    const iso = '2026-04-22T12:00:00.000Z'
    syncStatusSpy.mockImplementation(() => ({
      data: {
        bunk_assignments: {
          status: 'success',
          end_time: iso,
          start_time: iso,
          summary: { created: 1, updated: 2, skipped: 0, errors: 0 },
        },
        bunk_requests: {
          status: 'success',
          end_time: iso,
          start_time: iso,
          summary: { created: 3, updated: 4, skipped: 1, errors: 0 },
        },
        // The request-text span reads the UPLOAD timestamp and nothing else —
        // a `bunk_requests` run on its own renders no line at all (see the
        // no-fallback test below). The sync summary above still reaches the
        // TOOLTIP, which is what the hover test asserts on.
        _bunk_requests_uploads: {
          2026: { uploaded_at: iso, filename: 'BunkRequests_2026-04-22.csv' },
        },
      } as unknown as SyncStatusResponse,
    }))
  })

  it('renders "Assignments synced ..." label with lowercase synced', () => {
    renderAppLayout()
    expect(screen.getByText(/Assignments synced/)).toBeInTheDocument()
  })

  // The shared FreshnessChip grammar (2026-10-08): compact age, and the icon
  // says where the data came from — refresh for a CampMinder sync, upload for
  // a CSV — so the synced/uploaded distinction survives at a glance.
  it('renders the summer pair compactly, a sync with the refresh icon and the upload with the upload icon', () => {
    renderAppLayout()
    const assignments = screen.getByText(/^Assignments synced (just now|\d+(m|h|d|mo|y) ago)$/)
    const requests = screen.getByText(/^Requests uploaded (just now|\d+(m|h|d|mo|y) ago)$/)
    expect(assignments.querySelector('svg.lucide-refresh-cw')).not.toBeNull()
    expect(requests.querySelector('svg.lucide-upload')).not.toBeNull()
  })

  // WAS: 'renders "Requests synced ..." label'. The fallback that produced that
  // label is gone — see the no-fallback test at the end of this describe — so the
  // request-text span now only ever renders the UPLOAD wording.
  it('renders "Requests uploaded ..." label off the CSV upload timestamp', () => {
    renderAppLayout()
    expect(screen.getByText(/Requests uploaded/)).toBeInTheDocument()
    expect(screen.queryByText(/Requests synced/)).not.toBeInTheDocument()
  })

  it('Requests label exposes richer detail via tooltip on hover', () => {
    renderAppLayout()
    const requestsLabel = screen.getByText(/Requests uploaded/)
    const tooltipHost = requestsLabel.closest('[title]')
    expect(tooltipHost).not.toBeNull()
    const title = tooltipHost?.getAttribute('title') ?? ''
    expect(title).toMatch(/2026-04-22/)
    expect(title).toMatch(/created 3, updated 4, skipped 1, errors 0/)
  })
})

describe('AppLayout requests upload label', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = {
      hasPermission: (p: string) => p === 'bunking.manage',
      isAdmin: false,
    }
  })

  // Use an upload time well in the past so the relative phrase is stable
  // across test runs ("about 1 month ago" instead of e.g. "less than a minute ago").
  const uploadedAt = '2026-04-04T14:13:00.000Z'
  const syncIso = '2026-04-22T12:00:00.000Z'

  function mockWithUpload(filename: string) {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        bunk_assignments: {
          status: 'success',
          end_time: syncIso,
          start_time: syncIso,
          summary: { created: 1, updated: 2, skipped: 0, errors: 0 },
        },
        bunk_requests: {
          status: 'success',
          end_time: syncIso,
          start_time: syncIso,
          summary: { created: 3, updated: 4, skipped: 1, errors: 0 },
        },
        _bunk_requests_uploads: { 2026: { filename, uploaded_at: uploadedAt } },
      } as unknown as SyncStatusResponse,
    }))
  }

  it('uses upload time with relative-only wording in the label (#1706)', () => {
    mockWithUpload('BunkRequests_2026-04-04.csv')
    renderAppLayout()

    const label = screen.getByText(/Requests uploaded/)
    expect(label).toBeInTheDocument()
    // Relative phrase ("ago" suffix) is what's shown inline
    expect(label.textContent).toMatch(/ago/)
    // #1706: the absolute date must NOT appear in the visible label — rendering
    // both the full timestamp and the relative phrase made the header status
    // string too long. The absolute time moves to the tooltip instead.
    expect(label.textContent).not.toMatch(/Apr 4/)
    // Should NOT use the sync end_time wording when upload metadata exists
    expect(screen.queryByText(/Requests synced/)).not.toBeInTheDocument()
  })

  it('exposes the original CSV filename and absolute upload time via tooltip (#1706)', () => {
    mockWithUpload('BunkRequests_2026-04-04.csv')
    renderAppLayout()
    const label = screen.getByText(/Requests uploaded/)
    const tooltipHost = label.closest('[title]')
    expect(tooltipHost).not.toBeNull()
    const title = tooltipHost?.getAttribute('title') ?? ''
    expect(title).toContain('BunkRequests_2026-04-04.csv')
    // Absolute date preserved in the tooltip now that it's out of the label
    expect(title).toMatch(/Apr 4/)
  })

  // WAS: 'falls back to "Requests synced" wording when upload metadata is
  // missing'. That fallback was REMOVED by owner ruling 2026-08-28, and this
  // test is its inverse rather than its deletion.
  //
  // Request text reaches Kindred only by CSV upload; the `bunk_requests` job
  // re-processes the same file on the daily cron and reports success every
  // time. Measured on a dev snapshot, its last three runs were
  // `created=0 updated=0 skipped=2354`, so this branch rendered "Requests
  // synced 1 day ago" while the newest text on disk was eight days old — a job
  // that RAN reported as text that ARRIVED, which is the exact lie kindred#2481
  // and kindred#2570 were filed about. Weekend never had the fallback
  // (kindred#2570 ruled it out); summer now matches.
  it('renders NO request-text line when no CSV has ever been uploaded, even with a successful bunk_requests run', () => {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        bunk_requests: {
          status: 'success',
          end_time: syncIso,
          start_time: syncIso,
          summary: { created: 0, updated: 0, skipped: 2354, errors: 0 },
        },
      } as SyncStatusResponse,
    }))
    renderAppLayout()
    expect(screen.queryByText(/Requests synced/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Requests uploaded/)).not.toBeInTheDocument()
  })

  // One file used to date every season: upload for one, view another, and the bar still said
  // "Requests uploaded". The viewed season here is 2026.
  it('renders no request-text line for a season that never had an upload, whatever another season has', () => {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        bunk_assignments: { status: 'success', end_time: syncIso, start_time: syncIso },
        _bunk_requests_uploads: { 2025: { filename: 'last-season.csv', uploaded_at: uploadedAt } },
      } as unknown as SyncStatusResponse,
    }))
    renderAppLayout()
    expect(screen.getByText(/Assignments synced/)).toBeInTheDocument()
    expect(screen.queryByText(/Requests uploaded/)).not.toBeInTheDocument()
  })

  it("dates the line by the viewed season's own upload, not a newer one for another season", () => {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        _bunk_requests_uploads: {
          2026: { filename: 'this-season.csv', uploaded_at: uploadedAt },
          2027: { filename: 'next-season.csv', uploaded_at: syncIso },
        },
      } as unknown as SyncStatusResponse,
    }))
    renderAppLayout()
    const title = screen
      .getByText(/Requests uploaded/)
      .closest('[title]')
      ?.getAttribute('title')
    expect(title).toContain('this-season.csv')
  })

  // The other half of the same rule: the ASSIGNMENTS line is unaffected and must
  // still render off `bunk_assignments`, so removing the request-text fallback
  // cannot silently take the whole group down with it.
  // A dry run stays in the slot (Manage > Sync shows it) but wrote nothing: the line and its
  // hover date the assignments by the last REAL run the backend attaches as last_real_run.
  it('dates the assignments line by the last real run, never a dry run', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-04-22T18:00:00.000Z'))
    try {
      syncStatusSpy.mockImplementation(() => ({
        data: {
          bunk_assignments: {
            status: 'success',
            end_time: '2026-04-22T17:59:00.000Z',
            dry_run: true,
            summary: { created: 99, updated: 0, skipped: 0, errors: 0 },
            last_real_run: {
              status: 'success',
              end_time: '2026-04-22T12:00:00.000Z',
              summary: { created: 1, updated: 2, skipped: 0, errors: 0 },
            },
          },
        } as SyncStatusResponse,
      }))
      renderAppLayout()
      const line = screen.getByText(/^Assignments synced 6h ago$/)
      const hover = line.closest('[title]')?.getAttribute('title') ?? ''
      expect(hover).toContain('Apr 22, 5:00 AM')
      expect(hover).toContain('created 1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows no assignments line when the only bunk_assignments run is a dry run', () => {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        bunk_assignments: { status: 'success', end_time: syncIso, dry_run: true },
      } as SyncStatusResponse,
    }))
    renderAppLayout()
    expect(screen.queryByText(/Assignments synced/)).not.toBeInTheDocument()
  })

  it('still renders the assignments line when only bunk_assignments has run', () => {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        bunk_assignments: { status: 'success', end_time: syncIso, start_time: syncIso },
      } as SyncStatusResponse,
    }))
    renderAppLayout()
    expect(screen.getByText(/Assignments synced/)).toBeInTheDocument()
    expect(screen.queryByText(/Requests/)).not.toBeInTheDocument()
  })
})

// Regression boundary: sentinel shape returned on 401, not the full
// pb.afterSend async-redirect race. See #1011 for the discriminated-union fix.
describe('AppLayout fresh-login crash guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Grant bunking.manage so the sync-status bar renders
    mockPerms = {
      hasPermission: (p: string) => p === 'bunking.manage',
      isAdmin: false,
    }
  })

  it('does not throw when syncStatus has bunk_assignments but no bunk_requests', () => {
    syncStatusSpy.mockImplementation(() => ({
      data: { bunk_assignments: { status: 'idle' } } as SyncStatusResponse,
    }))
    expect(() => renderAppLayout()).not.toThrow()
  })

  it('renders the nav without sync labels when end_times are absent', () => {
    syncStatusSpy.mockImplementation(() => ({ data: {} as SyncStatusResponse }))
    renderAppLayout()
    expect(screen.queryByText(/Assignments/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Requests/)).not.toBeInTheDocument()
  })
})

// Nav consolidation: /admin folded into /manage as one top-level tab (#1895,
// #450). There must be exactly one entry ("Manage"), never a separate "Admin"
// entry — an admin having two links into the same layout would be the old split
// resurfacing. Owner ruling 2026-10-01: Users and Manage left the top bar for
// the user menu, for every program.
describe('AppLayout Users and Manage in the user menu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCanViewAs = false
    syncStatusSpy.mockImplementation(() => ({ data: null }))
  })

  const openUserMenu = () => fireEvent.click(screen.getByText('Jane Smith'))

  it('has neither Users nor Manage in the bar', () => {
    mockPerms = { hasPermission: () => true, isAdmin: true }
    renderAppLayout()
    expect(screen.queryByRole('link', { name: 'Users' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Manage' })).toBeNull()
  })

  it('shows Users but no Manage for a user with no manage-tab permission', () => {
    mockPerms = { hasPermission: () => false, isAdmin: false }
    renderAppLayout()
    openUserMenu()
    expect(screen.getByRole('link', { name: 'Users' })).toHaveAttribute('href', '/users')
    expect(screen.queryByRole('link', { name: 'Manage' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
  })

  it('shows exactly one Manage item for a user with a single manage-tab permission', () => {
    mockPerms = { hasPermission: (p: string) => p === 'metrics.geo', isAdmin: false }
    renderAppLayout()
    openUserMenu()
    expect(screen.getAllByRole('link', { name: 'Manage' })).toHaveLength(1)
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
  })

  it('shows one Manage item for an admin, in order My Account, Users, Manage, View as…', () => {
    mockPerms = { hasPermission: () => false, isAdmin: true }
    mockCanViewAs = true
    renderAppLayout()
    openUserMenu()
    expect(screen.getAllByRole('link', { name: 'Manage' })).toHaveLength(1)
    const order = ['My Account', 'Users', 'Manage', 'View as…'].map((name) =>
      screen.getByRole(name === 'View as…' ? 'button' : 'link', { name })
    )
    for (let i = 0; i < order.length - 1; i++) {
      expect(
        order[i]!.compareDocumentPosition(order[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
  })

  it('closes the menu when an item is chosen', () => {
    mockPerms = { hasPermission: () => false, isAdmin: true }
    renderAppLayout()
    openUserMenu()
    fireEvent.click(screen.getByRole('link', { name: 'Users' }))
    expect(screen.queryByText('My Account')).toBeNull()
  })

  it('marks the item for the route you are on', () => {
    mockPerms = { hasPermission: () => false, isAdmin: true }
    renderAppLayout('/users')
    openUserMenu()
    expect(screen.getByRole('link', { name: 'Users' })).toHaveClass('bg-muted/50')
    expect(screen.getByRole('link', { name: 'Manage' })).not.toHaveClass('bg-muted/50')
  })
})

/**
 * The weekend freshness stack — kindred#2570 (the ingest-age indicator) and
 * kindred#2478 §4 (the `Housing synced` line beside it and `Upload Bunk
 * Notes`). Both edit the same group, which is why they are one change.
 */
describe('AppLayout weekend freshness stack', () => {
  const housingIso = '2026-04-22T12:00:00.000Z'
  const uploadedAt = '2026-04-04T14:13:00.000Z'

  function mockWeekendSyncStatus(overrides: Partial<SyncStatusResponse> = {}) {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        lodging_assignments: {
          status: 'success',
          end_time: housingIso,
          start_time: housingIso,
          summary: { created: 1, updated: 2, skipped: 0, errors: 0 },
        },
        // The nav's "Housing synced" line dates from the job that PULLS from
        // CampMinder, not the year-wide transform above (kindred#2601). No
        // `session` here means the run covered every weekend — the nightly
        // cron's shape, and the one that keeps a timestamp available.
        household_custom_values_family_camp: {
          status: 'success',
          end_time: housingIso,
          start_time: housingIso,
        },
        _bunk_requests_uploads: {
          2026: { filename: 'BunkRequests_2026-04-04.csv', uploaded_at: uploadedAt },
        },
        ...overrides,
      } as unknown as SyncStatusResponse,
    }))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: (p: string) => p === 'bunking.manage', isAdmin: false }
    // A RESOLVED family weekend. `session: undefined` with `isAdultWeekend:
    // false` is the LOADING state, not a family one — the hook computes
    // `session?.session_type === 'adult'`, so an unresolved session and a
    // family session are indistinguishable on that flag alone. These tests
    // mean "a family weekend, loaded", which is this.
    mockWeekendShell = {
      // `housing_synced_at` is resolved PER WEEKEND server-side, out of
      // `sync_runs` history (kindred#2617). By the time the shell holds it, it
      // is a fact about this weekend — which is why the freshness tests below
      // vary the session rather than the sync-status payload.
      session: { session_type: 'family', session_cm_id: 900, housing_synced_at: housingIso },
      isAdultWeekend: false,
    }
    mockWeekendSyncStatus()
  })

  /**
   * The loading window is an ADULT weekend's window too. `isAdultWeekend` is
   * `false` until `session` resolves, so gating on it alone renders both
   * housing controls for every weekend for as long as the session takes to
   * load — including the adult weekends §5.1 says must never see them.
   */
  it('renders neither housing control until the session resolves', () => {
    mockWeekendShell = { session: undefined, isAdultWeekend: false }
    renderAppLayout('/weekend/fc4')
    expect(screen.queryByText(/Housing synced/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Refresh Housing/i })).not.toBeInTheDocument()
    // The program-agnostic CSV lane is unaffected — it does not depend on the
    // session's type at all, so this proves the gate is targeted rather than
    // hiding the whole weekend action group during loading.
    expect(screen.getByTestId('bunk-requests-upload')).toBeInTheDocument()
  })

  it('renders "Housing synced ..." off THIS weekend\'s CampMinder pull', () => {
    renderAppLayout('/weekend/fc4')
    const label = screen.getByText(/Housing synced/)
    expect(label.textContent).toMatch(/ago/)
  })

  it('renders the weekend pair in the same compact grammar as summer', () => {
    renderAppLayout('/weekend/fc4')
    const housing = screen.getByText(/^Housing synced \d+(m|h|d|mo|y) ago$/)
    const notes = screen.getByText(/^Bunk notes uploaded \d+(m|h|d|mo|y) ago$/)
    expect(housing.querySelector('svg.lucide-refresh-cw')).not.toBeNull()
    expect(notes.querySelector('svg.lucide-upload')).not.toBeNull()
  })

  /**
   * The hover and the visible "N ago" must describe ONE run (kindred#2760).
   * The tooltip used to be built from `lodging_assignments` — a different,
   * year-wide job — so its absolute time and counts could disagree with the
   * relative time printed inches away.
   */
  it('builds the hover from the same timestamp as the visible time, not lodging_assignments', () => {
    mockWeekendSyncStatus({
      lodging_assignments: {
        status: 'success',
        end_time: '2026-04-25T09:30:00.000Z',
        start_time: '2026-04-25T09:30:00.000Z',
        summary: { created: 7, updated: 8, skipped: 0, errors: 0 },
      },
    })
    renderAppLayout('/weekend/fc4')
    const title =
      screen
        .getByText(/Housing synced/)
        .closest('[title]')
        ?.getAttribute('title') ?? ''
    expect(title).toBe('Last housing sync • Apr 22, 5:00 AM')
  })

  /**
   * 🚨 The nav line and the Refresh Housing modal are inches apart and must
   * never disagree — one claiming two minutes while the other goes quiet is
   * worse than either alone. Both read `weekendHousingSyncedAt`, and since
   * kindred#2617 both read it off the SAME weekend object, so there is no
   * second calculation left to drift.
   *
   * A weekend no run has ever covered has no attributable time, and "" is how
   * the payload says so. Borrowing a neighbour's would be a claim about data
   * this weekend does not have.
   */
  it('withholds "Housing synced" for a weekend with no attributable run', () => {
    mockWeekendShell = {
      session: { session_type: 'family', session_cm_id: 900, housing_synced_at: '' },
      isAdultWeekend: false,
    }
    renderAppLayout('/weekend/fc4')
    expect(screen.queryByText(/Housing synced/)).not.toBeInTheDocument()
  })

  /**
   * The sync-status payload keeps ONE slot per job, so its
   * `household_custom_values_family_camp` entry is whichever weekend was
   * refreshed last. Reading it here is what made a weekend go quiet because a
   * neighbour had been refreshed; the line must ignore it entirely now.
   */
  it('ignores the sync-status slot, whatever weekend it names', () => {
    mockWeekendSyncStatus({
      household_custom_values_family_camp: {
        status: 'success',
        end_time: housingIso,
        start_time: housingIso,
        session: '999999',
      },
    })
    renderAppLayout('/weekend/fc4')
    expect(screen.getByText(/Housing synced/)).toBeInTheDocument()
  })

  it('renders "Bunk notes uploaded ..." off the CSV upload timestamp (#2570)', () => {
    renderAppLayout('/weekend/fc4')
    const label = screen.getByText(/Bunk notes uploaded/)
    expect(label.textContent).toMatch(/ago/)
    // #1706: relative-only inline; the absolute time lives in the tooltip.
    expect(label.textContent).not.toMatch(/Apr 4/)
  })

  it('leaves "Bunk notes uploaded" out for a season that never had an upload', () => {
    mockWeekendSyncStatus({
      _bunk_requests_uploads: { 2025: { filename: 'last-season.csv', uploaded_at: uploadedAt } },
    })
    renderAppLayout('/weekend/fc4')
    expect(screen.getByText(/Housing synced/)).toBeInTheDocument()
    expect(screen.queryByText(/Bunk notes uploaded/)).not.toBeInTheDocument()
  })

  it('puts Housing synced BEFORE Bunk notes uploaded, mirroring summer', () => {
    renderAppLayout('/weekend/fc4')
    const housing = screen.getByText(/Housing synced/)
    const notes = screen.getByText(/Bunk notes uploaded/)
    // Node.DOCUMENT_POSITION_FOLLOWING === 4
    expect(housing.compareDocumentPosition(notes) & 4).toBeTruthy()
  })

  it('exposes the CSV filename and absolute upload time via tooltip', () => {
    renderAppLayout('/weekend/fc4')
    const label = screen.getByText(/Bunk notes uploaded/)
    const tooltipHost = label.closest('[title]')
    expect(tooltipHost).not.toBeNull()
    const title = tooltipHost?.getAttribute('title') ?? ''
    expect(title).toContain('BunkRequests_2026-04-04.csv')
    expect(title).toMatch(/Apr 4/)
  })

  it("does NOT render summer's own labels on the weekend surface", () => {
    mockWeekendSyncStatus({
      bunk_assignments: { status: 'success', end_time: housingIso },
    })
    renderAppLayout('/weekend/fc4')
    expect(screen.queryByText(/Assignments synced/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Requests uploaded/)).not.toBeInTheDocument()
  })

  // kindred#2570: `bunking_notes` reaches Kindred ONLY by CSV, so summer's
  // "Requests synced" fallback off bunk_requests.end_time would report the
  // hourly job's `success created=0 updated=0 skipped=1732` as freshness —
  // which is precisely the lie the issue is about.
  it('renders NO bunk-notes line at all when no CSV has ever been uploaded', () => {
    syncStatusSpy.mockImplementation(() => ({
      data: {
        lodging_assignments: { status: 'success', end_time: housingIso },
        bunk_requests: { status: 'success', end_time: housingIso },
      } as SyncStatusResponse,
    }))
    renderAppLayout('/weekend/fc4')
    expect(screen.getByText(/Housing synced/)).toBeInTheDocument()
    expect(screen.queryByText(/Bunk notes/)).not.toBeInTheDocument()
    expect(screen.queryByText(/synced.*ago/)).not.toHaveTextContent(/Requests/)
    expect(screen.queryByText(/Requests synced/)).not.toBeInTheDocument()
  })

  it('renders nothing at all without bunking.manage', () => {
    mockPerms = { hasPermission: () => false, isAdmin: false }
    renderAppLayout('/weekend/fc4')
    expect(screen.queryByText(/Housing synced/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Bunk notes uploaded/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('bunk-requests-upload')).toBeNull()
  })

  it("renders Upload Bunk Notes, not summer's Upload Requests", () => {
    renderAppLayout('/weekend/fc4')
    const upload = screen.getByTestId('bunk-requests-upload')
    expect(upload.getAttribute('data-label')).toBe('Upload Bunk Notes')
  })

  it.each(['/weekend/fc4', '/summer/sessions'])(
    'draws the upload in the season bar look on %s',
    (path) => {
      // Question 287 picked the look of the boards' headers, not of the season bar.
      renderAppLayout(path)
      expect(screen.getByTestId('bunk-requests-upload').getAttribute('data-look')).toBe('seasonBar')
    }
  )

  it("leaves summer's upload label at its default", () => {
    renderAppLayout('/summer/sessions')
    const upload = screen.getByTestId('bunk-requests-upload')
    expect(upload.getAttribute('data-label')).toBe('(default)')
  })
})

/**
 * An ADULT weekend shows `Housing synced` too (kindred#2760, owner ruling
 * 2026-09-23, reversing kindred#2478 §5.1). The bounded daily PERSON pass now
 * covers adult-program attendees, and the server dates an adult weekend from
 * that pass's history — so the line reads the weekend's own
 * `housing_synced_at`, exactly as a family weekend's does. Refresh Housing
 * stays hidden: its guard still refuses an adult weekend. The CSV lane is
 * program-agnostic and is NOT affected.
 */
describe('AppLayout adult weekend', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: (p: string) => p === 'bunking.manage', isAdmin: false }
    mockWeekendShell = {
      session: {
        session_type: 'adult',
        session_cm_id: 901,
        housing_synced_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      },
      isAdultWeekend: true,
    }
    syncStatusSpy.mockImplementation(() => ({
      data: {
        lodging_assignments: { status: 'success', end_time: '2026-04-22T12:00:00.000Z' },
        _bunk_requests_uploads: {
          2026: {
            filename: 'BunkRequests_2026-04-04.csv',
            uploaded_at: '2026-04-04T14:13:00.000Z',
          },
        },
      } as unknown as SyncStatusResponse,
    }))
  })

  it('renders "Housing synced ..." off THIS adult weekend\'s pull', () => {
    renderAppLayout('/weekend/ww')
    expect(screen.getByText(/Housing synced/).textContent).toMatch(/ago/)
  })

  it('withholds "Housing synced" for an adult weekend with no attributable run', () => {
    mockWeekendShell = {
      session: { session_type: 'adult', session_cm_id: 901, housing_synced_at: '' },
      isAdultWeekend: true,
    }
    renderAppLayout('/weekend/ww')
    expect(screen.queryByText(/Housing synced/)).not.toBeInTheDocument()
  })

  it('still renders Bunk notes uploaded — the CSV lane is program-agnostic', () => {
    renderAppLayout('/weekend/ww')
    expect(screen.getByText(/Bunk notes uploaded/)).toBeInTheDocument()
  })

  it('still renders Upload Bunk Notes', () => {
    renderAppLayout('/weekend/ww')
    expect(screen.getByTestId('bunk-requests-upload').getAttribute('data-label')).toBe(
      'Upload Bunk Notes'
    )
  })
})

/**
 * kindred#2478 §4 — `Refresh Housing` in the weekend action row.
 *
 * Placement mirrors summer four for four: the upload action, then the refresh
 * action. Hidden on adult weekends for the same reason the `Housing synced`
 * line is (§5.1), and hidden without `bunking.manage` like everything else in
 * the row.
 */
describe('AppLayout Refresh Housing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: (p: string) => p === 'bunking.manage', isAdmin: false }
    mockWeekendShell = {
      session: { session_type: 'family', session_cm_id: 900 },
      isAdultWeekend: false,
    }
    syncStatusSpy.mockImplementation(() => ({
      data: {
        lodging_assignments: { status: 'success', end_time: '2026-04-22T12:00:00.000Z' },
      } as SyncStatusResponse,
    }))
  })

  it('renders on a family weekend, after the upload action', () => {
    renderAppLayout('/weekend/fc4')
    const upload = screen.getByTestId('bunk-requests-upload')
    const refresh = screen.getByRole('button', { name: /Refresh Housing/i })
    // Node.DOCUMENT_POSITION_FOLLOWING === 4
    expect(upload.compareDocumentPosition(refresh) & 4).toBeTruthy()
  })

  it('is hidden on an adult weekend — the chain would refresh nothing (§5.1)', () => {
    mockWeekendShell = {
      session: { session_type: 'adult', session_cm_id: 901 },
      isAdultWeekend: true,
    }
    renderAppLayout('/weekend/ww')
    expect(screen.queryByRole('button', { name: /Refresh Housing/i })).not.toBeInTheDocument()
    // The CSV lane is program-agnostic and stays.
    expect(screen.getByTestId('bunk-requests-upload')).toBeInTheDocument()
  })

  it('is hidden without bunking.manage', () => {
    mockPerms = { hasPermission: () => false, isAdmin: false }
    renderAppLayout('/weekend/fc4')
    expect(screen.queryByRole('button', { name: /Refresh Housing/i })).not.toBeInTheDocument()
  })

  it('does not appear on the summer surface', () => {
    renderAppLayout('/summer/sessions')
    expect(screen.queryByRole('button', { name: /Refresh Housing/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Refresh Bunking/i })).toBeInTheDocument()
  })
})

/** A refresh takes minutes: staff can be on any page when it ends, and its weekend's board is read again all the same. */
it.each(['/weekend/sessions', '/summer/sessions'])(
  'Refresh Housing that ends while %s is open reads the board of its weekend again',
  async (elsewhere) => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: (p: string) => p === 'bunking.manage', isAdmin: false }
    mockWeekendShell = {
      session: { session_type: 'family', session_cm_id: 900 },
      isAdultWeekend: false,
    }
    const job = (status: SyncStatus['status'], end_time: string): SyncStatus => ({
      status,
      end_time,
      session: '900',
    })
    const baseline = job('success', '2026-04-22T09:00:00.000Z')
    const during = {
      persons: job('running', ''),
      lodging_assignments: baseline,
    } as unknown as SyncStatusResponse
    syncStatusSpy.mockImplementation(() => ({ data: during }))
    const client = new QueryClient()
    const board = queryKeys.weekendRoster(2026, 900, '')
    client.setQueryData(board, 'Tamarack 1')
    const page = () => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/weekend/fc4']}>
          <AppLayout />
          <Link to={elsewhere}>leave</Link>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const { rerender } = render(page())
    expect(screen.getByText(/Refreshing housing/)).toBeInTheDocument()

    mockWeekendShell = { session: undefined, isAdultWeekend: false }
    fireEvent.click(screen.getByText('leave'))
    expect(screen.queryByText(/Refreshing housing/)).not.toBeInTheDocument()
    expect(client.getQueryState(board)?.isInvalidated).toBe(false)

    syncStatusSpy.mockImplementation(() => ({
      data: {
        ...during,
        persons: baseline,
        lodging_assignments: job('success', '2026-04-22T09:05:00.000Z'),
      },
    }))
    rerender(page())
    await waitFor(() => expect(client.getQueryState(board)?.isInvalidated).toBe(true))
  }
)

/** kindred#3666: the adult weekends' refresh takes the slot family weekends give Refresh Housing. */
describe('AppLayout Refresh Jotform', () => {
  const jotform = () => screen.queryByRole('button', { name: /Refresh Jotform/i })

  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: (p: string) => p === 'bunking.manage', isAdmin: false }
    mockWeekendShell = {
      session: { session_type: 'adult', session_cm_id: 901 },
      isAdultWeekend: true,
    }
    syncStatusSpy.mockImplementation(() => ({ data: {} as SyncStatusResponse }))
  })

  it('renders on an adult weekend, after the upload action, with no Refresh Housing', () => {
    renderAppLayout('/weekend/ww')
    const refresh = screen.getByRole('button', { name: /Refresh Jotform/i })
    expect(
      screen.getByTestId('bunk-requests-upload').compareDocumentPosition(refresh) & 4
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Refresh Housing/i })).toBeNull()
  })

  it('is absent until the session resolves', () => {
    mockWeekendShell = { session: undefined, isAdultWeekend: false }
    renderAppLayout('/weekend/ww')
    expect(jotform()).toBeNull()
  })

  it('is absent on a family weekend and on summer', () => {
    mockWeekendShell = {
      session: { session_type: 'family', session_cm_id: 900 },
      isAdultWeekend: false,
    }
    const { unmount } = renderAppLayout('/weekend/fc4')
    expect(screen.getByRole('button', { name: /Refresh Housing/i })).toBeInTheDocument()
    expect(jotform()).toBeNull()
    unmount()
    renderAppLayout('/summer/sessions')
    expect(jotform()).toBeNull()
  })

  it('is absent without bunking.manage', () => {
    mockPerms = { hasPermission: () => false, isAdmin: false }
    renderAppLayout('/weekend/ww')
    expect(jotform()).toBeNull()
  })
})

/**
 * kindred#2587 — `Refresh Bunking` used to leave the summer board stale for up
 * to thirty minutes: `refreshBunkingMutation` had `onError` and nothing else,
 * and `hooks/session/useSessionData.ts` inherits the app default 30 minute
 * `staleTime`.
 *
 * ⛔ The obvious fix is harmful and the issue says so: `POST /refresh-bunking`
 * returns `200 {"status":"started"}` immediately while `RunSyncSequence` runs
 * in a goroutine for ~4.7 s, so an `onSuccess` invalidation would refetch the
 * OLD rows and re-mark them fresh for another thirty minutes. The invalidation
 * must hang off COMPLETION DETECTION, which is what these two tests separate.
 */
describe('AppLayout Refresh Bunking staleness (kindred#2587)', () => {
  const CLEANUP_BASELINE = '2026-04-22T09:00:05.000Z'
  /** Approved fictional CampMinder id — see tests/CLAUDE.md. */
  const SESSION_CM_ID = 1000001
  let bunksFromServer = 'Bunk 4'

  function bunkingStatus(overrides: Record<string, unknown> = {}): SyncStatusResponse {
    return {
      bunks: { status: 'success', end_time: '2026-04-22T09:00:01.000Z' },
      bunk_plans: { status: 'success', end_time: '2026-04-22T09:00:02.000Z' },
      bunk_assignments: { status: 'success', end_time: '2026-04-22T09:00:03.000Z' },
      stranded_assignment_cleanup: { status: 'success', end_time: CLEANUP_BASELINE },
      ...overrides,
    } as unknown as SyncStatusResponse
  }

  /**
   * What `GET /api/custom/sync/status` would answer right now.
   *
   * The mocked `useSyncStatusAPI` below is a REAL `useQuery` on the real
   * `['sync-status']` key, so this drives one cache entry rather than a
   * hand-fed hook return. `useSyncSequenceRun.start()` takes its baseline from
   * the reading `invalidateQueries()`' own promise waits for (kindred#2599), so
   * a mock that never reaches the cache would leave the press with no baseline
   * at all — and this file used to synthesise an advancing `dataUpdatedAt` by
   * hand precisely because the old gate could not be exercised any other way.
   */
  let currentStatus: SyncStatusResponse = bunkingStatus()

  /**
   * What the bunking board renders, on the real key from useSessionBunks.
   *
   * `bunksFetches` counts the QUERY FUNCTION, not the render. Asserting on the
   * rendered text cannot detect a wrongful invalidation: React Query keeps
   * serving the cached value until the refetch it triggers settles, so the
   * board still reads `Bunk 4` for the whole of an in-flight refetch. The fetch
   * count moves the instant the invalidation happens.
   */
  const bunksFetches = vi.fn()
  function BunksProbe() {
    const { data } = useQuery({
      queryKey: queryKeys.bunksForSession('1000001', SESSION_CM_ID, [], 2026),
      queryFn: () => {
        bunksFetches()
        return Promise.resolve(bunksFromServer)
      },
    })
    return <div data-testid="board-bunks">{data ?? 'loading'}</div>
  }

  function renderSummerShell() {
    // The app's REAL cache policy — this bug only exists because of it.
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 30 * 60 * 1000,
          gcTime: 60 * 60 * 1000,
          refetchOnWindowFocus: false,
          retry: false,
        },
      },
    })
    // A WARM cache and no polling, which is the state a page at rest is in —
    // and the state kindred#2595 is about. Seeding it rather than letting the
    // mount fetch also keeps the first render synchronous.
    queryClient.setQueryData(queryKeys.syncStatus(), currentStatus)
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/summer/sessions']}>
          <BunksProbe />
          <AppLayout />
        </MemoryRouter>
      </QueryClientProvider>
    )
    return { client: queryClient }
  }

  /** One 3 s poll landing, through the real cache. */
  async function poll(client: QueryClient, overrides: Record<string, unknown> = {}) {
    currentStatus = bunkingStatus(overrides)
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.syncStatus() })
    })
  }

  /**
   * Settle the press: `start()` cancels any in-flight poll, invalidates, and
   * awaits the refetch before it has a baseline to measure the run against.
   */
  async function settlePress() {
    await act(async () => {})
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms = { hasPermission: (p: string) => p === 'bunking.manage', isAdmin: false }
    mockWeekendShell = { session: undefined, isAdultWeekend: false }
    bunksFromServer = 'Bunk 4'
    currentStatus = bunkingStatus()
    syncStatusSpy.mockImplementation(
      (opts?: unknown) =>
        useQuery({
          queryKey: queryKeys.syncStatus(),
          queryFn: () => Promise.resolve(currentStatus),
          enabled: (opts as { enabled?: boolean } | undefined)?.enabled ?? true,
        }) as unknown as { data: SyncStatusResponse | null }
    )
  })

  it('does NOT invalidate when the endpoint merely answers "started"', async () => {
    const { client } = renderSummerShell()
    await screen.findByText('Bunk 4')
    expect(bunksFetches).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/i }))
    await settlePress()
    // The chain is still running; the server has not written anything yet.
    bunksFromServer = 'Bunk 7'
    await poll(client, { bunks: { status: 'running', start_time: '2026-04-22T10:00:01.000Z' } })

    // Refetching HERE would re-mark the old rows fresh for another 30 minutes.
    // A SECOND queryFn call is the failure, whether or not the render caught up.
    await new Promise((r) => setTimeout(r, 100))
    expect(bunksFetches).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('board-bunks').textContent).toBe('Bunk 4')
  })

  it('lands the refreshed bunks on the board at the cutover', async () => {
    const { client } = renderSummerShell()
    await screen.findByText('Bunk 4')

    fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/i }))

    // The press's OWN invalidation refetches and settles here, in the arming
    // gap: nothing has moved yet, and that reading is what becomes the baseline
    // (kindred#2595, kindred#2599). A chain that landed on this very reading
    // would be indistinguishable from an unrelated run that moved the terminal
    // end_time while the page sat idle, which is why it is trusted, not
    // compared.
    await settlePress()

    // The chain finishes between this poll and the last one.
    bunksFromServer = 'Bunk 7'
    await poll(client, {
      stranded_assignment_cleanup: { status: 'success', end_time: '2026-04-22T10:00:06.000Z' },
    })

    // WITHOUT the invalidation this stays "Bunk 4" for thirty minutes.
    // 3 s, not waitFor's 1 s default: the outcome lands a poll, an effect and
    // a refetch after the last act(), and a loaded CI shard has overrun 1 s on
    // the failed-chain twin below (CI run 35895990409).
    await waitFor(() => expect(screen.getByTestId('board-bunks').textContent).toBe('Bunk 7'), {
      timeout: 3000,
    })
  })

  /**
   * The press names the season on screen, so that season is the one it must
   * refresh: after the Oct 15 rollover staff still view the prior one.
   */
  it.each([
    [2027, 2026],
    [2026, undefined],
  ])('with %s the primary season, a press on 2026 sends the year %s', async (primary, sent) => {
    currentStatus = bunkingStatus({ _configured_year: primary })
    renderSummerShell()
    await screen.findByText('Bunk 4')

    fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/i }))
    await waitFor(() =>
      expect(vi.mocked(syncService.refreshBunking)).toHaveBeenCalledWith(expect.anything(), sent)
    )
  })

  /**
   * The press emits "Refreshing bunks & assignments for ...". If the chain then
   * aborts, the handler used to `return` in silence: the board kept its
   * pre-refresh rows and nothing said why. `RefreshHousingButton` toasts the
   * error in exactly this case, and weekend models summer rather than the
   * reverse — so the silence was summer's gap, not weekend's addition.
   */
  it('says so when the chain fails, instead of leaving the board silently stale', async () => {
    const { client } = renderSummerShell()
    await screen.findByText('Bunk 4')

    fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/i }))
    await settlePress()
    // The first job must actually be OBSERVED running, because a failed
    // outcome is reported off the furthest job seen — a chain that goes
    // straight from armed to failed reports nothing at all.
    await poll(client, { bunks: { status: 'running', start_time: '2026-04-22T10:00:01.000Z' } })

    bunksFromServer = 'Bunk 7'
    await poll(client, {
      bunks: { status: 'failed', end_time: '2026-04-22T10:00:02.000Z', error: 'CampMinder 502' },
    })

    // 3 s for the same reason as the success path above; this is the one that
    // overran 1 s in CI.
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1), { timeout: 3000 })
    // Nothing landed, so the board must NOT be swept — a failed chain that
    // refetched would re-mark the old rows fresh for another thirty minutes.
    expect(bunksFetches).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('board-bunks').textContent).toBe('Bunk 4')
  })

  /** The last job only clears out-of-date draft placements, after the new assignments have landed. */
  it('still lands the refreshed bunks when only the last job failed', async () => {
    const { client } = renderSummerShell()
    await screen.findByText('Bunk 4')

    fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/i }))
    await settlePress()
    await poll(client, {
      stranded_assignment_cleanup: {
        status: 'running',
        start_time: '2026-04-22T10:00:05.000Z',
      },
    })
    bunksFromServer = 'Bunk 7'
    await poll(client, {
      stranded_assignment_cleanup: {
        status: 'failed',
        end_time: '2026-04-22T10:00:06.000Z',
        error: 'database is locked',
      },
    })

    await waitFor(() => expect(screen.getByTestId('board-bunks').textContent).toBe('Bunk 7'), {
      timeout: 3000,
    })
    expect(toastError).not.toHaveBeenCalled()
  })

  /**
   * `POST /refresh-bunking` answers `{"status":"started"}` in milliseconds while
   * the chain runs for ~4.7 s, so `isPending` goes false long before the chain
   * is done. Gating the button on the mutation alone re-arms it mid-run and a
   * second press starts a second chain against the same tables.
   */
  it('stays disabled after the endpoint answers, until the chain actually finishes', async () => {
    // The POST is held open so the test, not a race, decides when `isPending`
    // drops. `waitFor` alone cannot pin this: it resolves on its first check,
    // which lands while the mutation is still pending and the button is
    // therefore disabled for the WRONG reason.
    let answerPost: () => void = () => {}
    vi.mocked(syncService.refreshBunking).mockImplementation(
      () =>
        new Promise((resolve) => {
          answerPost = () => resolve({ status: 'started' })
        })
    )

    const { client } = renderSummerShell()
    await screen.findByText('Bunk 4')

    fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/i }))
    await settlePress()
    await poll(client, { bunks: { status: 'running', start_time: '2026-04-22T10:00:01.000Z' } })

    // React Query calls `mutationFn` on a later tick, so `answerPost` is still
    // the no-op default immediately after the click. Resolving it before the
    // real promise exists leaves the POST open forever and the button disabled
    // for the wrong reason — which is exactly what this test must not do.
    await waitFor(() => expect(vi.mocked(syncService.refreshBunking)).toHaveBeenCalled())

    // From here `isPending` is false for the rest of the test, so anything that
    // keeps the button disabled is the CHAIN, which is the whole point.
    await act(async () => {
      answerPost()
    })

    expect(screen.getByRole('button', { name: /Refresh Bunking/i })).toBeDisabled()

    // ... and released once the terminal job moves.
    await poll(client, {
      stranded_assignment_cleanup: { status: 'success', end_time: '2026-04-22T10:00:06.000Z' },
    })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Refresh Bunking/i })).not.toBeDisabled()
    )
  })
})

// A CSV is uploaded from this bar on any page, so the bar is what notices when its requests have been read.
describe('when an uploaded CSV has been read', () => {
  it("counts the pending requests and reads campers' own answers again, whatever page is open", () => {
    mockPerms = { hasPermission: () => true, isAdmin: false }
    const processing = (status: string) =>
      syncStatusSpy.mockImplementation(() => ({
        data: { process_requests: { status } } as unknown as SyncStatusResponse,
      }))
    const client = new QueryClient()
    const count = queryKeys.bunkRequestsCount('1000002', 2026, 'pending', [1000002])
    client.setQueryData(count, 3)
    const answers = queryKeys.originalBunkRequestsByRequesterCmId(1000001, 2026)
    client.setQueryData(answers, [])
    // An open merged row's sources: reading a CSV can merge another answer into it.
    const sources = [...queryKeys.expandedSourceLinksPrefix(), 'request-1']
    client.setQueryData(sources, [])
    const page = () => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/summer/sessions']}>
          <AppLayout />
        </MemoryRouter>
      </QueryClientProvider>
    )
    processing('running')
    const { rerender } = render(page())
    expect(client.getQueryState(count)?.isInvalidated).toBe(false)

    processing('success')
    rerender(page())
    expect(client.getQueryState(count)?.isInvalidated).toBe(true)
    expect(client.getQueryState(answers)?.isInvalidated).toBe(true)
    expect(client.getQueryState(sources)?.isInvalidated).toBe(true)
  })
})
