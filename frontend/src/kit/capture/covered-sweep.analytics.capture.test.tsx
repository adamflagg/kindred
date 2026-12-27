// Capture proof for families `csv` and `note` (12a, commit A): Analytics footnote marks and the
// DrillDown CSV button, the chart title note, and the Camperships household download buttons.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { HouseholdTabs } from '../../components/camperships/household/HouseholdTabs'
import { HouseholdTotals } from '../../components/camperships/household/HouseholdTotals'
import { HISTORY_PAGE, PLAIN_PAGE } from '../../components/camperships/household/sectionsFixtures'
import { DrillDownModal } from '../../components/metrics/DrillDownModal'
import { GenderFallbackLine } from '../../components/metrics/genderIdentityNotes'
import type { DrilldownAttendee, DrilldownFilter } from '../../types/metrics'
import { VerticalStackedBarChart } from '../charts/VerticalStackedBarChart'
import { expectFixture } from './fixture'
import { snip } from './snip'

let mockAttendees: DrilldownAttendee[] = []
vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: mockAttendees, isLoading: false, error: null }),
}))
vi.mock('react-router', async (importActual) => ({
  ...(await importActual<typeof import('react-router')>()),
  useLocation: () => ({ search: '' }),
  Link: ({ children, to, ...props }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))

const camper = (over: Partial<DrilldownAttendee>): DrilldownAttendee => ({
  person_id: 1000001,
  first_name: 'Emma',
  last_name: 'Johnson',
  grade: 6,
  gender: 'Girl/woman',
  gender_field: 'F',
  gender_counted_by_field: false,
  session_name: 'Session 2',
  session_type: 'main',
  session_cm_id: 1001,
  status: 'enrolled',
  is_returning: false,
  ...over,
})

describe('csv/note capture 12a: Analytics and household', () => {
  it('metrics/DrillDownModal.tsx:596,:705,:712 gender note mark and the CSV button with its note', () => {
    mockAttendees = [
      camper({}),
      camper({
        person_id: 1000002,
        first_name: 'Olivia',
        last_name: 'Chen',
        gender_counted_by_field: true,
      }),
    ]
    const filter: DrilldownFilter = { type: 'gender', value: 'Girl/woman', label: 'Girl/woman' }
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <DrillDownModal year={2026} filter={filter} onClose={vi.fn()} />
      </QueryClientProvider>
    )
    expectFixture(
      'csv',
      'drill-down-modal-705',
      snip(q('button').filter((b) => b.textContent.includes('Download CSV')))
    )
    expectFixture('note', 'drill-down-modal-596', snip(q('td sup')))
  })

  it('metrics/genderIdentityNotes.tsx:24 the Sup mark on the fallback line', () => {
    const { container } = render(<GenderFallbackLine n={3} count={4} season="2026" />)
    expectFixture(
      'note',
      'gender-identity-notes-24',
      snip(Array.from(container.querySelectorAll('sup')))
    )
  })

  it('kit/charts/VerticalStackedBarChart.tsx:162 the title note', () => {
    render(
      <VerticalStackedBarChart
        data={[{ name: 'Grade 3', total: 20, male_count: 12, female_count: 8 }]}
        segments={[
          { key: 'female_count', label: 'Female', color: 'hsl(350, 70%, 50%)' },
          { key: 'male_count', label: 'Male', color: 'hsl(200, 70%, 50%)' },
        ]}
        title="Campers by grade"
        titleNote={2}
      />
    )
    expectFixture('note', 'vertical-stacked-bar-chart-162', snip(q('sup')))
  })

  it('camperships/household/HouseholdTotals.tsx:46 forest band note numbers', () => {
    render(
      <HouseholdTotals
        totals={{
          cost: 13520,
          decided: 3220,
          grants: 1000,
          family_share: 9300,
          posted: 1800,
          states: [],
        }}
        uncovered={0}
        numberOf={(key) => (key === 'cost' ? 1 : key === 'decided' ? 2 : null)}
      />
    )
    expectFixture('note', 'household-totals-46', snip(q('sup')))
  })

  it('camperships/household/HouseholdTabs.tsx:199,:211 download postings and history', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<HouseholdTabs page={PLAIN_PAGE} programNames={{}} hash="" />)
    await user.click(screen.getByRole('button', { name: /^Grants and postings/ }))
    const postings = snip(q('button').filter((b) => b.textContent.includes('Download Postings')))
    unmount()
    render(<HouseholdTabs page={HISTORY_PAGE} programNames={{}} hash="" />)
    await user.click(screen.getByRole('button', { name: /^History/ }))
    const history = snip(q('button').filter((b) => b.textContent.includes('Download History')))
    expectFixture('csv', 'household-tabs-199', `${postings}\n${history}`)
  })
})
