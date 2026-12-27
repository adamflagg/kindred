/**
 * A session's Campers row writes a camper's grade the way the record does
 * (kindred#2783): the long form of `grade_name`, and no grade part when there is none.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'
import type { Camper } from '../types/app-types'

// jsdom has no layout, so the real virtualiser renders no rows: draw every row instead.
vi.mock('../hooks/useVirtualTable', () => ({
  useVirtualTable: ({ data }: { data: unknown[] }) => ({
    parentRef: { current: null },
    rowVirtualizer: {
      getTotalSize: () => data.length * 59,
      getVirtualItems: () =>
        data.map((_, index) => ({ index, key: index, size: 59, start: index * 59 })),
    },
    isPageScrolling: false,
  }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

import CampersView from './CampersView'

function camper(grade: number, gradeName?: string): Camper {
  return {
    id: '1:1000001',
    name: 'Emma Johnson',
    first_name: 'Emma',
    last_name: 'Johnson',
    age: 12.05,
    grade,
    ...(gradeName && { grade_name: gradeName }),
    gender: 'F',
    person_cm_id: 1,
    session_cm_id: 1000001,
    created: '',
    updated: '',
  }
}

async function rowDetail(value: Camper, text = /\byrs\b/): Promise<string> {
  render(<CampersView sessionId="1000001" campers={[value]} bunks={[]} />, {
    wrapper: createWrapper(),
  })
  const detail = await screen.findByText(text)
  return detail.textContent
}

describe('CampersView row grade', () => {
  it('writes the long grade before the age', async () => {
    expect(await rowDetail(camper(7, '7th'))).toMatch(/^7th Grade · \d+\.\d+ yrs · Girl$/)
  })

  it('leaves no separator or grade when the camper has no grade name', async () => {
    expect(await rowDetail(camper(0))).toMatch(/^\d+\.\d+ yrs · Girl$/)
  })

  it('says Graduated past 12th grade', async () => {
    expect(await rowDetail(camper(13, '12th+'))).toMatch(/^Graduated · \d+\.\d+ yrs · Girl$/)
  })

  it('says No birthdate, never 0.00 yrs, when CampMinder has none', async () => {
    const value = { ...camper(7, '7th'), age: 0, birthdate: '' }
    expect(await rowDetail(value, /7th Grade/)).toBe('7th Grade · No birthdate · Girl')
  })
})
