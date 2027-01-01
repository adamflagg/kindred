/**
 * The card warns about grades that are not next to each other exactly when Check Bunking does:
 * tests/unit/test_bunking_validator.py runs the same cases.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { BunkWithCampers, Camper } from '../types/app-types'

vi.mock('@dnd-kit/core', async () => ({
  ...(await vi.importActual<object>('@dnd-kit/core')),
  useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
}))
vi.mock('@dnd-kit/sortable', async () => ({
  ...(await vi.importActual<object>('@dnd-kit/sortable')),
  SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    getCamperLockState: () => 'none',
    getCamperLockGroupColor: () => undefined,
    isDraftMode: false,
  }),
}))
vi.mock('../hooks', () => ({ useBunkRequestsFromContext: () => ({ data: {} }) }))
vi.mock('./CamperCard', () => ({ default: () => null }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import BunkCard from './BunkCard'

interface GradeGapCase {
  case: string
  gender: string
  name: string
  grades: number[]
  missing: number[]
}
const cases = JSON.parse(
  readFileSync(resolve(__dirname, '../../../tests/fixtures/grade_gap_cases.json'), 'utf-8')
) as GradeGapCase[]

const card = (cabin: Pick<GradeGapCase, 'name' | 'gender' | 'grades'>, isLocked = false) => {
  const campers = cabin.grades.map((grade, i) => ({
    id: `${i}:1`,
    name: 'Pilar Birdsong',
    grade,
    person_cm_id: i + 1,
  })) as Camper[]
  const bunk = {
    id: 'b1',
    name: cabin.name,
    gender: cabin.gender,
    campers,
    occupancy: campers.length,
    utilization: 50,
  } as unknown as BunkWithCampers
  const { container } = render(<BunkCard bunk={bunk} defaultCapacity={12} isLocked={isLocked} />)
  return container.querySelector('[data-bunk-card]')
}

const warning = () => screen.queryByText('Non-Adjacent Grades:')?.parentElement?.textContent
const missingIn = (text: string | undefined) =>
  text
    ?.match(/missing (.+)\)/)?.[1]
    ?.split(', ')
    .map(Number) ?? []

describe('BunkCard warns about grades that are not next to each other', () => {
  it.each(cases)('as Check Bunking does: $case', (c) => {
    card(c)
    expect(missingIn(warning())).toEqual(c.missing)
  })

  it('marks the cabin as its other grade warnings do, with the grades Check Bunking names', () => {
    const frame = card({ name: 'G-5', gender: 'F', grades: [4, 4, 6, 6] })
    expect(warning()).toBe('Non-Adjacent Grades: Bunk has grades 4, 6 (missing 5)')
    expect(screen.getByRole('heading', { name: /G-5/ })).toHaveTextContent('G-5⚠️')
    expect(frame).toHaveClass('border-destructive/50')
  })

  it('keeps it off a locked cabin, as every warning on the card', () => {
    const frame = card({ name: 'G-5', gender: 'F', grades: [4, 4, 6, 6] }, true)
    expect(frame?.textContent).not.toMatch(/⚠️|Non-Adjacent/)
  })
})
