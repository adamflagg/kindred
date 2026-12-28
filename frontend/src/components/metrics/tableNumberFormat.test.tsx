/**
 * Decision 43 (#3207): tables and tooltips write counts with separators, percentages to one
 * decimal and every negative with the true minus sign.
 */
import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import { ComparisonSummaryTable } from './ComparisonSummaryTable'
import { SessionDetailsTable } from './SessionDetailsTable'
import { lineageMap } from '../../test/lineageFixtures'
import { SessionBunkHeatmap } from './SessionBunkHeatmap'
import { BunkCellTooltip } from './BunkStaffTooltip'
import type { SessionBreakdown } from '../../types/metrics'

const rowCells = (name: string) =>
  within(screen.getByText(name).closest('tr') as HTMLElement)
    .getAllByRole('cell')
    .map((c) => c.textContent)

describe('ComparisonSummaryTable numbers', () => {
  it('separates both values and writes a rise with its percentage', () => {
    render(
      <ComparisonSummaryTable
        title="Gender"
        primaryYear={2026}
        compareYear={2025}
        primaryData={[{ name: 'Girls', value: 1350 }]}
        compareData={[{ name: 'Girls', value: 1200 }]}
      />
    )
    expect(rowCells('Girls')).toEqual(['Girls', '1,350', '1,200', '+150(+12.5%)'])
  })

  it('writes a fall with the true minus on the count and the percentage', () => {
    render(
      <ComparisonSummaryTable
        title="Gender"
        primaryYear={2026}
        compareYear={2025}
        primaryData={[{ name: 'Boys', value: 1000 }]}
        compareData={[{ name: 'Boys', value: 1250 }]}
      />
    )
    expect(rowCells('Boys')).toEqual(['Boys', '1,000', '1,250', '−250(−20.0%)'])
  })
})

// One kept id across both seasons: the lineage map pairs it.
const SB_ID = 9100001
const SB_LINEAGES = lineageMap([
  { year: 2025, cm_id: SB_ID },
  { year: 2026, cm_id: SB_ID },
])

function sb(name: string, count: number, capacity: number): SessionBreakdown {
  return {
    session_cm_id: SB_ID,
    session_name: name,
    count,
    capacity,
    utilization: (count / capacity) * 100,
  }
}

describe('SessionDetailsTable numbers', () => {
  it('separates counts and writes a negative delta with the true minus', () => {
    render(
      <SessionDetailsTable
        current={[sb('Session A', 1000, 1500)]}
        prior={[sb('Session A', 1250, 1500)]}
        isComparing
        currentYear={2026}
        compareYear={2025}
        lineages={SB_LINEAGES}
      />
    )
    expect(rowCells('Session A')).toEqual(['Session A', '1,000', '1,500', '66.7%', '1,250', '−250'])
  })
})

describe('SessionBunkHeatmap numbers', () => {
  it('writes each cell rate to one decimal', () => {
    render(
      <SessionBunkHeatmap
        data={[
          {
            session: 'Session 1',
            bunk: 'B-1',
            base_count: 1350,
            returned_count: 787,
            retention_rate: 0.583,
          },
        ]}
      />
    )
    expect(screen.getByText('58.3%')).toBeInTheDocument()
  })
})

describe('BunkCellTooltip numbers', () => {
  it('separates the counts and writes the rate to one decimal', () => {
    render(
      <BunkCellTooltip
        bunkName="B-1"
        retention={{ returnedCount: 787, baseCount: 1350, rate: 0.583 }}
        isVisible
        position={{ x: 10, y: 10 }}
      />
    )
    expect(screen.getByText('787 of 1,350 returned (58.3%)')).toBeInTheDocument()
  })
})
