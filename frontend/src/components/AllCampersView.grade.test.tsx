/**
 * The Campers page row writes a camper's grade the way the record does (kindred#2783):
 * the long form of `grade_name`, and the age alone when there is none.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'
import type { Camper } from '../types/app-types'

const SESSION = {
  id: 'pb-main',
  cm_id: 1000001,
  name: 'Session 2',
  session_type: 'main',
  start_date: '2025-06-01',
  end_date: '2025-06-14',
  year: 2025,
  created: '',
  updated: '',
}

const state = vi.hoisted(() => ({ campers: [] as unknown[] }))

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
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve([SESSION]) }) },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../utils/transforms', () => ({
  buildCampersFromData: () => state.campers,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))

import AllCampersView from './AllCampersView'

function camper(grade: number, gradeName?: string): Camper {
  return {
    id: `1:${SESSION.cm_id}`,
    name: 'Emma Johnson',
    first_name: 'Emma',
    last_name: 'Johnson',
    age: 12.05,
    grade,
    ...(gradeName && { grade_name: gradeName }),
    gender: 'F',
    person_cm_id: 1,
    session_cm_id: SESSION.cm_id,
    created: '',
    updated: '',
  }
}

async function rowDetail(value: Camper, text = /\byrs\b/): Promise<string> {
  state.campers = [value]
  render(<AllCampersView />, { wrapper: createWrapper() })
  const detail = await screen.findByText(text)
  return detail.textContent
}

describe('AllCampersView row grade', () => {
  it('writes the long grade before the age', async () => {
    expect(await rowDetail(camper(7, '7th'))).toMatch(/^7th Grade · \d+\.\d+ yrs$/)
  })

  it('shows the age alone when the camper has no grade name', async () => {
    expect(await rowDetail(camper(0))).toMatch(/^\d+\.\d+ yrs$/)
  })

  it('says Graduated past 12th grade', async () => {
    expect(await rowDetail(camper(13, '12th+'))).toMatch(/^Graduated · \d+\.\d+ yrs$/)
  })

  it('says No birthdate, never 0.00 yrs, when CampMinder has none', async () => {
    const value = { ...camper(7, '7th'), age: 0, birthdate: '' }
    expect(await rowDetail(value, /7th Grade/)).toBe('7th Grade · No birthdate')
  })
})
