/** Staff Analysis for a counselor who had two cabins in one session: both show, in the table and in the download. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { BunkStaffInfo } from '../../../hooks/useBunkStaff'

const PILAR = { personId: '2000001', name: 'Pilar Birdsong' }
const TARIQ = { personId: '2000002', name: 'Tariq Castellanos' }
const bunkStaff = new Map<string, BunkStaffInfo[]>()

vi.mock('../../../hooks/useBunkStaff', () => ({
  useBunkStaff: () => ({ data: bunkStaff, isLoading: false, error: null }),
}))
vi.mock('../../../hooks/useMetrics', () => ({
  useRetentionMetrics: () => ({
    isLoading: false,
    error: null,
    data: {
      by_session_bunk: [
        ['Session 2', 'B-10', 10, 2, 0.2],
        ['Session 2', 'B-3', 8, 6, 0.75],
        ['Session 3', 'B-4', 12, 6, 0.5],
      ].map(([session, bunk, base_count, returned_count, retention_rate]) => ({
        session,
        bunk,
        base_count,
        returned_count,
        retention_rate,
      })),
    },
  }),
}))
vi.mock('../../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../../components/metrics/TableExportButtons', () => ({
  TableExportButtons: ({ headers, rows }: { headers: string[]; rows: unknown[][] }) => (
    <output>{JSON.stringify([headers, ...rows])}</output>
  ),
}))

import StaffCabinAnalysisPage from './StaffCabinAnalysisPage'

function show(...cabins: Array<[string, BunkStaffInfo[]]>) {
  bunkStaff.clear()
  for (const [key, staff] of cabins) bunkStaff.set(key, staff)
  render(
    <MemoryRouter>
      <StaffCabinAnalysisPage />
    </MemoryRouter>
  )
}
const cellsOf = (name: string) =>
  within(screen.getByRole('row', { name: new RegExp(name) })).getAllByRole('cell')
const textOf = (name: string) => cellsOf(name).map((cell) => cell.textContent)
const exported = () => JSON.parse(screen.getByRole('status').textContent) as unknown[][]

describe('two cabins in one session', () => {
  beforeEach(() => {
    show(['Session 2|B-10', [PILAR]], ['Session 2|B-3', [PILAR, TARIQ]], ['Session 3|B-4', [TARIQ]])
  })

  it('shows both, each with its own number and colour, in cabin order; Overall counts both once', () => {
    expect(textOf('Pilar Birdsong')).toEqual(['B-375.0%', 'B-1020.0%', '---', '44.4%'])
    const [first, second] = cellsOf('Pilar Birdsong')
    expect(first?.className).not.toBe(second?.className)
  })

  it('keeps every column under its session', () => {
    expect(textOf('Tariq Castellanos')).toEqual(['B-375.0%', 'B-450.0%', '60.0%'])
    expect(screen.getByRole('columnheader', { name: 'Session 2' })).toHaveAttribute('colspan', '2')
    expect(cellsOf('Tariq Castellanos')[0]).toHaveAttribute('colspan', '2')
    expect(screen.getByRole('columnheader', { name: 'Session 3' })).not.toHaveAttribute('colspan')
  })

  it('says about each cabin what is true of that cabin', () => {
    const [first, second] = cellsOf('Pilar Birdsong')
    if (!first || !second) throw new Error('two cabins')
    fireEvent.mouseEnter(first)
    expect(screen.getByText('6 of 8 returned (75.0%)')).toBeInTheDocument()
    expect(screen.getByText('Co-Staff').parentElement).toHaveTextContent('Tariq Castellanos')
    fireEvent.mouseEnter(second)
    expect(screen.getByText('2 of 10 returned (20.0%)')).toBeInTheDocument()
    expect(screen.queryByText('Co-Staff')).not.toBeInTheDocument()
  })

  it('downloads both, in columns of their own', () => {
    expect(exported()).toEqual([
      [
        'Staff',
        'Session 2 bunk',
        'Session 2 retention %',
        'Session 2 bunk 2',
        'Session 2 bunk 2 retention %',
        'Session 3 bunk',
        'Session 3 retention %',
        'Overall retention %',
      ],
      ['Pilar Birdsong', 'B-3', 75, 'B-10', 20, null, null, 44.4],
      ['Tariq Castellanos', 'B-3', 75, null, null, 'B-4', 50, 60],
    ])
  })
})

it('adds no column when nobody had two', () => {
  show(['Session 2|B-3', [PILAR]])
  expect(exported()[0]).toEqual([
    'Staff',
    'Session 2 bunk',
    'Session 2 retention %',
    'Overall retention %',
  ])
  expect(screen.getByRole('columnheader', { name: 'Session 2' })).not.toHaveAttribute('colspan')
})
