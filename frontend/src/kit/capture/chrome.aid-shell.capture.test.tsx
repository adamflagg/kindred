// Commit A for plan 10 (page chrome): the Camperships band and shell pieces, pinned on the
// unmigrated AidPageBand, IntakeBandLink, AidNavLinks, AidFreshness and AidSecondaryBarRight.
// Mocks follow each component's own test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { Inbox, Landmark } from 'lucide-react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import type { SyncStatusResponse } from '../../hooks/useSyncStatusAPI'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => true,
    hasAnyPermission: () => true,
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/camperships/useAidIntake', () => ({
  useAidIntakeSummary: () => ({ data: { needs_look: intakeCount } }),
}))
vi.mock('../../hooks/camperships/useAidAsOf', () => ({
  useAidAsOf: () => ({ kind: 'live' }),
}))
vi.mock('../../components/camperships/shell/RemainingLine', () => ({
  RemainingLine: () => <span>Remaining</span>,
}))
vi.mock('../../components/camperships/shell/JumpBox', () => ({
  JumpBox: () => <span>Jump</span>,
}))
const STATUS = {
  _configured_year: 2026,
  financial_aid_applications: { status: 'success', end_time: '2026-10-01T16:00:00Z' },
  aid_postings: { status: 'success', end_time: '2026-10-01T12:00:00Z' },
} as unknown as SyncStatusResponse
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: () => ({ data: STATUS, isPlaceholderData: false }),
}))

let intakeCount = 0

const { AidPageBand } = await import('../../components/camperships/shell/AidPageBand')
const { IntakeBandLink } = await import('../../components/camperships/intake/IntakeBandLink')
const { AidNavLinks } = await import('../../components/camperships/shell/AidNavLinks')
const { AidFreshness } = await import('../../components/camperships/shell/AidFreshness')
const { AidSecondaryBarRight } =
  await import('../../components/camperships/shell/AidSecondaryBarRight')

function first(ui: React.ReactElement, path = '/'): string {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
  const el = view.container.firstElementChild
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-01T18:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 10 capture: Camperships band and shell', () => {
  it('aid-band-live-stats', () => {
    expectFixture(
      'page-head',
      'aid-band-live-stats',
      first(
        <AidPageBand
          icon={Landmark}
          title="Money"
          subtitle="Season 2026 · what CampMinder posted"
          asOf={{ kind: 'live' }}
          stats={<span>x</span>}
        />
      )
    )
  })

  it('aid-band-past', () => {
    expectFixture(
      'page-head',
      'aid-band-past',
      first(
        <AidPageBand
          icon={Landmark}
          title="Money"
          subtitle="Season 2026"
          asOf={{ kind: 'past', date: '2026-04-01', axis: 'campminder' }}
          asOfTitle="Money shows Apr 1, 2026."
        />
      )
    )
  })

  it('aid-band-closed-note', () => {
    expectFixture(
      'page-head',
      'aid-band-closed-note',
      first(
        <AidPageBand
          icon={Inbox}
          title="Requests"
          subtitle="Season 2025"
          closed
          note={<p>note</p>}
        />
      )
    )
  })

  it('aid-band-today', () => {
    expectFixture(
      'page-head',
      'aid-band-today',
      first(<AidPageBand icon={Inbox} title="Good morning" asOf={{ kind: 'live' }} />)
    )
  })

  it('intake-band-link-0', () => {
    intakeCount = 0
    expectFixture('page-head', 'intake-band-link-0', first(<IntakeBandLink />))
  })

  it('intake-band-link-5', () => {
    intakeCount = 5
    expectFixture('page-head', 'intake-band-link-5', first(<IntakeBandLink />))
  })

  it('aid-nav-links', () => {
    expectFixture(
      'nav',
      'aid-nav-links',
      first(
        <div>
          <AidNavLinks />
        </div>,
        '/aid/requests'
      )
    )
  })

  it('aid-freshness', () => {
    expectFixture('nav', 'aid-freshness', first(<AidFreshness />))
  })

  it('aid-bar-right', () => {
    expectFixture('nav', 'aid-bar-right', first(<AidSecondaryBarRight />))
  })
})
