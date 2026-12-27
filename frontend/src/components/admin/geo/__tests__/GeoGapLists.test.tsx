import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { GapItem, GapsResponse } from '../../../../services/geoService'
import { GeoGapLists } from '../GeoGapLists'

const gap = (name: string, count: number, states: Record<string, number> = {}): GapItem => ({
  name,
  count,
  percentage: 5,
  source_count: 1,
  state_distribution: states,
})
const GAPS: GapsResponse = {
  matched: 4,
  non_canonical_grouped: [gap('Oak Valley Middle', 4, { NV: 1, CA: 3 })],
  non_canonical_ungrouped: [gap('Hillcrest High', 9), gap('Lakeside Academy', 1)],
  canonical_no_coords: [gap('Riverside Elementary', 2)],
  total_gaps: 4,
}
const NONE: GapsResponse = {
  matched: 4,
  non_canonical_grouped: [],
  non_canonical_ungrouped: [],
  canonical_no_coords: [],
  total_gaps: 0,
}

function draw(gaps: GapsResponse, { filling = false, activeOnly = true } = {}) {
  const on = { onResolve: vi.fn(), onFillAll: vi.fn() }
  render(
    <GeoGapLists gaps={gaps} category="school" activeOnly={activeOnly} filling={filling} {...on} />
  )
  return on
}
const rowOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement

describe('GeoGapLists', () => {
  it('lists the names to match open, the most campers first', () => {
    draw(GAPS)
    const names = within(screen.getByTestId('names-to-match')).getAllByTestId('gap-name')
    expect(names.map((n) => n.textContent)).toEqual([
      'Hillcrest High',
      'Oak Valley Middle',
      'Lakeside Academy',
    ])
  })

  it('says which names are spelled several ways', () => {
    draw(GAPS)
    expect(rowOf('Oak Valley Middle')).toHaveTextContent('several spellings')
    expect(rowOf('Hillcrest High')).not.toHaveTextContent('spelling')
  })

  it('counts campers, one of them too, and the states they live in, the largest first', () => {
    draw(GAPS)
    expect(rowOf('Hillcrest High')).toHaveTextContent('9 campers')
    expect(rowOf('Lakeside Academy')).toHaveTextContent('1 camper')
    expect(rowOf('Lakeside Academy')).not.toHaveTextContent('campers')
    expect(rowOf('Oak Valley Middle')).toHaveTextContent('CA 3, NV 1')
  })

  // Without the tick box the server counts a camper once per session, whatever became of it.
  it('counts sign-ups, not campers, when everyone is in', () => {
    draw(GAPS, { activeOnly: false })
    expect(rowOf('Hillcrest High')).toHaveTextContent('9 sign-ups')
    expect(rowOf('Lakeside Academy')).toHaveTextContent(/1 sign-up(?!s)/)
  })

  it('opens a name to match with its kind', async () => {
    const { onResolve } = draw(GAPS)
    await userEvent.click(within(rowOf('Oak Valley Middle')).getByRole('button'))
    expect(onResolve).toHaveBeenLastCalledWith('Oak Valley Middle', 'non_canonical_grouped')
    await userEvent.click(within(rowOf('Hillcrest High')).getByRole('button'))
    expect(onResolve).toHaveBeenLastCalledWith('Hillcrest High', 'non_canonical_ungrouped')
  })

  it('lists the known names that are not on the map under their own heading', async () => {
    const { onResolve, onFillAll } = draw(GAPS)
    const section = within(screen.getByTestId('not-on-the-map'))
    expect(section.getByText('Not on the map yet')).toBeInTheDocument()
    await userEvent.click(section.getByRole('button', { name: 'Add' }))
    expect(onResolve).toHaveBeenLastCalledWith('Riverside Elementary', 'canonical_no_coords')
    await userEvent.click(section.getByRole('button', { name: 'Fill them all in' }))
    expect(onFillAll).toHaveBeenCalledOnce()
  })

  it('cannot start filling them in twice', () => {
    draw(GAPS, { filling: true })
    expect(screen.getByRole('button', { name: 'Filling...' })).toBeDisabled()
  })

  it('says every name is matched, and leaves the map list out, when nothing is left', () => {
    draw(NONE)
    expect(screen.getByText('Every school name is matched')).toBeInTheDocument()
    expect(screen.queryByTestId('not-on-the-map')).not.toBeInTheDocument()
  })

  it('claims nothing is matched in a season with no names', () => {
    draw({ ...NONE, matched: 0 })
    expect(screen.getByText('No school names to match')).toBeInTheDocument()
  })
})
