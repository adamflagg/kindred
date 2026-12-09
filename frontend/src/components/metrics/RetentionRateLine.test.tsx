/**
 * Trends' retention line (#3207 PR 11): labelled by the year campers returned into. While registration
 * is live the live year is not drawn on the solid finals line; PM-9 = A replaced ruling #89's dashed
 * same-day line with one live point and its change figure.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { RetentionRateLine } from './RetentionRateLine'
import { retentionLineData } from './retentionLineData'
import type { RetentionTrendYear } from '../../types/metrics'

const t = (from: number, rate: number, samePoint: number | null = null): RetentionTrendYear => ({
  from_year: from,
  to_year: from + 1,
  retention_rate: rate,
  base_count: 1000,
  returned_count: Math.round(rate * 1000),
  by_gender: [],
  by_grade: [],
  same_point_rate: samePoint,
})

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

const lines = (c: HTMLElement) =>
  [...c.querySelectorAll('[data-line]')].map((el) => el.getAttribute('data-line'))

const LIVE = [t(2023, 0.697, 0.619), t(2024, 0.706, 0.627), t(2025, 0.655, 0.655)]

describe('retentionLineData', () => {
  it('labels each point by the year campers returned into', () => {
    const rows = retentionLineData([t(2024, 0.706), t(2025, 0.712)], false)
    expect(rows.map((r) => r.name)).toEqual(['2025', '2026'])
    expect(rows.map((r) => r.samePoint)).toEqual([null, null])
  })

  it('while live, keeps the live year off the finals line and keeps each same-day rate for the tooltip', () => {
    const rows = retentionLineData(LIVE, true)
    expect(rows.map((r) => r.name)).toEqual(['2024', '2025', '2026 so far'])
    expect(rows.at(-1)!.retentionRate).toBeNull()
    // the live year alone is drawn, as its own point (PM-9 A)
    expect(rows.map((r) => r.live)).toEqual([null, null, expect.closeTo(65.5, 5)])
    expect(rows.map((r) => r.samePoint)).toEqual(
      [61.9, 62.7, 65.5].map((v) => expect.closeTo(v, 5))
    )
  })
})

// PM-9 = A (owner, 2026-12-08): numbers only, no second mark. While live, the dashed same-day line goes; the
// live year is one hollow point with its rate and its change against last year at the same registration day.
// PM-10 = B: the 50% line is solid, faint and labelled.
describe('RetentionRateLine legend and note', () => {
  it('while live, draws the finals and the live point only, with its change named in the legend', () => {
    const { container } = render(
      <RetentionRateLine
        data={LIVE}
        samePoint={{ asOf: '2025-10-16', noteN: 6, throughNextDay: false }}
      />
    )
    expect(lines(container)).toEqual(['retentionRate', 'live'])
    expect(screen.getByText('Final, end of each season')).toBeInTheDocument()
    expect(container).not.toHaveTextContent(/dashed/)
    // 2026 so far 65.5% against 2025 at Oct 16 62.7%
    expect(container).toHaveTextContent(
      '2026 so far: ▲ +2.8 vs 2025 at Oct 16 of its registration6'
    )
    expect(screen.getByText(/2026 so far is today's count/)).toBeInTheDocument()
  })

  it('has no live point once registration is over', () => {
    const { container } = render(<RetentionRateLine data={[t(2024, 0.706), t(2025, 0.712)]} />)
    expect(lines(container)).toEqual(['retentionRate'])
    expect(screen.queryByText(/so far/)).not.toBeInTheDocument()
  })

  it('draws the 50% line solid and labels it in the axis gutter, clear of the data', () => {
    const { container } = render(<RetentionRateLine data={[t(2024, 0.706), t(2025, 0.712)]} />)
    const fifty = container.querySelector('[data-ref="50"]')!
    expect(fifty.getAttribute('data-dash')).toBe('')
    // a label inside the plot sat on a point or the curve near 50%; the gutter never holds data
    expect(fifty.getAttribute('data-label')).toBe('')
    expect(screen.getByText('50%')).toBeInTheDocument()
  })
})

describe('retentionLineData — a year with no rate (PM-4 A)', () => {
  it('leaves it off the line: a gap, never a dip to 0', () => {
    const rows = retentionLineData(
      [
        t(2019, 0.65),
        { ...t(2020, 0), retention_rate: null },
        { ...t(2021, 0), retention_rate: null },
      ],
      false
    )
    expect(rows.map((r) => r.retentionRate)).toEqual([65, null, null])
  })
})
