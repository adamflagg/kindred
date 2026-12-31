import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { SeasonMissingCabins } from '../../hooks/useMissingCabins'
import { MissingCabinsLine } from './MissingCabinsLine'

const read = vi.hoisted(
  (): { data: SeasonMissingCabins[] | undefined; error: Error | null; refetch: () => void } => ({
    data: undefined,
    error: null,
    refetch: vi.fn(),
  })
)
vi.mock('../../hooks/useMissingCabins', () => ({ useMissingCabins: () => read }))

const season = (over: Partial<SeasonMissingCabins> = {}): SeasonMissingCabins => ({
  year: 2022,
  sessions: 3,
  campers: 1340,
  without_cabin: 1340,
  none_placed: true,
  ...over,
})
const said = (data: SeasonMissingCabins[]) => {
  read.data = data
  const { container } = render(<MissingCabinsLine />)
  return [...container.children].map((line) => line.textContent)
}

beforeEach(() => {
  read.data = undefined
  read.error = null
  read.refetch = vi.fn()
})

describe('MissingCabinsLine', () => {
  it('draws nothing while it loads or when every summer has its cabins', () => {
    const { container, rerender } = render(<MissingCabinsLine />)
    expect(container).toBeEmptyDOMElement()
    read.data = []
    rerender(<MissingCabinsLine />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says when no camper of a summer has a cabin', () => {
    expect(said([season()])).toEqual([
      '2022: 1,340 campers were in 3 summer sessions, and none has a cabin in Kindred.',
    ])
  })

  it('says how many have none when some do', () => {
    expect(said([season({ without_cabin: 1120, none_placed: false })])).toEqual([
      '2022: 1,120 of the 1,340 campers in 3 summer sessions have no cabin in Kindred.',
    ])
  })

  it('has one line for each season, in the order the server gives them', () => {
    expect(said([season({ year: 2023 }), season({ year: 2019, campers: 90 })])).toEqual([
      '2023: 1,340 campers were in 3 summer sessions, and none has a cabin in Kindred.',
      '2019: 90 campers were in 3 summer sessions, and none has a cabin in Kindred.',
    ])
  })

  it('reads right for one session and for one camper', () => {
    expect(
      said([
        season({ year: 2023, sessions: 1, campers: 7, without_cabin: 1, none_placed: false }),
        season({ year: 2021, sessions: 1, campers: 1, without_cabin: 1 }),
      ])
    ).toEqual([
      '2023: 1 of the 7 campers in 1 summer session has no cabin in Kindred.',
      '2021: 1 camper was in 1 summer session, and has no cabin in Kindred.',
    ])
  })

  it('says so when the check itself could not be read, and asks again', () => {
    read.error = new Error('500')
    render(<MissingCabinsLine />)
    expect(screen.getByText(/Couldn't check whether every summer has its cabins\./)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(read.refetch).toHaveBeenCalledOnce()
  })

  it('keeps its lines when a later refresh fails, under the usual words', () => {
    read.data = [season()]
    read.error = new Error('500')
    render(<MissingCabinsLine />)
    expect(screen.getByText(/^2022: 1,340 campers/)).toBeVisible()
    expect(screen.getByText(/The last refresh failed, so this may be out of date\./)).toBeVisible()
  })
})
