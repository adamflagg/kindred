/**
 * The lodging settings host: eight sections, driven by the route param.
 *
 * The docstring said "three" while the file rendered four — `season` shipped
 * without being covered here, and this test was the thing that should have
 * noticed. Every section now has a case, including `status` (kindred#2092).
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { MANAGE_TABS } from '../../../config/manageTabs'
import { Permission } from '../../../constants/permissions'
import { LodgingSettingsTab } from './LodgingSettingsTab'

vi.mock('./LodgingUnitsPanel', () => ({ LodgingUnitsPanel: () => <div>UNITS PANEL</div> }))
vi.mock('./LodgingAliasesPanel', () => ({ LodgingAliasesPanel: () => <div>ALIASES PANEL</div> }))
vi.mock('./UnresolvedAliasQueue', () => ({ UnresolvedAliasQueue: () => <div>QUEUE PANEL</div> }))
vi.mock('./CabinConflictQueue', () => ({
  CabinConflictQueue: () => <div>CABIN CONFLICTS PANEL</div>,
}))
vi.mock('./CabinWeekendsQueue', () => ({
  CabinWeekendsQueue: () => <div>CABIN WEEKENDS PANEL</div>,
}))
vi.mock('./SeasonRollForwardPanel', () => ({
  SeasonRollForwardPanel: () => <div>SEASON PANEL</div>,
}))
vi.mock('./WeekendStatusPanel', () => ({ WeekendStatusPanel: () => <div>STATUS PANEL</div> }))
vi.mock('./JotformPanel', () => ({ JotformPanel: () => <div>JOTFORM PANEL</div> }))

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/manage/lodging/:section" element={<LodgingSettingsTab />} />
        <Route path="/manage/lodging" element={<LodgingSettingsTab />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('lodging tab registration', () => {
  it('lives under Manage, gated on bunking.manage', () => {
    // Confirming cabins is bunking staff's job, not an administrator's. The
    // tab moved off /admin so the people who hold bunking.manage can reach it
    // without being granted admin — which would hand them sync and config too.
    const tab = MANAGE_TABS.find((t) => t.id === 'lodging')
    expect(tab).toBeDefined()
    expect(tab?.path).toBe('/manage/lodging')
    expect(tab?.access).toEqual({ kind: 'permission', codename: Permission.BUNKING_MANAGE })
  })

  it('no longer appears under Admin', () => {
    // #1893: lodging deliberately left /admin entirely, with no redirect —
    // it was never linked, so there were no bookmarks to preserve. Nav
    // consolidation folded /admin into /manage as a mixed-access tab set, so
    // this now checks the invariant across all six tabs, not just lodging's:
    // nothing in MANAGE_TABS should ever point back under /admin.
    expect(MANAGE_TABS.some((t) => t.path.startsWith('/admin'))).toBe(false)
  })
})

describe('LodgingSettingsTab', () => {
  it('defaults to the units section', () => {
    renderAt('/manage/lodging')
    expect(screen.getByText('UNITS PANEL')).toBeInTheDocument()
  })

  it('renders the aliases section', () => {
    renderAt('/manage/lodging/aliases')
    expect(screen.getByText('ALIASES PANEL')).toBeInTheDocument()
  })

  it('renders the unresolved work queue', () => {
    renderAt('/manage/lodging/unresolved')
    expect(screen.getByText('QUEUE PANEL')).toBeInTheDocument()
  })

  it('renders the cabin conflict list', () => {
    // OD-52: an Adult Reg adult on their family's card whose CampMinder
    // cabin is not the family's.
    renderAt('/manage/lodging/conflicts')
    expect(screen.getByText('CABIN CONFLICTS PANEL')).toBeInTheDocument()
  })

  it('renders the cabin-weekend attribution queue', () => {
    // kindred#2648 UI half — the always-accessible home for confirming which
    // weekend an ambiguous CampMinder cabin value belongs to.
    renderAt('/manage/lodging/attribution')
    expect(screen.getByText('CABIN WEEKENDS PANEL')).toBeInTheDocument()
  })

  it('renders the season roll-forward section', () => {
    renderAt('/manage/lodging/season')
    expect(screen.getByText('SEASON PANEL')).toBeInTheDocument()
  })

  it('renders the weekend status section', () => {
    // kindred#2092. The WRITE surface for the cancellation flag lives here,
    // beside the registry and the roll-forward and behind the same
    // bunking.manage gate — the weekend lander only badges it.
    renderAt('/manage/lodging/status')
    expect(screen.getByText('STATUS PANEL')).toBeInTheDocument()
  })

  it('falls back to units for an unknown section rather than rendering nothing', () => {
    renderAt('/manage/lodging/nonsense')
    expect(screen.getByText('UNITS PANEL')).toBeInTheDocument()
  })

  it('links to every section', () => {
    renderAt('/manage/lodging/units')
    const expected: Array<[string, string]> = [
      ['Units', '/manage/lodging/units'],
      ['Cabin name aliases', '/manage/lodging/aliases'],
      ['Unresolved names', '/manage/lodging/unresolved'],
      ['Cabin Weekends', '/manage/lodging/attribution'],
      ['Cabin conflicts', '/manage/lodging/conflicts'],
      ['Season', '/manage/lodging/season'],
      ['Weekend status', '/manage/lodging/status'],
      ['Jotform', '/manage/lodging/jotform'],
    ]
    for (const [name, href] of expected) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', href)
    }
    expect(screen.getAllByRole('link')).toHaveLength(expected.length)
  })
})

describe('Jotform section (kindred#2759)', () => {
  it('renders at /manage/lodging/jotform', () => {
    renderAt('/manage/lodging/jotform')
    expect(screen.getByText('JOTFORM PANEL')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Jotform' })).toHaveAttribute('aria-current', 'page')
  })
})
