/**
 * Retention's line breakdowns (Grade, Summers at Camp, First Summer Year). PM-9 = A (owner, 2026-12-08):
 * numbers only, no second mark, so last year is no longer drawn as a dashed line; each point keeps its
 * change figure. PM-10 = B: a dash means "not this season's final number", so the 50% line is solid,
 * faint and labelled.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { RetentionRateLineChart } from './RetentionRateLineChart'
import type { RetentionRateBarItem } from '../../types/metrics'
import type { RetentionCompareView } from '../../utils/retentionCompare'

vi.mock('recharts', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return {
    LineChart: Pass,
    ResponsiveContainer: Pass,
    Line: ({ dataKey, strokeDasharray }: { dataKey: string; strokeDasharray?: string }) => (
      <div data-line={dataKey} data-dash={strokeDasharray ?? ''} />
    ),
    ReferenceLine: ({
      y,
      strokeDasharray,
      label,
    }: {
      y?: number
      strokeDasharray?: string
      label?: { value?: string }
    }) => <div data-ref={y} data-dash={strokeDasharray ?? ''} data-label={label?.value ?? ''} />,
    LabelList: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
  }
})

const compare: RetentionCompareView = {
  live: false,
  noteN: 1,
  label: "vs last year's final",
  pending: false,
  priorLegend: '2025 final',
  priorYear: 2025,
}

const rows: RetentionRateBarItem[] = [
  { name: '1', retentionRate: 0.61, baseCount: 200, returnedCount: 122, priorRate: 0.597 },
  { name: '2', retentionRate: 0.658, baseCount: 180, returnedCount: 118, priorRate: 0.712 },
]

const lines = (c: HTMLElement) =>
  [...c.querySelectorAll('[data-line]')].map((el) => el.getAttribute('data-line'))

describe('RetentionRateLineChart (PM-9 A, PM-10 B)', () => {
  it('draws this year only when compared, and still heads the change', () => {
    const { container } = render(
      <RetentionRateLineChart data={rows} title="Retention by Summers at Camp" compare={compare} />
    )
    expect(lines(container)).toEqual(['rate'])
    expect(container).toHaveTextContent("Change vs last year's final1")
    expect(screen.queryByText('2025 final')).not.toBeInTheDocument()
    expect(screen.queryByText('2026 final')).not.toBeInTheDocument()
  })

  it('draws the 50% line solid and labels it in the axis gutter, clear of the data', () => {
    const { container } = render(<RetentionRateLineChart data={rows} title="Retention by Grade" />)
    const fifty = container.querySelector('[data-ref="50"]')!
    expect(fifty.getAttribute('data-dash')).toBe('')
    // a label inside the plot sat on a point or the curve near 50%; the gutter never holds data
    expect(fifty.getAttribute('data-label')).toBe('')
    expect(screen.getByText('50%')).toBeInTheDocument()
  })
})
