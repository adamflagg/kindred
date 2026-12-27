/** The column beside Compare's list: how each side scores, before and after next to each other (owner, 2026-12-26). */
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { ValidationStatistics } from '../services/solver'
import { HowTheyCompare } from './HowTheyCompare'

const stats = (over: Partial<ValidationStatistics> = {}): ValidationStatistics => ({
  total_campers: 0,
  total_requests: 0,
  satisfied_requests: 0,
  request_satisfaction_rate: 0,
  assigned_campers: 0,
  unassigned_campers: 0,
  bunks_at_capacity: 0,
  bunks_under_capacity: 0,
  bunks_over_capacity: 0,
  field_stats: {},
  staff_requests: 0,
  satisfied_staff_requests: 0,
  staff_request_satisfaction_rate: 0,
  negative_request_violations: 0,
  isolation_risks: 0,
  mp_campers_total: 0,
  mp_campers_with_at_least_one_satisfied: 0,
  mp_campers_with_all_satisfied: 0,
  ...over,
})
const BEFORE = stats({
  mp_campers_total: 59,
  mp_campers_with_at_least_one_satisfied: 47,
  mp_campers_with_all_satisfied: 37,
  staff_requests: 23,
  satisfied_staff_requests: 16,
  staff_request_satisfaction_rate: 0.696,
  negative_request_violations: 5,
  isolation_risks: 1,
})
const AFTER = stats({
  mp_campers_total: 64,
  mp_campers_with_at_least_one_satisfied: 60,
  mp_campers_with_all_satisfied: 31,
  staff_requests: 26,
  satisfied_staff_requests: 18,
  staff_request_satisfaction_rate: 0.692,
  negative_request_violations: 4,
  isolation_risks: 2,
})
const MOVES = {
  totalCampers: { left: 106, right: 102 },
  movedCount: 22,
  newlyAssignedCount: 8,
  newlyUnassignedCount: 12,
  unchangedCount: 72,
  changePercentage: 40,
}

const draw = (over: Partial<ComponentProps<typeof HowTheyCompare>> = {}) =>
  render(
    <HowTheyCompare
      isLoading={false}
      error={null}
      before={BEFORE}
      after={AFTER}
      moves={MOVES}
      sayMoves={false}
      {...over}
    />
  )
const cells = (testId: string) =>
  [...screen.getByTestId(testId).children].map((cell) => cell.textContent)
const ink = (testId: string) => {
  const after = screen.getByTestId(testId).children[2]!
  return [
    after.querySelector('svg')?.classList.contains('lucide-trending-up') ? 'up' : 'down',
    after.className.includes('text-red-600') ? 'worse' : 'better',
  ]
}

describe('HowTheyCompare', () => {
  it('puts every figure before and after next to each other, with the counts behind a share', () => {
    draw()
    expect(cells('compare-one-request')).toEqual([
      'At least one request',
      '80%',
      '94%',
      '47 of 59 before, 60 of 64 campers after',
    ])
    expect(cells('compare-all-requests')).toEqual([
      'All requests',
      '63%',
      '48%',
      '37 of 59 before, 31 of 64 campers after',
    ])
    expect(cells('compare-staff-requests')).toEqual([
      'Staff requests',
      '70%',
      '69%',
      '16 of 23 before, 18 of 26 after',
    ])
    expect(cells('compare-families-to-call')).toEqual(['Families to call', '5', '4'])
    expect(cells('compare-isolated')).toEqual(['Isolated campers', '1', '2'])
    expect(cells('compare-placed')).toEqual(['Campers placed', '106', '102'])
  })

  it('is green for better and red for worse: more met requests, fewer calls and lonely campers', () => {
    draw()
    expect(ink('compare-one-request')).toEqual(['up', 'better'])
    expect(ink('compare-all-requests')).toEqual(['down', 'worse'])
    expect(ink('compare-families-to-call')).toEqual(['down', 'better'])
    expect(ink('compare-isolated')).toEqual(['up', 'worse'])
  })

  it('judges neither an unchanged figure nor the number placed', () => {
    draw({ after: BEFORE })
    for (const row of ['compare-one-request', 'compare-families-to-call', 'compare-placed'])
      expect(screen.getByTestId(row).querySelector('svg')).toBeNull()
  })

  it('judges no share when a side has nobody to count', () => {
    draw({ before: stats() })
    expect(cells('compare-one-request').slice(1)).toEqual([
      '0%',
      '94%',
      '0 of 0 before, 60 of 64 campers after',
    ])
    expect(screen.getByTestId('compare-one-request').querySelector('svg')).toBeNull()
    expect(screen.getByTestId('compare-staff-requests').querySelector('svg')).toBeNull()
  })

  it('never reads NaN from an older answer without the shares', () => {
    const old = { field_stats: {} } as unknown as ValidationStatistics
    const { container } = draw({ before: old, after: old })
    expect(container.textContent).not.toMatch(/NaN|undefined/)
    expect(cells('compare-all-requests').slice(1, 3)).toEqual(['0%', '0%'])
  })

  it('leaves the request-level figures out', () => {
    draw({
      after: stats({ material_parent_requests: 10, satisfied_material_parent_requests: 9 }),
    })
    expect(screen.queryByText(/material parent|best-effort|violations|isolation risks/i)).toBeNull()
  })

  it('says how much changes, and how many stay', () => {
    draw()
    expect(screen.getByTestId('compare-moves')).toHaveTextContent(
      /^40% of campers change\. 72 stay in the same cabin\.$/
    )
  })

  it('counts who moves too, on the view whose filter does not', () => {
    draw({ sayMoves: true })
    expect(screen.getByTestId('compare-moves')).toHaveTextContent(
      /^40% of campers change: 22 moved, 8 new, 12 gone\. 72 stay in the same cabin\.$/
    )
  })

  it('leaves the placed campers out until they are read, and keeps the scores', () => {
    draw({ moves: undefined })
    expect(screen.queryByTestId('compare-placed')).toBeNull()
    expect(screen.queryByTestId('compare-moves')).toBeNull()
    expect(screen.getByTestId('compare-all-requests')).toBeInTheDocument()
  })
})

describe('HowTheyCompare, the scores’ four states', () => {
  it('loading: says so, over the campers already counted', () => {
    draw({ isLoading: true, before: undefined, after: undefined })
    expect(document.querySelector('.animate-spin')).not.toBeNull()
    expect(screen.queryByTestId('compare-all-requests')).toBeNull()
    expect(cells('compare-placed')).toEqual(['Campers placed', '106', '102'])
  })

  it('failed: says so', () => {
    draw({ error: new Error('Network error'), before: undefined, after: undefined })
    expect(screen.getByText('Failed to load validation data: Network error')).toBeInTheDocument()
    expect(screen.queryByTestId('compare-all-requests')).toBeNull()
  })

  it.each([
    ['both sides are in: keeps the scores under one line', true],
    ['one side never loaded: says it failed, never one side alone', false],
  ])('a failed read, %s', (_, both) => {
    const onRetry = vi.fn()
    draw({ error: new Error('Network error'), onRetry, ...(both ? {} : { after: undefined }) })
    expect(screen.queryByTestId('compare-all-requests') !== null).toBe(both)
    expect(screen.queryByText(/The last refresh failed/) !== null).toBe(both)
    expect(screen.queryByText(/Failed to load/i) !== null).toBe(!both)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('empty: says so', () => {
    draw({ before: null, after: null })
    expect(screen.getByText('No validation data available')).toBeInTheDocument()
  })

  it('one side only: the other is not available, and nothing is judged', () => {
    draw({ after: null })
    expect(cells('compare-all-requests')).toEqual([
      'All requests',
      '63%',
      '—',
      '37 of 59 before, not available after',
    ])
    expect(cells('compare-families-to-call')).toEqual(['Families to call', '5', '—'])
    expect(screen.getByTestId('compare-all-requests').querySelector('svg')).toBeNull()
  })
})
