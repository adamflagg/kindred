import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

import {
  CamperPill,
  getExportButtonLabel,
  getExportButtonTitle,
  excludeStaffAssignments,
  DEFAULT_VIEW_MODE,
  VIEW_MODE_TABS,
  ENROLLED_ATTENDEES_FILTER,
  type CamperAssignment,
} from './ScenarioComparisonPage'
import type { LockGroupSummary } from '../utils/scenarioComparisonUtils'

afterEach(cleanup)

const liam = {
  personId: 'p1',
  personCmId: 1001,
  name: 'Liam Garcia',
  firstName: 'Liam',
  lastName: 'Garcia',
  age: 11,
  grade: 5,
  gender: 'male',
  bunkId: 'b1',
  bunkName: 'Bunk A',
  bunkPlanId: 'plan1',
}

const olivia = {
  ...liam,
  personId: 'p2',
  personCmId: 1002,
  name: 'Olivia Chen',
  firstName: 'Olivia',
  lastName: 'Chen',
}

const emma = {
  ...liam,
  personId: 'p3',
  personCmId: 1003,
  name: 'Emma Johnson',
  firstName: 'Emma',
  lastName: 'Johnson',
}

const camperById = new Map([
  [1001, liam],
  [1002, olivia],
  [1003, emma],
])

const palsGroup: LockGroupSummary = {
  id: 'g1',
  name: 'Pals',
  color: '#ff0000',
  memberCmIds: [1001, 1002, 1003],
}

function getPillRoot(): HTMLElement {
  return screen.getByTestId('camper-pill')
}

describe('FriendGroupPopover (CamperPill hover)', () => {
  it('does not render a popover when the hovered camper is not in any friend group', () => {
    render(
      <CamperPill camper={liam} status="unchanged" group={undefined} camperById={camperById} />
    )
    fireEvent.mouseEnter(getPillRoot())
    expect(screen.queryByTestId('friend-group-popover')).toBeNull()
  })

  it('opens a popover with header + member rows on mouseenter of a grouped pill', () => {
    render(
      <CamperPill camper={liam} status="unchanged" group={palsGroup} camperById={camperById} />
    )
    fireEvent.mouseEnter(getPillRoot())

    const popover = screen.getByTestId('friend-group-popover')
    expect(popover).toHaveTextContent('Pals')
    const memberRows = popover.querySelectorAll('[data-testid="friend-group-member"]')
    expect(memberRows.length).toBe(3)
    const memberTexts = Array.from(memberRows).map((el) => el.textContent)
    expect(memberTexts).toEqual(['Emma Johnson', 'Liam Garcia', 'Olivia Chen'])
  })

  it('closes the popover on mouseleave', () => {
    render(
      <CamperPill camper={liam} status="unchanged" group={palsGroup} camperById={camperById} />
    )
    const root = getPillRoot()
    fireEvent.mouseEnter(root)
    expect(screen.getByTestId('friend-group-popover')).toBeInTheDocument()
    fireEvent.mouseLeave(root)

    expect(screen.queryByTestId('friend-group-popover')).toBeNull()
  })

  it('renders members with no matching CamperAssignment as <unknown camper>', () => {
    const groupWithGhost: LockGroupSummary = {
      ...palsGroup,
      memberCmIds: [1001, 9999],
    }
    render(
      <CamperPill camper={liam} status="unchanged" group={groupWithGhost} camperById={camperById} />
    )
    fireEvent.mouseEnter(getPillRoot())
    const popover = screen.getByTestId('friend-group-popover')
    expect(popover).toHaveTextContent('<unknown camper>')
    expect(popover).toHaveTextContent('Liam Garcia')
  })

  it('renders header + 1 row when group has a single member', () => {
    const singleGroup: LockGroupSummary = { ...palsGroup, memberCmIds: [1001] }
    render(
      <CamperPill camper={liam} status="unchanged" group={singleGroup} camperById={camperById} />
    )
    fireEvent.mouseEnter(getPillRoot())
    const popover = screen.getByTestId('friend-group-popover')
    expect(popover).toHaveTextContent('Pals')
    const memberRows = popover.querySelectorAll('[data-testid="friend-group-member"]')
    expect(memberRows.length).toBe(1)
    expect(memberRows[0]?.textContent).toBe('Liam Garcia')
  })

  it('renders the popover via a portal (attached to document.body) so it escapes overflow-hidden bunk cards', () => {
    render(
      <CamperPill camper={liam} status="unchanged" group={palsGroup} camperById={camperById} />
    )
    fireEvent.mouseEnter(getPillRoot())
    const popover = screen.getByTestId('friend-group-popover')
    expect(popover.parentElement).toBe(document.body)
    expect(popover.closest('[data-testid="camper-pill"]')).toBeNull()
  })
})

// Legacy explicit_csv_* aggregate fields were removed from
// ValidationStatistics. Guard against accidental re-introduction.

// ─── CamperPill friend-group dot (Issue #1060 contract) ──────────────────────
//
// Locked groups are scenario-specific — production side has no locked groups
// by design. These tests pin the exact rendering contract so the "no dot on
// production" behaviour is never mistaken for a bug.
describe('CamperPill friend-group dot rendering (Issue #1060)', () => {
  it('renders no dot when group prop is undefined (production side)', () => {
    render(
      <CamperPill camper={liam} status="unchanged" group={undefined} camperById={camperById} />
    )
    expect(screen.queryByRole('img', { hidden: true })).toBeNull()
    // Mirror the presence assertion's role+name+hidden pattern (line 318) so
    // both ends of the contract use the same accessibility tree query.
    // `queryByRole('generic')` filters non-interactive generics by default;
    // the dot is a bare <span aria-label="..."> with role="generic", so the
    // hidden:true escape is required to match the presence query strategy
    // (scan-it Finding #5).
    expect(screen.queryByRole('generic', { hidden: true, name: /friend group/i })).toBeNull()
  })

  it('renders a coloured dot when group has a color (saved-scenario side)', () => {
    render(
      <CamperPill camper={liam} status="unchanged" group={palsGroup} camperById={camperById} />
    )
    const dot = screen.getByRole('generic', { hidden: true, name: /friend group: pals/i })
    expect(dot).toBeInTheDocument()
    expect(dot).toHaveStyle({ backgroundColor: '#ff0000' })
  })

  it('renders no dot when group.color is empty string', () => {
    const groupNoColor: LockGroupSummary = { ...palsGroup, color: '' }
    render(
      <CamperPill camper={liam} status="unchanged" group={groupNoColor} camperById={camperById} />
    )
    // Mirror the presence assertion's role+name+hidden pattern (line 318).
    // See note on the previous absence assertion (Finding #5).
    expect(screen.queryByRole('generic', { hidden: true, name: /friend group/i })).toBeNull()
  })
})

// ─── #1003: Export button label/title should reflect the active changeFilter ──

describe('getExportButtonLabel', () => {
  it('returns "Export Moved" when changeFilter is "moved"', () => {
    expect(getExportButtonLabel('moved')).toBe('Export Moved')
  })

  it('returns "Export All" when changeFilter is "all"', () => {
    expect(getExportButtonLabel('all')).toBe('Export All')
  })
})

describe('getExportButtonTitle', () => {
  it('returns moved tooltip when changeFilter is "moved"', () => {
    expect(getExportButtonTitle('moved')).toBe('Export moved campers to CSV')
  })

  it('returns all tooltip when changeFilter is "all"', () => {
    expect(getExportButtonTitle('all')).toBe('Export all campers to CSV')
  })
})

// ─── #1703: compare defaults to the Changes Table view, tabs swapped ─────────
// Staff land on the differences-only view first (the all-bunks Split View is a
// toggle). Both views are empty until a comparison scenario is chosen, so no
// special empty-state handling is needed.
describe('#1703 compare default view + tab order', () => {
  it('defaults to the "changes" (Changes Table) view, not "split"', () => {
    expect(DEFAULT_VIEW_MODE).toBe('changes')
  })

  it('orders the view-mode tabs with Changes Table first, Split View second', () => {
    expect(VIEW_MODE_TABS.map((t) => t.mode)).toEqual(['changes', 'split'])
    expect(VIEW_MODE_TABS.map((t) => t.label)).toEqual(['Changes Table', 'Split View'])
  })
})

// ─── #1791 F3: staff exclusion applies to BOTH production and draft ───────────
// "Copy from production" (scenarios.py copies raw bunk_assignments, staff
// included) and manual draft edits can seed staff into draft rows, so the draft
// side needs the same enrolled-set intersection production gets — not the
// solver-only "drafts are already clean" assumption.
describe('excludeStaffAssignments (#1791 staff exclusion, prod + draft)', () => {
  const enrolled = new Set<number>([1001, 1002, 1003])
  const staff: CamperAssignment = {
    ...liam,
    personId: 's1',
    personCmId: 9001,
    name: 'Staff Person',
  }

  it('drops campers whose personCmId is not in the enrolled set when ready', () => {
    const result = excludeStaffAssignments([liam, staff, olivia], enrolled, true)
    expect(result.map((c) => c.personCmId)).toEqual([1001, 1002])
  })

  it('returns campers unchanged when NOT ready, even with a populated enrolled set (fail-open on loading/error)', () => {
    const result = excludeStaffAssignments([liam, staff], enrolled, false)
    expect(result.map((c) => c.personCmId)).toEqual([1001, 9001])
  })

  it('is a no-op for an already staff-free list (e.g. a solver draft)', () => {
    expect(excludeStaffAssignments([liam, olivia, emma], enrolled, true)).toHaveLength(3)
  })
})

describe('ENROLLED_ATTENDEES_FILTER (NG-02)', () => {
  it('skips attendee rows the sync retired: a retired row reads as deleted', () => {
    expect(ENROLLED_ATTENDEES_FILTER).toContain('&& retired_at = ""')
    expect(ENROLLED_ATTENDEES_FILTER).toContain('status = "enrolled"')
  })
})
