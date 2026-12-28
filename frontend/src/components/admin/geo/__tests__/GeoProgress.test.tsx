import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { GapItem, GapsResponse } from '../../../../services/geoService'
import { GeoProgress } from '../GeoProgress'

const gap = (name: string): GapItem => ({
  name,
  count: 2,
  percentage: 5,
  source_count: 1,
  state_distribution: {},
})
const read = (
  matched: number,
  grouped: number,
  ungrouped: number,
  coords: number
): GapsResponse => ({
  matched,
  non_canonical_grouped: Array.from({ length: grouped }, (_, i) => gap(`Grouped ${String(i)}`)),
  non_canonical_ungrouped: Array.from({ length: ungrouped }, (_, i) => gap(`Alone ${String(i)}`)),
  canonical_no_coords: Array.from({ length: coords }, (_, i) => gap(`Known ${String(i)}`)),
  total_gaps: grouped + ungrouped + coords,
})
const keys = () => screen.getAllByTestId('count-bar-key').map((key) => key.textContent)

describe('GeoProgress', () => {
  it('counts the matched names, the ones spelled several ways and the ones spelled one way', () => {
    render(<GeoProgress gaps={read(16, 4, 18, 3)} category="city" onShowUnmapped={vi.fn()} />)
    expect(keys()).toEqual(['16 matched', '4 spelled several ways', '18 spelled one way'])
    expect(screen.getAllByTestId('count-bar-part').map((p) => p.style.flexGrow)).toEqual([
      '16',
      '4',
      '18',
    ])
  })

  it('says the same of a single name', () => {
    render(<GeoProgress gaps={read(1, 1, 1, 1)} category="city" onShowUnmapped={vi.fn()} />)
    expect(keys()).toEqual(['1 matched', '1 spelled several ways', '1 spelled one way'])
  })

  it('goes to the names that are not on the map when their count is pressed', async () => {
    const onShowUnmapped = vi.fn()
    render(<GeoProgress gaps={read(16, 0, 2, 3)} category="city" onShowUnmapped={onShowUnmapped} />)
    await userEvent.click(screen.getByRole('button', { name: '3 not on the map yet' }))
    expect(onShowUnmapped).toHaveBeenCalledOnce()
  })

  // Not "is on the map": Analytics' map draws only the schools near the Bay Area, and counts the rest as not mapped.
  it('says so when every known name has a spot, and is not pressable then', () => {
    render(<GeoProgress gaps={read(16, 0, 2, 0)} category="school" onShowUnmapped={vi.fn()} />)
    expect(screen.getByText('Every known school has a spot')).toBeInTheDocument()
    expect(screen.queryByText(/on the map/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('claims nothing about spots while no name is matched', () => {
    render(<GeoProgress gaps={read(0, 1, 2, 0)} category="city" onShowUnmapped={vi.fn()} />)
    expect(keys()[0]).toBe('0 matched')
    expect(screen.queryByText(/on the map|has a spot/)).not.toBeInTheDocument()
  })

  it('draws nothing in a season with no names', () => {
    const { container } = render(
      <GeoProgress gaps={read(0, 0, 0, 0)} category="city" onShowUnmapped={vi.fn()} />
    )
    expect(container).toBeEmptyDOMElement()
  })
})
