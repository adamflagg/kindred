// Commit A for plan 08 (overlays), metrics group: the drill-down overlay and the two cursor cards, pinned
// on the unmigrated code. Mocks follow components/metrics/DrillDownModal.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { BunkCellTooltip } from '../../components/metrics/BunkStaffTooltip'
import { DrillDownModal } from '../../components/metrics/DrillDownModal'
import { WaitlistTooltip } from '../../components/metrics/WaitlistTooltip'
import type { DrilldownAttendee } from '../../types/metrics'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { canonical } from './overlaysCanonical'

const ATTENDEES: DrilldownAttendee[] = [
  {
    person_id: 1000101,
    first_name: 'Emma',
    last_name: 'Johnson',
    grade: 5,
    gender: 'F',
    session_name: 'Session 1',
    session_cm_id: 1000001,
    status: 'enrolled',
    is_returning: true,
  },
  {
    person_id: 1000102,
    first_name: 'Liam',
    last_name: 'Garcia',
    grade: 6,
    gender: 'M',
    session_name: 'Session 1',
    session_cm_id: 1000001,
    status: 'enrolled',
    is_returning: false,
  },
]

vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: ATTENDEES, isLoading: false, error: null }),
}))

vi.mock('react-router', () => ({
  Link: ({
    children,
    to,
    ...props
  }: {
    children: React.ReactNode
    to: string
    [key: string]: unknown
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

describe('plan 08 capture: metrics overlays', () => {
  it('dialog/drilldown', () => {
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <DrillDownModal
          year={2025}
          filter={{ type: 'grade' as const, value: '6', label: 'Grade 6' }}
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    expectFixture(
      'dialog',
      'drilldown',
      normalisedHtml(canonical(container.querySelector('.fixed.inset-0')!))
    )
  })

  it('popover/waitlist-tooltip', () => {
    render(
      <WaitlistTooltip
        isVisible
        position={{ x: 300, y: 200 }}
        totalCount={3}
        genderLabel="girls"
        persons={[
          { person_id: 1, first_name: 'Emma', last_name: 'Johnson', position: 1, grade: 3 },
          { person_id: 2, first_name: 'Olivia', last_name: 'Chen', position: 2, grade: 4 },
          { person_id: 3, first_name: 'Riley', last_name: 'Sam', position: 3, grade: 6 },
        ]}
      />
    )
    expectFixture(
      'popover',
      'waitlist-tooltip',
      normalisedHtml(canonical(document.body.lastElementChild!))
    )
  })

  it('popover/bunk-cell-tooltip', () => {
    render(
      <BunkCellTooltip
        bunkName="B-1"
        retention={{ returnedCount: 8, baseCount: 10, rate: 0.8 }}
        staff={[
          { name: 'Emma Johnson', personId: '1000101' },
          { name: 'Liam Garcia', personId: '1000102' },
        ]}
        isVisible
        position={{ x: 300, y: 200 }}
      />
    )
    expectFixture(
      'popover',
      'bunk-cell-tooltip',
      normalisedHtml(canonical(document.body.lastElementChild!))
    )
  })
})
