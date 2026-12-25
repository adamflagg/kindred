// Capture proof for family `chip` (03b, commit A): the R and DNR marks in the Analytics drill-down.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { DrillDownModal } from '../../components/metrics/DrillDownModal'
import type { DrilldownAttendee, DrilldownFilter } from '../../types/metrics'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

let mockAttendees: DrilldownAttendee[] = []

vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: mockAttendees, isLoading: false, error: null }),
}))

vi.mock('react-router', () => ({
  useLocation: () => ({ search: '' }),
  Link: ({
    children,
    to,
    ...props
  }: {
    children: React.ReactNode
    to: string
    [k: string]: unknown
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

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

function renderModal(filter: DrilldownFilter) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <DrillDownModal year={2026} filter={filter} onClose={vi.fn()} />
    </QueryClientProvider>
  )
}

describe('chip capture 03b: DrillDownModal', () => {
  it('components/metrics/DrillDownModal.tsx:587 returning R', () => {
    mockAttendees = [
      camper({ is_returning: true }),
      camper({ person_id: 1000002, first_name: 'Liam', last_name: 'Garcia', gender: 'M' }),
    ]
    renderModal({ type: 'grade', value: '6', label: 'Grade 6' })
    expectFixture('chip', 'drill-down-modal-returning-r', normalisedHtml(document.body))
  })

  it('components/metrics/DrillDownModal.tsx:641 not returning DNR', () => {
    mockAttendees = [
      camper({ is_returning: true }),
      camper({ person_id: 1000002, first_name: 'Liam', last_name: 'Garcia', gender: 'M' }),
    ]
    renderModal({
      type: 'retention_all',
      value: 'all',
      label: '2025 Total Campers',
      retentionContext: { baseYear: 2025, compareYear: 2026 },
    })
    expectFixture('chip', 'drill-down-modal-not-returning-dnr', normalisedHtml(document.body))
  })
})
