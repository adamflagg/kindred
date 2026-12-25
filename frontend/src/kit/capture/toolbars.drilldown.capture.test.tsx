// Commit A for plan 06 (toolbars): the drill-down modal's search and group toolbar, grouped by household, pinned
// on the unmigrated code. Mocks follow tables.drilldown.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { DrillDownModal } from '../../components/metrics/DrillDownModal'
import type { DrilldownAttendee, DrilldownFilter } from '../../types/metrics'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

let mockAttendees: DrilldownAttendee[] = []
vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: mockAttendees, isLoading: false, error: null }),
}))

const ENROLLED: DrilldownFilter = { type: 'status', value: 'enrolled', label: 'Enrolled Campers' }

function camper(overrides: Partial<DrilldownAttendee>): DrilldownAttendee {
  return {
    person_id: 1000001,
    first_name: 'Emma',
    last_name: 'Johnson',
    grade: 6,
    gender: 'F',
    session_name: 'Session 2',
    session_type: 'main',
    session_cm_id: 1001,
    status: 'enrolled',
    is_returning: false,
    ...overrides,
  }
}

const session = (name: string, cmId: number, applied: string) => ({
  session_name: name,
  session_type: 'main',
  session_cm_id: cmId,
  effective_date: applied,
  enrollment_date: applied,
})

function family(): DrilldownAttendee[] {
  return [
    camper({
      person_id: 1000011,
      first_name: 'Ava',
      last_name: 'Baker',
      grade: 5,
      city: 'Riverside',
      household_cm_id: 5001,
      effective_date: '2025-12-01 00:00:00.000Z',
      sessions: [session('Session 2', 1001, '2025-12-01 00:00:00.000Z')],
    }),
    camper({
      person_id: 1000012,
      first_name: 'Leo',
      last_name: 'Rossi',
      grade: 7,
      city: 'Riverside',
      household_cm_id: 5001,
      effective_date: '2025-11-20 00:00:00.000Z',
      sessions: [
        session('Session 2', 1001, '2025-11-20 00:00:00.000Z'),
        session('Session 3', 1002, '2026-02-01 00:00:00.000Z'),
      ],
    }),
    camper({
      person_id: 1000003,
      first_name: 'Olivia',
      last_name: 'Chen',
      grade: 6,
      city: 'Hillcrest',
      household_cm_id: 5002,
      effective_date: '2025-11-01 00:00:00.000Z',
      sessions: [session('Session 4', 1003, '2025-11-01 00:00:00.000Z')],
    }),
    camper({
      person_id: 1000002,
      first_name: 'Liam',
      last_name: 'Garcia',
      grade: 4,
      city: 'Oak Valley',
      household_cm_id: 5003,
      effective_date: '2026-01-10 00:00:00.000Z',
      sessions: [session('Session 2', 1001, '2026-01-10 00:00:00.000Z')],
    }),
  ]
}

function renderModal() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DrillDownModal year={2026} filter={ENROLLED} onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  mockAttendees = family()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('plan 06 capture: drill-down toolbar', () => {
  it('drill-down-toolbar', () => {
    renderModal()
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Group' })).getByRole('button', {
        name: 'Household',
      })
    )
    const label = screen.getByText('Group')
    expectFixture(
      'toolbar',
      'drill-down-toolbar',
      outer(need(label.closest('[class~="px-6"][class~="border-b"]'), 'drill-down toolbar'))
    )
  })
})
