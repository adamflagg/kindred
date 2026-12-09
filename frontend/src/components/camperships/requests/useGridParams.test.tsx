import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'

import { useGridParams } from './useGridParams'

function Probe() {
  const { setParam } = useGridParams()
  const { search } = useLocation()
  return (
    <>
      <output aria-label="search">{search}</output>
      <button type="button" onClick={() => setParam('round', '2')}>
        Round 2
      </button>
    </>
  )
}

const seen: unknown[] = []

function FigureProbe() {
  const { figure, setParam } = useGridParams()
  seen.push(figure)
  return (
    <button type="button" onClick={() => setParam('row', 'req2')}>
      Next row
    </button>
  )
}

describe('useGridParams', () => {
  // The grid's columns depend on the figure (its movers' tags, owner 12-09): a new object on every
  // render rebuilt them on every highlight move (`row=`), so it is held like `view` and `report`.
  it('keeps the same Season figure object while only the highlighted row moves', async () => {
    seen.length = 0
    render(
      <MemoryRouter initialEntries={['/aid/requests?posted=1&row=req1']}>
        <FigureProbe />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Next row' }))
    expect(seen.length).toBeGreaterThan(1)
    expect(seen[0]).toEqual({ measure: 'posted', round: 1 })
    expect(new Set(seen).size).toBe(1)
  })

  // The Checklist chips' `?tick=` is retired (#3000): nothing reads it, so an old link's stays out
  // of the address bar from the first filter change rather than riding along as clutter.
  it('drops a retired ?tick= with the next write, and keeps the rest', async () => {
    render(
      <MemoryRouter initialEntries={['/aid/requests?tick=accepted&program=Summer']}>
        <Probe />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Round 2' }))
    const search = new URLSearchParams(screen.getByLabelText('search').textContent)
    expect(search.get('tick')).toBeNull()
    expect(search.get('program')).toBe('Summer')
    expect(search.get('round')).toBe('2')
  })

  // The counting filter's `?counted=` is retired too (R10, owner 10-07): an old Season link's goes
  // with the first filter change, as `tick=` does.
  it('drops a retired ?counted= with the next write, and keeps the rest', async () => {
    render(
      <MemoryRouter initialEntries={['/aid/requests?posted=1&counted=1&program=Summer']}>
        <Probe />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Round 2' }))
    const search = new URLSearchParams(screen.getByLabelText('search').textContent)
    expect(search.get('counted')).toBeNull()
    expect(search.get('posted')).toBe('1')
    expect(search.get('program')).toBe('Summer')
  })
})
