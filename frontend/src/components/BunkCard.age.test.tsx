/**
 * BunkCard's age range, camper order and over-24-months warning all read the
 * DISPLAY age (owner ruling 2026-09-24, utils/displayAge.ts) — never the
 * stored `persons.age` snapshot, which drifts with each row's sync date. A card
 * that sorted and warned by the snapshot while printing the computed age could
 * name a camper "youngest" who is not, and warn against a range it does not
 * show.
 *
 * Fictional campers and dates throughout.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { BunkWithCampers, Camper } from '../types/app-types'
import type { CampSessionsResponse } from '../types/pocketbase-types'

vi.mock('@dnd-kit/core', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core')
  return {
    ...actual,
    useDroppable: (_args: unknown) => ({ setNodeRef: () => {}, isOver: false }),
  }
})

vi.mock('@dnd-kit/sortable', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/sortable')>('@dnd-kit/sortable')
  return {
    ...actual,
    SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  }
})

vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    getCamperLockState: () => 'none',
    getCamperLockGroupColor: () => undefined,
    isDraftMode: false,
  }),
}))

vi.mock('../hooks', () => ({
  useBunkRequestsFromContext: () => ({ data: {} }),
}))

// The card's own rendering is not under test — only the order it is given.
vi.mock('./CamperCard', () => ({
  default: ({ camper }: { camper: Camper }) => <div data-testid="camper-card">{camper.name}</div>,
}))

// A past-year board: the board year is 2025, today is in 2026.
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

const saved = vi.hoisted(() => ({ csv: '' }))
vi.mock('../utils/csvExport', async (original) => ({
  ...(await original<object>()),
  downloadCsv: (csv: string) => {
    saved.csv = csv
  },
}))

import BunkCard from './BunkCard'

const SESSION = { start_date: '2025-07-06 07:00:00.000Z' } as CampSessionsResponse

const camper = (name: string, age: number, birthdate: string) =>
  ({
    id: `${name}:1`,
    name,
    first_name: name.split(' ')[0],
    age,
    birthdate,
    grade: 6,
    gender: 'F',
    session_cm_id: 1,
    person_cm_id: name.length,
    created: '',
    updated: '',
    expand: { session: SESSION },
  }) as unknown as Camper

// Stored snapshots rank them Emma < Olivia < Riley, 2.00 apart (no warning).
// At the 2025-07-06 session start they rank Riley < Olivia < Emma:
// Riley 11.04, Olivia 12.01, Emma 13.05 — 2 years 1 month apart (warning).
const CAMPERS = [
  camper('Riley Sam', 12.0, '2014-02-10'),
  camper('Emma Johnson', 10.0, '2012-01-10'),
  camper('Olivia Chen', 11.0, '2013-05-10'),
]

const bunk = {
  id: 'bunk-pb-1000001',
  cm_id: 1000001,
  name: 'G-1',
  gender: 'F',
  campers: CAMPERS,
  occupancy: 3,
  utilization: 25,
} as unknown as BunkWithCampers

describe('BunkCard ages on a past-year board', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 8, 24, 12, 0, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the range from youngest to oldest by display age, and warns on it', () => {
    render(<BunkCard bunk={bunk} defaultCapacity={12} />)
    const range = screen.getByText(/^Ages:/)
    expect(range.textContent).toBe('Ages: 11.04 - 13.05 ⚠️')
  })

  // Owner, 2026-12-27: Check Bunking and the optimizer leave these cabins out, because they mix ages on purpose.
  it.each([
    { name: 'AG-8', gender: 'Mixed' },
    { name: 'AG-8', gender: 'F' },
  ])('shows the range without a warning in an all-gender cabin ($name, $gender)', (cabin) => {
    const { container } = render(<BunkCard bunk={{ ...bunk, ...cabin }} defaultCapacity={12} />)
    expect(screen.getByText(/^Ages:/).textContent).toBe('Ages: 11.04 - 13.05')
    expect(container.textContent).not.toMatch(/⚠️|Age Spread/)
    expect(container.querySelector('[data-bunk-card]')).not.toHaveClass('border-destructive/50')
  })

  // Owner, 2026-12-23: no birthdate is a data problem, not an age of 0 beside twelve-year-olds.
  it('leaves a camper with no birthdate out of the range and the warning', () => {
    const campers = [
      camper('Pilar Birdsong', 12.0, '2014-02-10'),
      camper('Greta Nakagawa', 11.0, '2013-05-10'),
      camper('Quiana Voss', 0, ''),
    ]
    render(<BunkCard bunk={{ ...bunk, campers }} defaultCapacity={12} />)
    expect(screen.getByText(/^Ages:/).textContent).toBe('Ages: 11.04 - 12.01')
    expect(screen.getAllByTestId('camper-card')).toHaveLength(3)
  })

  it('still counts a birthdate after the day shown as age 0: it is wrong, not missing', () => {
    const campers = [
      camper('Pilar Birdsong', 12.0, '2014-02-10'),
      camper('Greta Nakagawa', 11.0, '2013-05-10'),
      camper('Quiana Voss', 0, '2031-05-10'),
    ]
    render(<BunkCard bunk={{ ...bunk, campers }} defaultCapacity={12} />)
    expect(screen.getByText(/^Ages:/).textContent).toBe('Ages: 0.00 - 12.01 ⚠️')
  })

  it('shows no range when nobody in the cabin has a birthdate', () => {
    render(
      <BunkCard bunk={{ ...bunk, campers: [camper('Quiana Voss', 0, '')] }} defaultCapacity={12} />
    )
    expect(screen.queryByText(/^Ages:/)).not.toBeInTheDocument()
  })

  it('lists campers youngest first by display age', () => {
    render(<BunkCard bunk={bunk} defaultCapacity={12} />)
    expect(screen.getAllByTestId('camper-card').map((el) => el.textContent)).toEqual([
      'Riley Sam',
      'Olivia Chen',
      'Emma Johnson',
    ])
  })

  it('sorts by display age while dragging too', () => {
    render(<BunkCard bunk={bunk} defaultCapacity={12} isDragging />)
    expect(screen.getAllByTestId('camper-card').map((el) => el.textContent)).toEqual([
      'Riley Sam',
      'Olivia Chen',
      'Emma Johnson',
    ])
  })

  it('exports the display age, not the snapshot', () => {
    render(<BunkCard bunk={bunk} defaultCapacity={12} />)
    fireEvent.click(screen.getByTitle('Export bunk to CSV'))
    const ages = saved.csv
      .split('\n')
      .slice(1)
      .map((line) => [line.split(',')[1], ...line.split(',').slice(5, 7)])
    expect(ages).toEqual([
      ['Emma', '13', '5'],
      ['Olivia', '12', '1'],
      ['Riley', '11', '4'],
    ])
  })
})

describe('BunkCard warns past 24 months, counted in whole months as the solver does', () => {
  // Ages at the 2025-07-06 session start.
  it.each([
    ['exactly 24 months', '2011-06-01', '2009-06-01', 'Ages: 14.01 - 16.01'],
    ['exactly 24 months, younger', '2019-02-01', '2017-02-01', 'Ages: 6.05 - 8.05'],
    ['25 months', '2011-06-01', '2009-05-01', 'Ages: 14.01 - 16.02 ⚠️'],
    ['25 months across a year end', '2012-08-01', '2010-07-01', 'Ages: 12.11 - 15.00 ⚠️'],
  ])('%s', (_gap, youngest, oldest, range) => {
    const campers = [camper('Priya Greenhalgh', 0, youngest), camper('Greta Nakagawa', 0, oldest)]
    render(<BunkCard bunk={{ ...bunk, campers }} defaultCapacity={12} />)
    expect(screen.getByText(/^Ages:/).textContent).toBe(range)
  })
})

// Owner, 2026-12-31: an all-gender cabin mixes grades on purpose, as it mixes ages.
describe('BunkCard grade warnings', () => {
  // All one age, so only the grades can warn. Three of four in 7th grade is 75%.
  const graded = (...grades: number[]) =>
    grades.map((grade, i) => ({
      ...camper(`Camper ${'x'.repeat(i + 1)}`, 12, '2013-05-10'),
      grade,
    }))
  const TWO_GRADES = graded(7, 7, 7, 8)
  const FOUR_GRADES = graded(7, 7, 7, 7, 7, 7, 7, 8, 9, 10)
  const redCounts = (root: HTMLElement) =>
    [...root.querySelectorAll('span.text-red-600')].map((el) => el.textContent)
  const card = (cabin: object, campers: Camper[], capacity = 12) => {
    const { container } = render(
      <BunkCard bunk={{ ...bunk, ...cabin, campers }} defaultCapacity={capacity} />
    )
    return { container, frame: container.querySelector('[data-bunk-card]') }
  }

  it.each([
    { name: 'AG-8', gender: 'Mixed' },
    { name: 'AG-8', gender: 'F' },
    { name: 'Cedar', gender: 'Mixed' },
  ])('an all-gender cabin shows its grade counts and no warning ($name, $gender)', (cabin) => {
    for (const [campers, counts] of [
      [TWO_GRADES, '7th: 3 | 8th: 1'],
      [FOUR_GRADES, '7th: 7|8th: 1|9th: 1|10th: 1'],
    ] as const) {
      const { container, frame } = card(cabin, campers)
      expect(frame).toHaveTextContent(counts)
      expect(container.textContent).not.toMatch(/⚠️|Grade Ratio|Too Many Grades/)
      expect(redCounts(container)).toEqual([])
      expect(frame).not.toHaveClass('border-destructive/50')
    }
  })

  it('still warns when an all-gender cabin is over capacity', () => {
    const { container, frame } = card(
      { name: 'AG-8', gender: 'Mixed', occupancy: 4 },
      TWO_GRADES,
      3
    )
    expect(container.textContent).toMatch(/Over Capacity/)
    expect(container.textContent).not.toMatch(/Grade Ratio/)
    expect(frame).toHaveClass('border-destructive/50')
  })

  it("still warns about both in a girls' cabin", () => {
    const { container, frame } = card({}, FOUR_GRADES)
    expect(container.textContent).toMatch(/Grade Ratio Warning.*Too Many Grades/)
    expect(redCounts(container)).toEqual(['⚠️', '7th: 7'])
    expect(frame).toHaveClass('border-destructive/50')
  })
})
