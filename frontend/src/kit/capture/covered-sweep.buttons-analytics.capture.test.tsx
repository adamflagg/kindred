// Kit capture 12d1, commit A (analytics): the button faces Analytics draws with raw classes today, pinned on the
// UNMIGRATED code. Data follows the components' own tests; fictional throughout.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { DrillDownModal } from '../../components/metrics/DrillDownModal'
import { GeoDetailList } from '../../components/metrics/geo/GeoDetailList'
import { RecentSignupsCard } from '../../pages/metrics/today/RecentSignupsCard'
import type { ApiRecentSignups } from '../../types/api-types'
import type { DrilldownAttendee } from '../../types/metrics'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const mockAttendees: DrilldownAttendee[] = [
  {
    person_id: 1000011,
    first_name: 'Ava',
    last_name: 'Baker',
    grade: 5,
    gender: 'F',
    session_name: 'Session 2',
    session_type: 'main',
    session_cm_id: 1001,
    status: 'enrolled',
    is_returning: false,
    city: 'Riverside',
    household_cm_id: 5001,
    effective_date: '2025-12-01 00:00:00.000Z',
  },
  {
    person_id: 1000003,
    first_name: 'Olivia',
    last_name: 'Chen',
    grade: 6,
    gender: 'F',
    session_name: 'Session 4',
    session_type: 'main',
    session_cm_id: 1003,
    status: 'enrolled',
    is_returning: false,
    city: 'Hillcrest',
    household_cm_id: 5002,
    effective_date: '2025-11-01 00:00:00.000Z',
  },
]

vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: mockAttendees, isLoading: false, error: null }),
}))

describe('button faces, analytics (12d1, unmigrated)', () => {
  it('drill-down-modal:934 renders as captured', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DrillDownModal
            year={2026}
            filter={{ type: 'status', value: 'enrolled', label: 'Enrolled Campers' }}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Household' }))
    const fold = document.querySelector('[data-group-heading] button') as HTMLElement
    expectFixture('button', 'drill-down-modal-934', normalisedOuterHtml(fold))
  })

  it('geo-detail-list:168 renders as captured', () => {
    render(
      <GeoDetailList
        data={[
          { name: 'Riverside, CA', count: 25, percentage: 30 },
          { name: 'Hillcrest, OR', count: 10, percentage: 12 },
        ]}
        category="city"
      />
    )
    fireEvent.click(screen.getByText('Cities'))
    expectFixture(
      'button',
      'geo-detail-list-168',
      normalisedOuterHtml(screen.getByText('Riverside, CA').closest('button') as HTMLElement)
    )
  })

  describe('recent-signups-card', () => {
    const data: ApiRecentSignups = {
      year: 2026,
      since: '2026-06-09',
      today: '2026-06-15',
      enrollments: 2,
      waitlist_joins: 0,
      lines: [
        {
          person_id: 1000001,
          first_name: 'Emma',
          last_name: 'Johnson',
          day: '2026-06-15',
          sessions: ['Session 1', 'Session 2'],
          is_new: true,
          is_second: false,
        },
      ],
    }

    it(':100 and :136 render as captured', () => {
      render(
        <MemoryRouter>
          <RecentSignupsCard data={data} note={1} onViewAll={() => {}} />
        </MemoryRouter>
      )
      expectFixture(
        'button',
        'recent-signups-card-100',
        normalisedOuterHtml(screen.getByRole('button', { name: '+1 more' }))
      )
      expectFixture(
        'button',
        'recent-signups-card-136',
        normalisedOuterHtml(screen.getByRole('button', { name: /View all/ }))
      )
    })
  })
})
