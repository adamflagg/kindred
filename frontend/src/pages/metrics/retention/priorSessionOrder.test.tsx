/** Bunk Analysis and Staff Analysis list last year's sessions, so they stand in last year's order (bug 157). */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { BunkStaffInfo } from '../../../hooks/useBunkStaff'

const PILAR = { personId: '2000001', name: 'Pilar Birdsong' }
const NAMES = ['Session 4', 'Starter Camp', 'Session 3', 'Session 2']
vi.mock('../../../hooks/useMetrics', () => ({
  useRetentionMetrics: () => ({
    isLoading: false,
    error: null,
    data: {
      by_session_bunk: NAMES.map((session) => ({
        session,
        bunk: 'B-3',
        base_count: 8,
        returned_count: 6,
        retention_rate: 0.75,
      })),
    },
  }),
}))
vi.mock('../../../hooks/useBunkStaff', () => ({
  useBunkStaff: () => ({
    data: new Map<string, BunkStaffInfo[]>(NAMES.map((name) => [`${name}|B-3`, [PILAR]])),
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))

// This season has no Starter Camp, and Session 3 comes before Session 2.
const thisSeason = [
  { name: 'Session 3', start_date: '2026-06-07' },
  { name: 'Session 2', start_date: '2026-06-28' },
  { name: 'Session 4', start_date: '2026-07-19' },
]
const lastSeason = [
  { name: 'Session 2', start_date: '2025-06-08' },
  { name: 'Session 3', start_date: '2025-06-22' },
  { name: 'Starter Camp', start_date: '2025-07-13' },
  { name: 'Session 4', start_date: '2025-07-20' },
]
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({ campSessions: thisSeason }),
}))
const refetch = vi.fn()
/** What the read of the session list says in place of its answer. */
let state: Record<string, unknown> = {}
vi.mock('../../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: (year: number) => ({
    data: year === 2025 ? lastSeason : thisSeason,
    isLoading: false,
    isPlaceholderData: false,
    isError: false,
    refetch,
    ...state,
  }),
}))

import BunkRetentionPage from './BunkRetentionPage'
import StaffCabinAnalysisPage from './StaffCabinAnalysisPage'

beforeEach(() => {
  state = {}
  refetch.mockClear()
})

describe.each([
  ['Bunk Analysis', BunkRetentionPage, 'rowheader'],
  ['Staff Analysis', StaffCabinAnalysisPage, 'columnheader'],
] as const)("the sessions' order on %s", (_name, Page, role) => {
  const open = () =>
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    )

  it("is last year's, a session this year does not run in its place", () => {
    open()
    const headers = screen.getAllByRole(role).map((header) => header.textContent)
    expect(headers.filter((text) => NAMES.includes(text))).toEqual([
      'Session 2',
      'Session 3',
      'Starter Camp',
      'Session 4',
    ])
  })

  it("waits for last year's dates, so nothing changes places on the page", () => {
    state = { data: undefined, isLoading: true }
    open()
    expect(screen.getByText(/^Loading/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it("after a switch of season, does not pass the other season's order off as its own", () => {
    state = { data: thisSeason, isPlaceholderData: true }
    open()
    expect(screen.getByText(/^Loading/)).toBeInTheDocument()
    const table = screen.queryByRole('table')
    if (table) expect(table.closest('[inert]')).not.toBeNull()
  })

  it('says so when the dates could not be loaded, with Try again, and keeps the rates', () => {
    state = { data: undefined, isError: true }
    open()
    expect(screen.getByRole('table')).toBeInTheDocument()
    const line = screen.getByText(/session dates could not be loaded/)
    fireEvent.click(within(line).getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the rates and the line, dimmed, while Try again asks for the dates', () => {
    state = { data: undefined, isLoading: true, isFetched: true }
    open()
    expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
    expect(screen.getByRole('table', { hidden: true }).closest('[inert]')).not.toBeNull()
    expect(screen.getByText(/session dates could not be loaded/)).toBeInTheDocument()
  })
})
