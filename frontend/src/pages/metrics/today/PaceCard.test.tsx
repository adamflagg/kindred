/**
 * PaceCard: Today's Pace chart (#3207 PR 8), Velocity's Enrolled line and its own season before (2026-12-22).
 */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PaceCard } from './PaceCard'
import type { VelocityResponse } from '../../../types/velocity'

function velocity(stored: number, priorFinal: number): VelocityResponse {
  return {
    year: 2027,
    season_start: '2026-11-11',
    combined: {
      year: 2027,
      weekly: [],
      daily: [
        { date: '2026-11-11', day_offset: 0, gross_enrolled: 200, enrolled: 200, cancelled: 0 },
        {
          date: '2027-02-09',
          day_offset: 90,
          gross_enrolled: stored + 60, // who applied: never drawn here
          enrolled: stored,
          cancelled: 0,
        },
      ],
    },
    by_session: [],
    prior_years: [
      {
        year: 2026,
        at_current_point: 100,
        daily: [
          { date: '2025-11-12', day_offset: 0, gross_enrolled: 100, enrolled: 100, cancelled: 0 },
          {
            date: '2026-08-01',
            day_offset: 262,
            gross_enrolled: priorFinal + 60,
            enrolled: priorFinal,
            cancelled: 0,
          },
        ],
        weekly: [],
      },
    ],
    phase_markers: [],
    current_day_offset: 90,
    today_day_offset: 90,
  } as unknown as VelocityResponse
}

/** The y-axis tick labels (right-aligned at the plot's left edge), as numbers. */
function axisTicks(container: HTMLElement): number[] {
  return [...container.querySelectorAll('svg text[text-anchor="end"]')]
    .filter((t) => /^[\d,]+$/.test(t.textContent))
    .map((t) => Number(t.textContent.replace(/,/g, '')))
}

describe('PaceCard with nothing to draw', () => {
  it('says so with no border of its own: the Pace card draws the box', () => {
    const data = velocity(951, 280)
    const none = { ...data, combined: { ...data.combined, daily: [] } }
    const { getByText } = render(<PaceCard data={none} year={2027} />)
    const panel = getByText('No sign-ups to draw yet.').closest('[data-kit-state="empty"]')
    expect(panel).not.toBeNull()
    expect(panel).not.toHaveClass('border')
  })
})

describe('PaceCard axis', () => {
  it('covers the count it draws, who is enrolled', () => {
    const { container, getByText } = render(<PaceCard data={velocity(951, 280)} year={2027} />)
    expect(getByText('951 today')).toBeInTheDocument()
    expect(Math.max(...axisTicks(container))).toBeGreaterThanOrEqual(951)
  })
})

describe('PaceCard with a length last year did not run', () => {
  it('has no line to end the axis on, and still shows today where it falls in a whole season', () => {
    const data = velocity(951, 280)
    data.prior_years = [{ year: 2026, daily: [], weekly: [], length_not_run: true }]
    const { container, getByText } = render(
      <PaceCard data={data} year={2027} noProgram="No 2.5-week program in 2026" />
    )
    expect(getByText('No 2.5-week program in 2026')).toBeInTheDocument()
    const todayAt = Number(container.querySelector('svg circle')?.getAttribute('cx'))
    const [, , width] = container
      .querySelector('svg')!
      .getAttribute('viewBox')!
      .split(' ')
      .map(Number)
    expect(todayAt).toBeLessThan(width! / 2) // day 90 of 286
  })
})

// PM-9 = A (owner, 2026-12-08): numbers only, no second mark, so last year's curve and its point at today go;
// last year stays as numbers ("2026: N" by today's count, "2026 final N" under the chart (its wording as before)). PM-10 = B: a dash
// means an earlier year, so nothing here is dashed.
describe('PaceCard draws this year only (PM-9 A, PM-10 B)', () => {
  it("draws no last-year curve or point, and says last year's numbers in words", () => {
    const { container, getByText, queryByText } = render(
      <PaceCard data={velocity(951, 2900)} year={2027} />
    )
    expect(container.querySelector('[data-line="prior"]')).toBeNull()
    expect(container.querySelectorAll('svg circle')).toHaveLength(1) // this year's point only
    expect(getByText('2026: 100')).toBeInTheDocument()
    expect(getByText('2026 final 2,900')).toBeInTheDocument()
    expect(queryByText(/same registration day/)).toBeNull()
    // owner, 2026-12-08 (#3455 call 6): the legend names what "2026: N" is
    expect(getByText('2026 same day: 100')).toBeInTheDocument()
  })

  it('sizes the axis to this year alone', () => {
    const { container } = render(<PaceCard data={velocity(951, 2900)} year={2027} />)
    expect(Math.max(...axisTicks(container))).toBeLessThan(2900)
  })

  it('dashes nothing', () => {
    const { container } = render(<PaceCard data={velocity(951, 2900)} year={2027} />)
    expect(container.querySelectorAll('[stroke-dasharray]')).toHaveLength(0)
  })

  it("reads last year's figure from the server's same day, never from its line", () => {
    const data = velocity(951, 2900)
    data.prior_years[0]!.at_current_point = 640
    const { getByText } = render(<PaceCard data={data} year={2027} />)
    expect(getByText('2026: 640')).toBeInTheDocument()
  })
})
