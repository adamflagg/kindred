/**
 * GeoRanking: the ranking beside the map, the counts on the switch over it (owner, 2026-12-26, look review 4
 * question 5a, "The list says it").
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { downloadCsv } from '../../../utils/csvExport'
import { GeoRanking } from './GeoRanking'
import type { GeoCategoryExtended } from './geoCategory'

vi.mock('../../../utils/csvExport', async (orig) => ({
  ...(await orig<typeof import('../../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))

const DATA = {
  city: [
    { name: 'Riverside, CA', count: 25, percentage: 62.54 },
    { name: 'Hillcrest, OR', count: 15, percentage: 37.46 },
  ],
  school: [{ name: 'Oak Valley Elementary', count: 7, percentage: 17.5 }],
  synagogue: [],
  region: [{ name: 'East Bay', count: 25, percentage: 62.5 }],
}

const base = {
  data: DATA,
  year: 2026,
  category: 'city' as GeoCategoryExtended,
  onCategory: vi.fn(),
  selectedItem: null,
  onItemClick: vi.fn(),
  onDrilldown: vi.fn(),
  mapHeight: 600,
}

const names = () => screen.getAllByRole('listitem').map((li) => li.textContent)

beforeEach(() => vi.clearAllMocks())

describe('GeoRanking', () => {
  it('counts every category on the switch, an empty one included', () => {
    render(<GeoRanking {...base} />)
    const choices = within(screen.getByRole('group', { name: 'Ranking' })).getAllByRole('button')
    expect(choices.map((b) => b.textContent)).toEqual([
      'Cities 2',
      'Schools 1',
      'Synagogues 0',
      'Regions 1',
    ])
    expect(choices[0]).toHaveAttribute('aria-pressed', 'true')
  })

  it('writes a count over a thousand with its comma', () => {
    const many = Array.from({ length: 1350 }, (_, i) => ({
      name: `Town ${String(i)}`,
      count: 1,
      percentage: 0.1,
    }))
    render(<GeoRanking {...base} category="region" data={{ ...DATA, city: many }} />)
    expect(screen.getByRole('button', { name: 'Cities 1,350' })).toBeInTheDocument()
  })

  it('lists every place of the picked category', () => {
    render(<GeoRanking {...base} />)
    expect(names()).toEqual(['Riverside, CA2562.5%', 'Hillcrest, OR1537.5%'])
  })

  it('asks for the category pressed on the switch', async () => {
    render(<GeoRanking {...base} />)
    await userEvent.click(screen.getByRole('button', { name: 'Schools 1' }))
    expect(base.onCategory).toHaveBeenCalledExactlyOnceWith('school')
  })

  it('starts another kind at its top, not where the last list was scrolled to', () => {
    const box = () => screen.getByRole('list').parentElement as HTMLElement
    const { rerender } = render(<GeoRanking {...base} />)
    box().scrollTop = 400
    rerender(<GeoRanking {...base} selectedItem="Hillcrest, OR" />)
    expect(box().scrollTop).toBe(400)
    rerender(<GeoRanking {...base} category="school" />)
    expect(box().scrollTop).toBe(0)
  })

  it('beside the map is exactly as tall as it, whatever the list, so the files end on its bottom edge', () => {
    for (const category of ['city', 'region'] as const) {
      const view = render(<GeoRanking {...base} category={category} mapHeight={480} />)
      const column = view.container.firstElementChild as HTMLElement
      expect(column.style.getPropertyValue('--map-height')).toBe('480px')
      expect(column).toHaveClass('flex', 'flex-col', 'lg:h-(--map-height)')
      // The list takes the room between the switch and the files, and scrolls in it
      const box = screen.getByRole('list').parentElement
      expect(box).toHaveClass('lg:flex-1', 'lg:max-h-none', 'min-h-0', 'overflow-y-auto')
      view.unmount()
    }
  })

  it('under the map, in a narrow window, and on paper is as tall as its list', () => {
    const { container } = render(<GeoRanking {...base} />)
    expect(container.firstElementChild).toHaveClass('lg:print:h-auto')
    expect(container.firstElementChild?.className).not.toMatch(/(^| )h-/)
    expect(screen.getByRole('list').parentElement).toHaveClass('max-h-[516px]')
  })

  it('opens the campers of a place, and marks it on the map', async () => {
    render(<GeoRanking {...base} category="school" />)
    await userEvent.click(screen.getByRole('button', { name: /Oak Valley Elementary/ }))
    expect(base.onItemClick).toHaveBeenCalledExactlyOnceWith('Oak Valley Elementary')
    expect(base.onDrilldown).toHaveBeenCalledExactlyOnceWith({
      type: 'school',
      value: 'Oak Valley Elementary',
      label: 'Oak Valley Elementary',
    })
  })

  it('opens nothing from a region, as before', () => {
    render(<GeoRanking {...base} category="region" />)
    expect(within(screen.getByRole('list')).queryByRole('button')).toBeNull()
  })

  it('never rings a region for a picked city of the same name', () => {
    const data = { ...DATA, region: [{ name: 'Marin', count: 25, percentage: 62.5 }] }
    render(<GeoRanking {...base} data={data} category="region" selectedItem="Marin" />)
    expect(screen.getByText('Marin').parentElement).not.toHaveClass('ring-2')
  })

  it('says a category has none, with no file to take', () => {
    render(<GeoRanking {...base} category="synagogue" />)
    expect(screen.getByText('No synagogues on file for 2026.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /CSV/ })).toBeNull()
  })

  it('downloads the picked list, whole, as plain numbers', async () => {
    render(<GeoRanking {...base} />)
    await userEvent.click(screen.getByRole('button', { name: /CSV/ }))
    const [content, filename] = vi.mocked(downloadCsv).mock.lastCall ?? []
    expect(filename).toMatch(/2026.*cities/i)
    expect(
      content
        ?.replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .slice(0, 3)
    ).toEqual(['City,Count,%', '"Riverside, CA",25,62.5', '"Hillcrest, OR",15,37.5'])
  })

  it('names the list on paper, where the switch is not printed', () => {
    render(<GeoRanking {...base} category="school" />)
    expect(screen.getByTestId('ranking-print-head')).toHaveTextContent('Schools (1)')
    expect(screen.getByTestId('ranking-print-head')).toHaveClass('hidden', 'print:block')
    expect(
      screen.getByRole('group', { name: 'Ranking' }).closest('[data-app-chrome]')
    ).not.toBeNull()
  })
})
