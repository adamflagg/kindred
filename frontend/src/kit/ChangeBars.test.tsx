/**
 * ChangeBars: what changed between two seasons, drawn from a middle line, losses to the left and gains to the right
 * (owner, 2026-12-26, look review 4 question 5a-2, "Drawn from the middle").
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ChangeBars, type ChangeRow } from './ChangeBars'

const row = (name: string, then: number, now: number): ChangeRow => ({ name, then, now })
const ROWS = [
  row('Riverside, CA', 1250, 1000),
  row('Hillcrest, OR', 5, 0),
  row('Springfield, IL', 9, 15),
  row('Oak Valley, WA', 0, 4),
  row('Fremont, NE', 3, 3),
]
const city = { one: 'city', many: 'cities' }

const show = (rows: readonly ChangeRow[], over: Partial<Parameters<typeof ChangeBars>[0]> = {}) =>
  render(<ChangeBars rows={rows} noun={city} empty="No cities on file." {...over} />)
const side = (name: 'Fewer' | 'More') => screen.getByRole('list', { name })
const texts = (name: 'Fewer' | 'More') =>
  within(side(name))
    .getAllByRole('listitem')
    .map((li) => li.textContent)
const bar = (name: string) =>
  screen.getByText(name).closest('li')?.querySelector('[data-change-bar]') as HTMLElement
const many = (n: number, then: number, now: number, word: string) =>
  Array.from({ length: n }, (_, i) => row(`${word} ${String(i + 1)}`, then, now))

describe('ChangeBars', () => {
  it('puts losses left and gains right, each with both counts and the change, in the order given', () => {
    show(ROWS)
    expect(texts('Fewer')).toEqual(['Riverside, CA1,250 to 1,000−250', 'Hillcrest, ORGone5 to 0−5'])
    expect(texts('More')).toEqual(['+69 to 15Springfield, IL', '+40 to 4NewOak Valley, WA'])
  })

  it('says the total over each side and how many places it adds up', () => {
    show(ROWS)
    expect(screen.getByText('Fewer from 2 cities').parentElement).toHaveTextContent('−255')
    expect(screen.getByText('More from 2 cities').parentElement).toHaveTextContent('+10')
  })

  it('counts one place as one', () => {
    show([row('Riverside, CA', 4, 2), row('Hillcrest, OR', 2, 4)])
    expect(screen.getByText('Fewer from 1 city')).toBeInTheDocument()
    expect(screen.getByText('More from 1 city')).toBeInTheDocument()
  })

  it('draws every bar against the largest change on either side', () => {
    show([row('Riverside, CA', 40, 0), row('Hillcrest, OR', 0, 10)])
    expect(bar('Riverside, CA').style.getPropertyValue('--share')).toBe('1')
    expect(bar('Hillcrest, OR').style.getPropertyValue('--share')).toBe('0.25')
  })

  it('says so on a side that has nothing', () => {
    const { unmount } = show([row('Riverside, CA', 2, 5)])
    expect(screen.getByText('No city has fewer')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Fewer' })).toBeNull()
    unmount()
    show([row('Riverside, CA', 5, 2)])
    expect(screen.getByText('No city has more')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'More' })).toBeNull()
  })

  it('names the places that did not change in one line under the bars, with their count', () => {
    show([...ROWS, row('Boston, MA', 2, 2)])
    expect(screen.getByText('No change in 2:').parentElement).toHaveTextContent(
      'No change in 2: Fremont, NE 3, Boston, MA 2'
    )
  })

  it('draws no sides when nothing changed at all', () => {
    show([row('Fremont, NE', 3, 3), row('Boston, MA', 2, 2)])
    expect(screen.getByText('No change in any city:').parentElement).toHaveTextContent(
      'No change in any city: Fremont, NE 3, Boston, MA 2'
    )
    expect(screen.queryByText(/fewer|more/i)).toBeNull()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('says its own words with no places at all', () => {
    show([])
    expect(screen.getByText('No cities on file.')).toBeInTheDocument()
    expect(screen.queryByText(/No change/)).toBeNull()
  })

  it('opens at 14 a side, and Show all draws the rest of both', async () => {
    show([...many(20, 3, 1, 'Down'), ...many(15, 1, 3, 'Up')])
    expect(texts('Fewer')).toHaveLength(14)
    expect(texts('More')).toHaveLength(14)
    // The totals are the whole list's, whatever is drawn
    expect(screen.getByText('Fewer from 20 cities').parentElement).toHaveTextContent('−40')
    await userEvent.click(
      screen.getByRole('button', { name: 'Show all: 20 with fewer, 15 with more' })
    )
    expect(texts('Fewer')).toHaveLength(20)
    expect(texts('More')).toHaveLength(15)
    await userEvent.click(screen.getByRole('button', { name: 'Show the first 14 on each side' }))
    expect(texts('Fewer')).toHaveLength(14)
  })

  it('names only the side that has any when it shows all or fewer', async () => {
    show(many(20, 1, 3, 'Up'))
    await userEvent.click(screen.getByRole('button', { name: 'Show all 20' }))
    expect(texts('More')).toHaveLength(20)
    expect(screen.getByRole('button', { name: 'Show the first 14' })).toBeInTheDocument()
  })

  it('has nothing to show more of at 14 a side', () => {
    show([...many(14, 3, 1, 'Down'), ...many(14, 1, 3, 'Up')])
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull()
  })

  it('names the first 20 that did not change, and the rest on a press', async () => {
    show([row('Riverside, CA', 2, 5), ...many(1200, 1, 1, 'Same')])
    const line = screen.getByText('No change in 1,200:').parentElement as HTMLElement
    expect(line).toHaveTextContent(/Same 20 1, and 1,180 more$/)
    await userEvent.click(within(line).getByRole('button', { name: 'and 1,180 more' }))
    expect(line).toHaveTextContent(/Same 1200 1 Show the first 20$/)
    await userEvent.click(within(line).getByRole('button', { name: 'Show the first 20' }))
    expect(line).toHaveTextContent(/and 1,180 more$/)
  })

  it('reports the place that was pressed, on a side or in the line, and rings the picked one', async () => {
    const onPick = vi.fn()
    show(ROWS, { onPick, selected: 'Hillcrest, OR' })
    await userEvent.click(screen.getByRole('button', { name: /Hillcrest, OR/ }))
    await userEvent.click(screen.getByRole('button', { name: /Springfield, IL/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Fremont, NE' }))
    expect(onPick.mock.calls).toEqual([[ROWS[1]], [ROWS[2]], [ROWS[4]]])
    expect(screen.getByRole('button', { name: /Hillcrest, OR/ }).className).toContain(
      'ring-primary'
    )
    expect(screen.getByRole('button', { name: /Springfield, IL/ }).className).not.toContain(
      'ring-primary'
    )
  })

  it('rings the picked place in the line of those that did not change too', () => {
    show([...ROWS, row('Boston, MA', 2, 2)], { onPick: vi.fn(), selected: 'Fremont, NE' })
    const ring = (name: string) => screen.getByRole('button', { name }).className
    expect(ring('Fremont, NE')).toContain('ring-primary')
    expect(ring('Boston, MA')).not.toContain('ring-primary')
  })

  it('says on paper that it is the first 14, in place of the button nobody can press there', async () => {
    show([...many(20, 3, 1, 'Down'), ...many(15, 1, 3, 'Up'), ...many(30, 1, 1, 'Same')])
    expect(screen.getByText('The first 14 on each side')).toHaveClass('hidden', 'print:block')
    const all = screen.getByRole('button', { name: /^Show all/ })
    expect(all.closest('[data-app-chrome]')).not.toBeNull()
    await userEvent.click(all)
    expect(screen.queryByText('The first 14 on each side')).toBeNull()
    // "and 10 more" is true on paper too; the way back is not
    const more = screen.getByRole('button', { name: 'and 10 more' })
    expect(more.closest('[data-app-chrome]')).toBeNull()
    await userEvent.click(more)
    expect(
      screen.getByRole('button', { name: 'Show the first 20' }).closest('[data-app-chrome]')
    ).not.toBeNull()
  })

  it('has no buttons without onPick', () => {
    show(ROWS)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Fremont, NE')).toBeInTheDocument()
  })

  it('wraps a long name, never cuts it', () => {
    show([row('The Very Long Named Riverside and Hillcrest Community Day School', 5, 1)])
    const name = screen.getByText(/The Very Long Named/)
    expect(name.className).toContain('break-words')
    expect(name.className).not.toContain('truncate')
  })
})
