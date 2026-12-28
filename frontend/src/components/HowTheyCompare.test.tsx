/** The column beside Compare's list: how each side scores, before and after next to each other (owner, 2026-12-26). */
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { ImpossibilityReport, ValidationStatistics } from '../services/solver'
import { makeImpossibilityReport } from '../test/impossibilityReport'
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
type NotBunkWith = NonNullable<ValidationStatistics['negative_request_violations_detail']>[number]
/** A "not bunk with" the plan breaks: the family of `requester` is one to call. */
const broken = (requester: number): NotBunkWith => ({
  requester_cm_id: String(requester),
  target_cm_id: '1900',
  requester_name: `Camper ${String(requester)}`,
  target_name: 'Pilar Birdsong',
  bunk_cm_id: '77',
  bunk_name: 'G-1',
  session_cm_id: '1000002',
  requester_grade: 5,
})
/** Pre-Check's report: `campers` each have a request no plan can meet. */
const report = (...campers: number[]) =>
  makeImpossibilityReport({
    flat: campers.map((cm_id) => ({
      request_id: `r${String(cm_id)}`,
      request_type: 'bunk_with',
      source_field: 'share_bunk_with',
      reason_code: 'target_not_in_solver',
      requester: { cm_id, name: `Camper ${String(cm_id)}`, grade: 5, gender: 'F' },
      requestee: null,
      detail: {},
      bucket: 'material_parent',
    })) as ImpossibilityReport['flat'],
  })
const BEFORE = stats({
  mp_campers_total: 59,
  mp_campers_with_at_least_one_satisfied: 47,
  mp_campers_with_all_satisfied: 37,
  staff_requests: 23,
  satisfied_staff_requests: 16,
  staff_request_satisfaction_rate: 0.696,
  negative_request_violations: 5,
  negative_request_violations_detail: [1001, 1002, 1003, 1004, 1005].map(broken),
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
  negative_request_violations_detail: [1001, 1002, 1003, 1004].map(broken),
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
      preCheck={{ report: report(), error: null }}
      moves={MOVES}
      sayMoves={false}
      {...over}
    />
  )
const cells = (testId: string) =>
  [...screen.getByTestId(testId).children].map((cell) => cell.textContent)
/** The arrow: which way, and what that means. */
const ink = (testId: string) => {
  const arrow = screen.getByTestId(testId).querySelector('svg')
  if (!arrow) return null
  return [
    arrow.classList.contains('lucide-trending-up') ? 'up' : 'down',
    arrow.classList.contains('text-red-600') ? 'worse' : 'better',
  ]
}
/** Which of the two figures are red. */
const reds = (testId: string) =>
  [1, 2].map((i) => screen.getByTestId(testId).children[i]!.classList.contains('text-red-600'))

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

  it('judges no unchanged figure', () => {
    draw({ after: BEFORE, moves: { ...MOVES, totalCampers: { left: 106, right: 106 } } })
    for (const row of ['compare-one-request', 'compare-families-to-call', 'compare-placed'])
      expect(ink(row)).toBeNull()
  })

  it('is worse when fewer campers have a cabin (question 225) and better when more do (question 256)', () => {
    const { unmount } = draw()
    expect(ink('compare-placed')).toEqual(['down', 'worse'])
    expect(reds('compare-placed')).toEqual([false, true])
    unmount()
    draw({ moves: { ...MOVES, totalCampers: { left: 102, right: 106 } } })
    expect(ink('compare-placed')).toEqual(['up', 'better'])
    expect(reds('compare-placed')).toEqual([false, false])
  })

  it('judges no share when a side has nobody to count', () => {
    draw({ before: stats() })
    expect(cells('compare-one-request').slice(1)).toEqual([
      '—',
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
    expect(cells('compare-all-requests').slice(1, 3)).toEqual(['—', '—'])
  })

  // The owner, Dec 27 (question 274), as on Check Bunking: 0 of 0 is no rate, and 0% would read as a bad plan.
  it.each([
    ['compare-one-request', '0 of 0 before, 0 of 0 campers after'],
    ['compare-all-requests', '0 of 0 before, 0 of 0 campers after'],
    ['compare-staff-requests', '0 of 0 before, 0 of 0 after'],
  ])('shows a grey dash for 0 of 0 on both sides (%s)', (row, counts) => {
    draw({ before: stats(), after: stats() })
    expect(cells(row).slice(1)).toEqual(['—', '—', counts])
    for (const dash of within(screen.getByTestId(row)).getAllByText('—'))
      expect(dash).toHaveClass('text-muted-foreground')
  })

  it('keeps a true 0%, where there were requests and none is met', () => {
    const none = stats({ mp_campers_total: 4, staff_requests: 3 })
    draw({ before: none, after: none })
    for (const row of ['compare-one-request', 'compare-all-requests', 'compare-staff-requests'])
      expect(cells(row).slice(1, 3)).toEqual(['0%', '0%'])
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

/** Check Bunking's "Families to contact" is the list (owner, 2026-12-27, question 230). */
describe('HowTheyCompare, families to call', () => {
  const families = () => cells('compare-families-to-call').slice(1, 3)

  it('counts a request no plan can meet, on both sides', () => {
    draw({ preCheck: { report: report(1101, 1102), error: null } })
    expect(families()).toEqual(['7', '6'])
  })

  it('counts a camper who got nothing, a priority request missed and a request dropped', () => {
    draw({
      before: stats(),
      after: stats({
        mp_campers_entirely_impossible: [
          {
            cm_id: 1201,
            name: 'Pilar Birdsong',
            grade: 5,
            gender: 'F',
            session_cm_id: 1000002,
            reason_codes: ['target_not_in_solver'],
            honored_in_plan: false,
          },
        ],
        priority_unsuccessfuls: [
          {
            requester_cm_id: '1202',
            target_cm_id: '1900',
            requester_name: 'Camper 1202',
            target_name: 'Pilar Birdsong',
            raw_text: '',
            session_cm_id: '1000002',
            requester_grade: 5,
          },
        ],
        unsatisfied_material_parent_detail: [
          {
            requester_cm_id: '1203',
            requester_name: 'Camper 1203',
            target_cm_id: '1900',
            target_name: 'Pilar Birdsong',
            requester_bunk_name: 'G-1',
            target_bunk_name: 'G-2',
          },
        ],
      }),
    })
    expect(families()).toEqual(['0', '3'])
    expect(ink('compare-families-to-call')).toEqual(['up', 'worse'])
  })

  it('counts a family once, however many of its requests are broken', () => {
    draw({
      after: stats({
        negative_request_violations: 3,
        negative_request_violations_detail: [broken(1001), broken(1001), broken(1002)],
      }),
      preCheck: { report: report(1001), error: null },
    })
    expect(families()).toEqual(['5', '2'])
  })

  it('is red on each side that has a family to call, changed or not, and the arrow still says better', () => {
    const { unmount } = draw({ after: BEFORE })
    expect(reds('compare-families-to-call')).toEqual([true, true])
    unmount()
    const second = draw()
    expect(reds('compare-families-to-call')).toEqual([true, true])
    expect(ink('compare-families-to-call')).toEqual(['down', 'better'])
    second.unmount()
    draw({ after: stats() })
    expect(families()).toEqual(['5', '0'])
    expect(reds('compare-families-to-call')).toEqual([true, false])
    expect(ink('compare-families-to-call')).toEqual(['down', 'better'])
  })

  it('leaves isolated campers plain when nothing changed', () => {
    draw({ after: BEFORE })
    expect(reds('compare-isolated')).toEqual([false, false])
  })

  it('waits for the requests that can’t be met, instead of a count without them', () => {
    draw({ preCheck: { report: undefined, error: null } })
    expect(families()).toEqual(['—', '—'])
    expect(reds('compare-families-to-call')).toEqual([false, false])
    expect(cells('compare-one-request').slice(1, 3)).toEqual(['80%', '94%'])
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('says it could not count them when that read failed, and tries again', () => {
    const onRetry = vi.fn()
    draw({ preCheck: { report: undefined, error: new Error('Network error'), onRetry } })
    expect(families()).toEqual(['—', '—'])
    expect(cells('compare-one-request').slice(1, 3)).toEqual(['80%', '94%'])
    expect(screen.getByText(/The families to call could not be counted\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('keeps the count under one line when a later read of them failed', () => {
    draw({ preCheck: { report: report(1101), error: new Error('Network error') } })
    expect(families()).toEqual(['6', '5'])
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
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
