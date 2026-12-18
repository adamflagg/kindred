// Commit A for plan 01 (page tabs and switches): the prop-driven call sites, pinned on the unmigrated code.
// Heavy pages live in the tabs.<module>.capture.test.tsx satellites (their vi.mock sets conflict).
import { render, screen } from '@testing-library/react'
import { Building2, LayoutDashboard } from 'lucide-react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import AreaFilterBar from '../../components/session/AreaFilterBar'
import SessionTabs from '../../components/session/SessionTabs'
import { ChapterBar } from '../../components/camperships/season/rules/ChapterBar'
import { DebugTabs } from '../../components/debug/DebugTabs'
import GenderTabBar from '../../components/graph/GenderTabBar'
import MetricsSubNav from '../../components/metrics/MetricsSubNav'
import { IntentTabs } from '../../components/pipeline-debug/panels/IntentTabs'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../components/session/SessionLastUploadChip', () => ({
  default: () => <div data-testid="last-upload-chip" />,
}))
vi.mock('../../components/SessionStatsCompact', () => ({
  default: () => <div data-testid="session-stats" />,
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isAdmin: true }),
}))

describe('plan 01 capture: prop-driven tabs and switches', () => {
  it('page-tabs: SessionTabs for a manager and a viewer', () => {
    const manager = render(
      <MemoryRouter>
        <SessionTabs
          sessionId="s1"
          activeTab="campers"
          camperCount={12}
          requestCount={3}
          canManage
        />
      </MemoryRouter>
    )
    expectFixture(
      'page-tabs',
      'session-tabs-manager',
      normalisedOuterHtml(manager.container.querySelector('nav')!)
    )
    manager.unmount()
    const viewer = render(
      <MemoryRouter>
        <SessionTabs
          sessionId="s1"
          activeTab="bunks"
          camperCount={12}
          requestCount={3}
          canManage={false}
        />
      </MemoryRouter>
    )
    expectFixture(
      'page-tabs',
      'session-tabs-viewer',
      normalisedOuterHtml(viewer.container.querySelector('nav')!)
    )
  })

  it('page-tabs: MetricsSubNav at the second item with a query string', () => {
    const view = render(
      <MemoryRouter initialEntries={['/analytics/registration/geo?year=2027']}>
        <MetricsSubNav
          items={[
            {
              id: 'overview',
              label: 'Overview',
              icon: LayoutDashboard,
              path: '/analytics/registration/overview',
            },
            {
              id: 'geo',
              label: 'Details',
              icon: Building2,
              path: '/analytics/registration/geo',
              permission: 'analytics.view' as never,
            },
          ]}
        />
      </MemoryRouter>
    )
    expectFixture(
      'page-tabs',
      'metrics-sub-nav',
      normalisedOuterHtml(view.container.querySelector('nav')!)
    )
  })

  it('page-tabs: DebugTabs on the pipeline route', () => {
    const view = render(
      <MemoryRouter initialEntries={['/summer/debug/pipeline']}>
        <DebugTabs />
      </MemoryRouter>
    )
    expectFixture('page-tabs', 'debug-tabs', normalisedOuterHtml(view.container.firstElementChild!))
  })

  it('page-tabs: IntentTabs with two intents', () => {
    const view = render(
      <IntentTabs
        items={[{ target_name: 'Emma Johnson' }, { target_name: 'Liam Garcia' }]}
        activeTab={1}
        onTabChange={vi.fn()}
      />
    )
    expectFixture(
      'page-tabs',
      'intent-tabs',
      normalisedOuterHtml(view.container.firstElementChild!)
    )
  })

  it('page-tabs: ChapterBar with a badged chip and a child', () => {
    const draft = {
      sections: [{ section: 'income', status: { state: 'draft' }, errors: 0, warnings: 2 }],
    } as never
    render(
      <MemoryRouter>
        <ChapterBar draft={draft} inView={2} budgetHref="/aid/season/budget" onJump={vi.fn()}>
          <span>switch</span>
        </ChapterBar>
      </MemoryRouter>
    )
    expectFixture(
      'page-tabs',
      'chapter-bar',
      normalisedOuterHtml(screen.getByTestId('chapter-bar'))
    )
  })

  it('switch: AreaFilterBar with and without the all-gender area', () => {
    const props = {
      selectedArea: 'girls' as const,
      onAreaChange: vi.fn(),
      bunks: [],
      campers: [],
      defaultCapacity: 12,
      agSessionCmIds: [],
    }
    const withAg = render(<AreaFilterBar {...props} showAgArea />)
    expectFixture(
      'switch',
      'area-filter-ag',
      normalisedOuterHtml(screen.getByRole('button', { name: 'All' }).parentElement!)
    )
    withAg.unmount()
    render(<AreaFilterBar {...props} showAgArea={false} />)
    expectFixture(
      'switch',
      'area-filter-no-ag',
      normalisedOuterHtml(screen.getByRole('button', { name: 'All' }).parentElement!)
    )
  })

  it('switch: GenderTabBar with the girls scope and AG available', () => {
    const view = render(<GenderTabBar gender="girls" agAvailable onSelect={vi.fn()} />)
    expect(view.container.firstElementChild).not.toBeNull()
    expectFixture(
      'switch',
      'gender-tab-bar',
      normalisedOuterHtml(view.container.firstElementChild!)
    )
  })
})
