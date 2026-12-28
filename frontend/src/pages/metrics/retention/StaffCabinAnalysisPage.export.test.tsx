/** Staff Analysis's download: the Status column is there only for who gets the status (admins, ruling 262). */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import type { StaffRetentionRow } from '../../../hooks/useStaffRetentionData'

const rows: StaffRetentionRow[] = []
vi.mock('../../../hooks/useStaffRetentionData', () => ({
  useStaffRetentionData: () => ({
    staffRows: rows,
    sessions: ['Session 2'],
    bunkStaff: new Map(),
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../../components/metrics/TableExportButtons', () => ({
  TableExportButtons: ({ headers, rows: out }: { headers: string[]; rows: unknown[][] }) => (
    <output>{JSON.stringify([headers, ...out])}</output>
  ),
}))

import StaffCabinAnalysisPage from './StaffCabinAnalysisPage'

const row = (name: string, status?: string): StaffRetentionRow => ({
  personId: name,
  name,
  ...(status ? { status } : {}),
  sessionData: new Map([
    ['Session 2', [{ bunkName: 'B-3', baseCount: 10, returnedCount: 6, retentionRate: 0.6 }]],
  ]),
  overallRetention: 0.6,
  totalBaseCount: 10,
  totalReturnedCount: 6,
})

function exported(...some: StaffRetentionRow[]): unknown {
  rows.splice(0, rows.length, ...some)
  render(
    <MemoryRouter>
      <StaffCabinAnalysisPage />
    </MemoryRouter>
  )
  return JSON.parse(screen.getByRole('status').textContent)
}

describe('the download', () => {
  it('has no Status column when no status came', () => {
    expect(exported(row('Pilar Birdsong'))).toEqual([
      ['Staff', 'Session 2 bunk', 'Session 2 retention %', 'Overall retention %'],
      ['Pilar Birdsong', 'B-3', 60, 60],
    ])
  })

  it('has it for an admin, blank where one is missing', () => {
    expect(exported(row('Pilar Birdsong', 'resigned'), row('Tariq Castellanos'))).toEqual([
      ['Staff', 'Status', 'Session 2 bunk', 'Session 2 retention %', 'Overall retention %'],
      ['Pilar Birdsong', 'resigned', 'B-3', 60, 60],
      ['Tariq Castellanos', '', 'B-3', 60, 60],
    ])
  })
})
