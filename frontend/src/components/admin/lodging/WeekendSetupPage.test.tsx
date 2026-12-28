/**
 * Weekend › Setup: eight sections, driven by the route param.
 *
 * The docstring said "three" while the file rendered four — `season` shipped
 * without being covered here, and this test was the thing that should have
 * noticed. Every section now has a case, including `status` (kindred#2092).
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MANAGE_TABS } from '../../../config/manageTabs'
import { WEEKEND_SETUP_ACCESS, WEEKEND_SETUP_PATH } from '../../../config/weekendSetup'
import { Permission } from '../../../constants/permissions'
import { WeekendSetupPage } from './WeekendSetupPage'

vi.mock('./LodgingUnitsPanel', () => ({
  LodgingUnitsPanel: ({ cabinsToMeasure }: { cabinsToMeasure: string[] }) => (
    <div data-cabins={cabinsToMeasure.join()}>UNITS PANEL</div>
  ),
}))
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
const names = vi.hoisted(() => ({ data: undefined as unknown[] | undefined }))
vi.mock('../../../hooks/useUnresolvedNames', () => ({ useUnresolvedNames: () => names }))
vi.mock('./JotformPanel', () => ({ JotformPanel: () => <div>JOTFORM PANEL</div> }))

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/weekend/setup/:section" element={<WeekendSetupPage />} />
        <Route path="/weekend/setup" element={<WeekendSetupPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('who can open it, and where', () => {
  it('lives in Weekend, gated on bunking.manage, and not in Manage (#3511)', () => {
    // Confirming cabins is bunking staff's job, not an administrator's, so
    // moving it out of Manage changes the address and never the permission.
    expect(WEEKEND_SETUP_PATH).toBe('/weekend/setup')
    expect(WEEKEND_SETUP_ACCESS).toEqual({
      kind: 'permission',
      codename: Permission.BUNKING_MANAGE,
    })
    expect(MANAGE_TABS.map((t) => t.label)).not.toContain('Family Camp Lodging')
  })

  it('no longer appears under Admin', () => {
    // #1893: lodging left /admin entirely, with no redirect. Nothing in
    // MANAGE_TABS should ever point back under /admin either.
    expect(MANAGE_TABS.some((t) => t.path.startsWith('/admin'))).toBe(false)
  })
})

describe('coming from a board that is scrolled down (its tabs and notes stay in view)', () => {
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  beforeEach(() => scrollTo.mockClear())

  const go = async (name: string) => userEvent.click(screen.getByRole('link', { name }))
  const renderBoard = () =>
    render(
      <MemoryRouter initialEntries={['/weekend/1000001/housing']}>
        <Routes>
          <Route
            path="/weekend/1000001/housing"
            element={<Link to="/weekend/setup/unresolved">3 cabin names need mapping</Link>}
          />
          <Route path="/weekend/setup/:section" element={<WeekendSetupPage />} />
        </Routes>
      </MemoryRouter>
    )

  it('opens at the top, and its own tabs leave the page where it is', async () => {
    renderBoard()
    await go('3 cabin names need mapping')
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'instant' })
    await go('Units')
    expect(scrollTo).toHaveBeenCalledOnce()
  })

  it('leaves Back, Forward and a reload to the browser', async () => {
    renderAt('/weekend/setup/unresolved')
    await go('Units')
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe('WeekendSetupPage', () => {
  it('defaults to the units section', () => {
    renderAt('/weekend/setup')
    expect(screen.getByText('UNITS PANEL')).toBeInTheDocument()
  })

  it('hands Units the cabins its address names, and the tabs drop them', () => {
    renderAt('/weekend/setup/units?cabin=maple-front&cabin=maple-back&year=2027')
    expect(screen.getByText('UNITS PANEL')).toHaveAttribute('data-cabins', 'maple-front,maple-back')
    expect(screen.getByRole('link', { name: 'Unresolved names' })).toHaveAttribute(
      'href',
      '/weekend/setup/unresolved?year=2027'
    )
  })

  it('renders the aliases section', () => {
    renderAt('/weekend/setup/aliases')
    expect(screen.getByText('ALIASES PANEL')).toBeInTheDocument()
  })

  it('renders the unresolved work queue', () => {
    renderAt('/weekend/setup/unresolved')
    expect(screen.getByText('QUEUE PANEL')).toBeInTheDocument()
  })

  it('renders the cabin conflict list', () => {
    // OD-52: an Adult Reg adult on their family's card whose CampMinder
    // cabin is not the family's.
    renderAt('/weekend/setup/conflicts')
    expect(screen.getByText('CABIN CONFLICTS PANEL')).toBeInTheDocument()
  })

  it('renders the cabin-weekend attribution queue', () => {
    // kindred#2648 UI half — the always-accessible home for confirming which
    // weekend an ambiguous CampMinder cabin value belongs to.
    renderAt('/weekend/setup/attribution')
    expect(screen.getByText('CABIN WEEKENDS PANEL')).toBeInTheDocument()
  })

  it('renders the season roll-forward section', () => {
    renderAt('/weekend/setup/season')
    expect(screen.getByText('SEASON PANEL')).toBeInTheDocument()
  })

  it('renders the weekend status section', () => {
    // kindred#2092. The WRITE surface for the cancellation flag lives here,
    // beside the registry and the roll-forward and behind the same
    // bunking.manage gate — the weekend lander only badges it.
    renderAt('/weekend/setup/status')
    expect(screen.getByText('STATUS PANEL')).toBeInTheDocument()
  })

  it('falls back to units for an unknown section rather than rendering nothing', () => {
    renderAt('/weekend/setup/nonsense')
    expect(screen.getByText('UNITS PANEL')).toBeInTheDocument()
  })

  it('is headed Weekend Setup, with its sections as the page’s tabs', () => {
    renderAt('/weekend/setup/season')
    expect(screen.getByRole('heading', { level: 1, name: 'Weekend Setup' })).toBeInTheDocument()
    // The first row of tabs, so the standard green one, as Manage's tabs were.
    expect(screen.getByRole('link', { name: 'Season' })).toHaveClass('bg-primary', 'px-4')
    expect(screen.getByRole('link', { name: 'Units' })).not.toHaveClass('bg-primary')
  })

  it('keeps the season in the address from one section to the next, and not the weekend', () => {
    // `session` is Jotform's own; the season belongs to every section.
    renderAt('/weekend/setup/jotform?session=1000002&year=2025')
    expect(screen.getByRole('link', { name: 'Units' })).toHaveAttribute(
      'href',
      '/weekend/setup/units?year=2025'
    )
  })

  it('links to every section', () => {
    renderAt('/weekend/setup/units')
    const expected: Array<[string, string]> = [
      ['Units', '/weekend/setup/units'],
      ['Cabin name aliases', '/weekend/setup/aliases'],
      ['Unresolved names', '/weekend/setup/unresolved'],
      ['Cabin Weekends', '/weekend/setup/attribution'],
      ['Cabin conflicts', '/weekend/setup/conflicts'],
      ['Season', '/weekend/setup/season'],
      ['Weekend status', '/weekend/setup/status'],
      ['Jotform', '/weekend/setup/jotform'],
    ]
    for (const [name, href] of expected) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', href)
    }
    expect(screen.getAllByRole('link')).toHaveLength(expected.length)
  })
})

describe('Jotform section (kindred#2759)', () => {
  it('renders at /weekend/setup/jotform', () => {
    renderAt('/weekend/setup/jotform')
    expect(screen.getByText('JOTFORM PANEL')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Jotform' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('how many cabin names wait, on the tab (#2762)', () => {
  const tabAt = (data: unknown[] | undefined) => {
    names.data = data
    renderAt('/weekend/setup/units')
    return screen.getByRole('link', { name: /^Unresolved names/ })
  }
  afterEach(() => {
    names.data = undefined
  })

  it("shows the number, last season's names included, from any section", () => {
    expect(tabAt([{ year: 2027 }, { year: 2026 }])).toHaveTextContent(/^Unresolved names 2$/)
  })

  it('shows one that is open in last season', () => {
    expect(tabAt([{ year: 2026 }])).toHaveTextContent(/^Unresolved names 1$/)
  })

  it('shows no number when none waits, or while that is not known', () => {
    expect(tabAt([])).toHaveTextContent(/^Unresolved names$/)
    cleanup()
    expect(tabAt(undefined)).toHaveTextContent(/^Unresolved names$/)
  })
})
