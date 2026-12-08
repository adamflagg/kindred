/**
 * PERSON-RETIRE in the Analytics drill-down (owner ruling OD-08 = a, "the mix"; mock "A past-season drill-down
 * list", B). A past season's list is history, and its count has to match the bar: a camper or session CampMinder no
 * longer returns keeps its row, wears the kit's mark, and the CSV gains a "No longer in CampMinder since" column
 * (blank while live). Nothing is filtered and no count moves. Fictional names only (tests/CLAUDE.md).
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DrilldownAttendee, DrilldownFilter } from '../../types/metrics'
import { DrillDownModal } from './DrillDownModal'

let mockAttendees: DrilldownAttendee[] = []
vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: mockAttendees, isLoading: false, error: null }),
}))
const mockTriggerCsvDownload = vi.fn()
vi.mock('../../utils/csvExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/csvExport')>()),
  downloadCsv: (...args: unknown[]) => mockTriggerCsvDownload(...args) as unknown,
}))
vi.mock('react-router', () => ({
  Link: ({ children, to, ...props }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const ENROLLED: DrilldownFilter = { type: 'status', value: 'enrolled', label: 'Enrolled Campers' }
const STAMP = '2026-11-03 18:00:00.000Z'
const WORDS = 'No longer in CampMinder since Nov 3, 2026'

function camper(over: Partial<DrilldownAttendee>): DrilldownAttendee {
  return {
    person_id: 1000001,
    first_name: 'Emma',
    last_name: 'Johnson',
    grade: 6,
    gender: 'F',
    session_name: 'Session 2',
    session_cm_id: 1001,
    status: 'enrolled',
    is_returning: false,
    ...over,
  }
}

function renderModal(filter: DrilldownFilter = ENROLLED) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <DrillDownModal year={2026} filter={filter} onClose={vi.fn()} />
    </QueryClientProvider>
  )
}

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  mockAttendees = [
    camper({ person_id: 1000001 }),
    camper({ person_id: 1000005, first_name: 'Olivia', last_name: 'Chen', retired_at: STAMP }),
    camper({
      person_id: 1000002,
      first_name: 'Liam',
      last_name: 'Garcia',
      sessions: [{ session_name: 'Session 3', session_cm_id: 1002, retired_at: STAMP }],
      session_name: 'Session 3',
      session_cm_id: 1002,
    }),
  ]
})

describe('DrillDownModal: records CampMinder no longer returns (OD-08)', () => {
  it('keeps every row, so the list still adds up to its bar', () => {
    renderModal()
    expect(screen.getByText('Olivia Chen')).toBeInTheDocument()
    expect(screen.getByText('Liam Garcia')).toBeInTheDocument()
    expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
  })

  it('marks a retired camper under their name, and leaves a live camper unmarked', () => {
    renderModal()
    const olivia = rowOf('Olivia Chen')
    const mark = within(olivia).getByTestId('retired-mark')
    expect(mark).toHaveTextContent(WORDS)
    expect(mark.closest('td')).toHaveTextContent(/Olivia Chen/)
    expect(within(rowOf('Emma Johnson')).queryByTestId('retired-mark')).not.toBeInTheDocument()
  })

  it('marks a retired session in the Session cell', () => {
    renderModal()
    const mark = within(rowOf('Liam Garcia')).getByTestId('retired-mark')
    expect(mark).toHaveTextContent(WORDS)
    expect(mark.closest('td')).toHaveTextContent(/3/)
    expect(mark.closest('td')).not.toHaveTextContent(/Liam/)
  })

  it('marks a retired session in the Enrolled In cell, naming it among several', () => {
    mockAttendees = [
      camper({
        person_id: 1000003,
        first_name: 'Riley',
        last_name: 'Sam',
        status: 'waitlisted',
        enrolled_sessions: [
          { session_name: 'Session 2', session_cm_id: 1001, retired_at: '' },
          { session_name: 'Session 4', session_cm_id: 1004, retired_at: STAMP },
        ],
      }),
    ]
    renderModal({ type: 'waitlist_has_enrollment', value: '1001', label: 'Waitlisted' })
    const marks = within(rowOf('Riley Sam')).getAllByTestId('retired-mark')
    expect(marks).toHaveLength(1)
    const line = marks[0]!.parentElement as HTMLElement
    expect(line).toHaveTextContent(/4/)
    expect(line).toHaveTextContent(WORDS)
  })

  it('adds a "No longer in CampMinder since" column to the CSV, blank for a live camper', () => {
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: /download csv/i }))
    const [csv] = mockTriggerCsvDownload.mock.calls.at(-1) as [string, string]
    const lines = csv.trim().split(/\r?\n/)
    const headers = lines[0]!.split(',')
    const col = headers.indexOf('No longer in CampMinder since')
    expect(col).toBeGreaterThan(-1)
    // Household ID before Caregivers, and Caregivers last, stay as ruled (#42).
    expect(headers.slice(-2)).toEqual(['Household ID', 'Caregivers'])
    const olivia = lines.find((l) => l.includes('Olivia Chen'))!
    const emma = lines.find((l) => l.includes('Emma Johnson'))!
    expect(olivia).toContain('"Nov 3, 2026"')
    expect(emma).not.toContain('Nov 3, 2026')
    expect(lines).toHaveLength(4)
  })
})
