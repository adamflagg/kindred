// Commit A for plan 01, Manage group: the Manage tab well and the two lodging pill rows, pinned on the unmigrated
// code. Mocks follow ManageLayout.test.tsx, WeekendSetupPage.test.tsx and JotformPanel.test.tsx.
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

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
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn(), isYearReady: true }),
}))
vi.mock('../../hooks/useUnresolvedNames', () => ({ useUnresolvedNames: () => ({ data: [] }) }))
vi.mock('../../components/admin/lodging/LodgingUnitsPanel', () => ({
  LodgingUnitsPanel: () => <div>UNITS PANEL</div>,
}))
vi.mock('../../components/admin/lodging/LodgingAliasesPanel', () => ({
  LodgingAliasesPanel: () => <div>ALIASES PANEL</div>,
}))
vi.mock('../../components/admin/lodging/UnresolvedAliasQueue', () => ({
  UnresolvedAliasQueue: () => <div>QUEUE PANEL</div>,
}))
vi.mock('../../components/admin/lodging/CabinConflictQueue', () => ({
  CabinConflictQueue: () => <div>CABIN CONFLICTS PANEL</div>,
}))
vi.mock('../../components/admin/lodging/CabinWeekendsQueue', () => ({
  CabinWeekendsQueue: () => <div>CABIN WEEKENDS PANEL</div>,
}))
vi.mock('../../components/admin/lodging/SeasonRollForwardPanel', () => ({
  SeasonRollForwardPanel: () => <div>SEASON PANEL</div>,
}))
vi.mock('../../components/admin/lodging/WeekendStatusPanel', () => ({
  WeekendStatusPanel: () => <div>STATUS PANEL</div>,
}))
vi.mock('../../components/admin/lodging/JotformPanel', () => ({
  JotformPanel: () => <div>JOTFORM PANEL</div>,
}))

const { ManageLayout } = await import('../../components/ManageLayout')
const { WeekendSetupPage } = await import('../../components/admin/lodging/WeekendSetupPage')
const { JotformPanel } = await vi.importActual<
  typeof import('../../components/admin/lodging/JotformPanel')
>('../../components/admin/lodging/JotformPanel')

vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformForms: () => ({
    isLoading: false,
    error: null,
    data: {
      year: 2026,
      rows: [
        {
          session_cm_id: 1000002,
          session_name: "Women's Weekend",
          form_id: '',
          questions: [],
          enabled: false,
        },
        {
          session_cm_id: 1000003,
          session_name: "Men's Weekend",
          form_id: '',
          questions: [],
          enabled: false,
        },
      ],
    },
  }),
  useJotformQueue: () => ({
    isLoading: false,
    error: null,
    data: { year: 2026, unmatched: [], resolved: [], duplicates: [], guests: [] },
  }),
  useSaveJotformForm: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useJotformSubmissionAction: () => ({ mutate: vi.fn(), isPending: false }),
  useJotformPull: () => ({ pull: vi.fn(), isPulling: false }),
}))
vi.mock('../../components/admin/lodging/JotformQueue', () => ({
  JotformQueue: () => <div data-testid="jotform-inline-queue" />,
}))

describe('plan 01 capture: Manage and lodging tabs', () => {
  it('page-tabs: the Manage tab well', () => {
    const view = render(
      <MemoryRouter initialEntries={['/manage/sync']}>
        <Routes>
          <Route element={<ManageLayout />}>
            <Route path="/manage/sync" element={<div>Sync Content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
    const first = view.container.querySelector('a[href^="/manage/"]')
    expect(first).not.toBeNull()
    expectFixture('page-tabs', 'manage-layout', normalisedOuterHtml(first!.parentElement!))
  })

  it('page-tabs: the Weekend Setup sections', () => {
    const view = render(
      <MemoryRouter initialEntries={['/weekend/setup/aliases']}>
        <Routes>
          <Route path="/weekend/setup/:section" element={<WeekendSetupPage />} />
        </Routes>
      </MemoryRouter>
    )
    const nav = view.container.querySelector('nav[aria-label="Weekend setup sections"]')
    expect(nav).not.toBeNull()
    expectFixture('page-tabs', 'weekend-setup', normalisedOuterHtml(nav!))
  })

  it('page-tabs: the Jotform weekend tabs', () => {
    const view = render(
      <MemoryRouter initialEntries={['/weekend/setup/jotform']}>
        <JotformPanel />
      </MemoryRouter>
    )
    const nav = view.container.querySelector('nav[aria-label="Adult weekends"]')
    expect(nav).not.toBeNull()
    expectFixture('page-tabs', 'jotform-weekends', normalisedOuterHtml(nav!))
  })
})
