// Kit capture 12c (date): the nav's upload-time title text, summer and weekend, in two time zones (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { AppLayout } from '../../layouts/AppLayout'
import { expectFixture } from './fixture'
import { useZone, ZONES } from './dateZones'
import { normalisedOuterHtml } from './renderSnapshot'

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
let program = 'summer'
vi.mock('../../contexts/ProgramContext', () => ({
  useProgram: () => ({ currentProgram: program, setProgram: vi.fn(), clearProgram: vi.fn() }),
}))
const STATUS = {
  _configured_year: 2026,
  _bunk_requests_uploads: {
    2026: { uploaded_at: '2026-07-04T23:30:00Z', filename: 'requests.csv' },
  },
}
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: () => ({ data: STATUS }),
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

describe.each(ZONES)('AppLayout upload title in %s', (zone, tag) => {
  useZone(zone)

  it.each([
    ['summer', '/summer/sessions', 674],
    ['weekend', '/weekend', 162],
  ] as const)('%s program', (name, path, line) => {
    program = name
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <AppLayout />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const chips = Array.from(document.querySelectorAll('[title^="Uploaded"]'))
    if (chips.length === 0) throw new Error(`no upload chip rendered for ${name}`)
    expectFixture(
      'date',
      `app-layout-${String(line)}-${tag}`,
      chips.map((c) => normalisedOuterHtml(c)).join('\n')
    )
  })
})
