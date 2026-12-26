/**
 * PERSON-RETIRE in the Analytics drill-down (owner ruling OD-08 = a, "the mix"). A past season's list is history, and
 * its count has to match the bar: a camper or session CampMinder no longer returns keeps its row, and the CSV has a
 * "No longer in CampMinder since" column (blank while live). The rows wear no chip: the owner ruled on the
 * before/after shots (2026-12-08) "i dont think we need the chip on the camper journey or the drilldown modal". The
 * CSV column is data, not a chip, and stays. Nothing is filtered and no count moves. Fictional names only
 * (tests/CLAUDE.md).
 */
import { fireEvent, render, screen } from '@testing-library/react'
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
  useLocation: () => ({ search: '' }),
  Link: ({ children, to, ...props }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const ENROLLED: DrilldownFilter = { type: 'status', value: 'enrolled', label: 'Enrolled Campers' }
const STAMP = '2026-11-03 18:00:00.000Z'
const WORDS = 'Not in CM since Nov 3, 2026'

function camper(over: Partial<DrilldownAttendee>): DrilldownAttendee {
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

beforeEach(() => {
  vi.clearAllMocks()
  mockAttendees = [
    camper({ person_id: 1000001 }),
    camper({ person_id: 1000005, first_name: 'Olivia', last_name: 'Chen', retired_at: STAMP }),
    camper({
      person_id: 1000002,
      first_name: 'Liam',
      last_name: 'Garcia',
      sessions: [{ session_name: 'Session 3', session_type: 'main', session_cm_id: 1002 }],
      session_name: 'Session 3',
      session_type: 'main',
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

  it("wears no chip on a retired camper's row", () => {
    renderModal()
    expect(screen.queryAllByTestId('retired-mark')).toHaveLength(0)
    expect(screen.queryByText(WORDS)).not.toBeInTheDocument()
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
