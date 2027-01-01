/**
 * The shell and the season on screen: the top bar's "Assignments synced" line dates the viewed season's own run,
 * and the ways into Debug and Manage keep a season that came with a link. The mocks mirror AppLayout.aid.test.tsx's.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SyncStatus, SyncStatusResponse } from '../hooks/useSyncStatusAPI'

let granted: string[] = []
let isAdmin = false
let year = 2027

/** What the server answers: without a season, each job's newest run of any season; with one, that season's own. */
interface Server {
  any: Partial<SyncStatusResponse>
  seasons: Record<number, Partial<SyncStatusResponse>>
  /** The season's answer is still on its way: the hook hands back the last payload it had meanwhile. */
  onItsWay?: boolean
}
let server: Server
const asked = vi.fn()
/** Asks the server again for a season's runs. */
const askAgain = vi.fn()

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Test User', email: 'test@example.com', avatar: '' },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => isAdmin || granted.includes(p),
    hasAnyPermission: (...ps: string[]) => isAdmin || ps.some((p) => granted.includes(p)),
    isAdmin,
  }),
}))
vi.mock('../contexts/ProgramContext', () => ({
  useProgram: () => ({ currentProgram: 'summer', setProgram: vi.fn(), clearProgram: vi.fn() }),
}))
vi.mock('../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: (opts: { year?: number; enabled?: boolean } = {}) => {
    if (opts.enabled === false) return { data: undefined, isPlaceholderData: false }
    if (opts.year === undefined) return { data: server.any, isPlaceholderData: false }
    asked(opts.year)
    const refetch = () => askAgain(opts.year)
    return server.onItsWay
      ? { data: server.any, isPlaceholderData: true, refetch }
      : { data: server.seasons[opts.year], isPlaceholderData: false, refetch }
  },
}))
vi.mock('../hooks/useTour', () => ({ useTour: () => ({ tourId: null, replay: vi.fn() }) }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => year }))
vi.mock('../hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }))
vi.mock('../services/sync', () => ({
  syncService: { refreshBunking: vi.fn(), refreshFamilyCamp: vi.fn() },
}))
vi.mock('../hooks/useWeekendShellSession', () => ({
  useWeekendShellSession: () => ({ session: undefined, isAdultWeekend: false }),
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn(() => '') },
    authStore: { record: { id: 'user-1' }, onChange: vi.fn(), token: 'test-jwt', isValid: true },
  },
}))
vi.mock('../components/YearSelector', () => ({
  default: ({ aid }: { aid?: boolean }) => (
    <div data-testid="year-selector" data-aid={aid ? 'true' : undefined}>
      2027
    </div>
  ),
}))
vi.mock('../components/CacheStatus', () => ({ default: () => null }))
vi.mock('../components/BunkRequestsUpload', () => ({ default: () => null }))
vi.mock('../components/BrandedLogo', () => ({ BrandedLogo: () => <div>Logo</div> }))
vi.mock('../components/VersionInfo', () => ({
  VersionMenuRow: () => null,
}))
vi.mock('../components/FeedbackModal', () => ({ FeedbackModal: () => null }))
vi.mock('../components/ViewAsSwitcher', () => ({ ViewAsSwitcher: () => null }))
vi.mock('../hooks/useCanViewAs', () => ({ useCanViewAs: () => false }))
import { forgetStaleRefetches } from '../hooks/useStaleSync'
import { syncService } from '../services/sync'
import { AppLayout } from './AppLayout'

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{pathname + search}</div>
}

function open(route: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[route]}>
        <AppLayout />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const run = (end_time: string, created = 0): SyncStatus => ({
  status: 'success',
  end_time,
  summary: { created, updated: 0, skipped: 0, errors: 0 },
})
const SEASONS = { _configured_year: 2027, _synced_years: [2027, 2026] }
/** Noon on the day: 2027 synced this hour, 2026 only last night. */
const HOURLY = run('2026-12-28T19:00:00.000Z', 7)
const NIGHTLY = run('2026-12-28T11:00:00.000Z', 3)
const hoverOf = (text: RegExp) => screen.getByText(text).closest('[title]')?.getAttribute('title')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T20:00:00.000Z'))
  granted = ['bunking.manage']
  isAdmin = false
  year = 2027
  asked.mockClear()
  askAgain.mockClear()
  forgetStaleRefetches()
  server = {
    any: { ...SEASONS, bunk_assignments: HOURLY, bunk_requests: HOURLY },
    seasons: {
      2027: { ...SEASONS, bunk_assignments: HOURLY, bunk_requests: HOURLY },
      2026: { ...SEASONS, bunk_assignments: NIGHTLY, bunk_requests: NIGHTLY },
    },
  }
})
afterEach(() => vi.useRealTimers())

describe("Summer's bar is about the season on screen", () => {
  it('Refresh Bunking pressed without a connection refreshes the season it was pressed in', async () => {
    year = 2026
    const client = new QueryClient()
    const page = () => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/summer/sessions']}>
          <AppLayout />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const { rerender } = render(page())
    onlineManager.setOnline(false)
    try {
      fireEvent.click(screen.getByRole('button', { name: /Refresh Bunking/ }))
      await act(async () => {})
      year = 2025
      rerender(page())
      expect(syncService.refreshBunking).not.toHaveBeenCalled()
    } finally {
      await act(async () => onlineManager.setOnline(true))
    }
    await waitFor(() => expect(syncService.refreshBunking).toHaveBeenCalledTimes(1))
    expect(syncService.refreshBunking).toHaveBeenCalledWith(expect.anything(), 2026)
  })

  it("dates last season's assignments by last season's run, not by this season's newer one", () => {
    year = 2026
    open('/summer/sessions?year=2026')
    expect(screen.getByText('Assignments synced 9h ago')).toBeInTheDocument()
    expect(hoverOf(/^Assignments synced/)).toContain('created 3')
  })

  it("dates this season's assignments by this season's run, also when last season's ran later", () => {
    server.any = { ...SEASONS, bunk_assignments: run('2026-12-28T19:58:00.000Z') }
    open('/summer/sessions')
    expect(screen.getByText('Assignments synced 1h ago')).toBeInTheDocument()
  })

  it('says nothing of assignments in a season no regular sync covers, and does not ask for it', () => {
    year = 2024
    open('/summer/sessions?year=2024')
    expect(screen.queryByText(/Assignments synced/)).toBeNull()
    expect(asked).not.toHaveBeenCalled()
  })

  it("says nothing while the season's own answer is on its way, rather than the other season's time", () => {
    year = 2026
    server.onItsWay = true
    open('/summer/sessions?year=2026')
    expect(screen.queryByText(/Assignments synced/)).toBeNull()
  })

  it('says nothing in a season whose assignments have never synced', () => {
    server.seasons[2027] = SEASONS
    open('/summer/sessions')
    expect(screen.queryByText(/Assignments synced/)).toBeNull()
  })

  // The season's answer is its own cache entry, good for half an hour: back in Summer after the hourly run, it is old.
  it.each([
    ['70 minutes', '2026-12-28T18:50:00.000Z', [[2027]]],
    ['60 minutes', '2026-12-28T19:00:00.000Z', []],
  ])("asks again when the season's last known run is %s old", (_age, at, asks) => {
    server.seasons[2027] = { ...SEASONS, bunk_assignments: run(at) }
    open('/summer/sessions')
    expect(askAgain.mock.calls).toEqual(asks)
  })

  describe("the upload's hover", () => {
    const upload = { filename: 'requests.csv', uploaded_at: '2026-12-26T20:00:00.000Z' }

    it("counts the season's own reading of it", () => {
      year = 2026
      server.any._bunk_requests_uploads = { 2026: upload }
      open('/summer/sessions?year=2026')
      expect(screen.getByText('Requests uploaded 2d ago')).toBeInTheDocument()
      expect(hoverOf(/^Requests uploaded/)).toContain('created 3')
    })

    it('names only the file in a season no regular sync covers', () => {
      year = 2024
      server.any._bunk_requests_uploads = { 2024: upload }
      open('/summer/sessions?year=2024')
      expect(screen.getByText('Requests uploaded 2d ago')).toBeInTheDocument()
      expect(hoverOf(/^Requests uploaded/)).toMatch(/requests\.csv$/)
    })
  })

  it("asks for no season's runs for someone who sees no sync times, or outside Summer", () => {
    granted = []
    open('/summer/sessions').unmount()
    granted = ['bunking.manage']
    open('/weekend/sessions')
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('the ways out of the top bar keep the season', () => {
  beforeEach(() => {
    isAdmin = true
  })

  it.each([
    ['/summer/sessions?year=2026', '?year=2026'],
    ['/summer/sessions', ''],
  ])('on %s', (route, season) => {
    open(route)
    expect(screen.getByRole('link', { name: 'Debug' })).toHaveAttribute(
      'href',
      `/summer/debug${season}`
    )
    fireEvent.click(screen.getByText('Test User'))
    expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute('href', `/manage${season}`)
    expect(screen.getByRole('link', { name: 'Users' })).toHaveAttribute('href', `/users${season}`)
    expect(screen.getByRole('link', { name: 'My Account' })).toHaveAttribute(
      'href',
      `/user${season}`
    )

    fireEvent.click(screen.getByRole('button', { name: 'Summer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Switch Programs' }))
    expect(screen.getByTestId('where').textContent).toBe(`/${season}`)
  })
})
