/** A camper list's title has no number until its read is in: never "0 campers" (design language § States). */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DrilldownAttendee, DrilldownFilter } from '../../types/metrics'
import { DrillDownModal } from './DrillDownModal'

interface Read {
  data?: DrilldownAttendee[]
  isLoading: boolean
  error: Error | null
}
const read = vi.hoisted(() => ({ now: {} }))
vi.mock('../../hooks/useDrilldownAttendees', () => ({ useDrilldownAttendees: () => read.now }))

const CITY: DrilldownFilter = { type: 'city', value: 'Oakdale, CA', label: 'Oakdale, CA' }
const RETURNING: DrilldownFilter = {
  type: 'status',
  value: 'enrolled',
  label: 'Returning',
  titleFormat: 'adjective',
}
const LOADING: Read = { isLoading: true, error: null }

const open = (now: Read, filter: DrilldownFilter) => {
  read.now = now
  render(<DrillDownModal year={2027} filter={filter} onClose={vi.fn()} />, {
    wrapper: MemoryRouter,
  })
  return screen.getByRole('heading').textContent
}

describe('the title of an Analytics camper list', () => {
  beforeEach(() => {
    read.now = LOADING
  })

  it('names the list without a number while it loads', () => {
    expect(open(LOADING, CITY)).toBe('Campers in Oakdale, CA')
  })

  it('does so for a list named by an adjective', () => {
    expect(open(LOADING, RETURNING)).toBe('Returning Campers')
  })

  it('names enrollments, and counts no campers beside the season, on a list that opens at Enrollments', () => {
    expect(open(LOADING, { ...CITY, initialRows: 'enrollments' })).toBe(
      'Enrollments in Oakdale, CA'
    )
    expect(screen.getByText('2027 enrollment data')).toBeInTheDocument()
  })

  it('has no number when the list could not be read', () => {
    expect(open({ isLoading: false, error: new Error('read timed out') }, CITY)).toBe(
      'Campers in Oakdale, CA'
    )
  })

  it('says 0 when the read brought nobody', () => {
    expect(open({ data: [], isLoading: false, error: null }, CITY)).toBe('0 campers in Oakdale, CA')
  })
})
