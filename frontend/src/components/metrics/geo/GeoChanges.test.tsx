/**
 * GeoChanges: Geographic with two seasons, drawn from the middle (owner, 2026-12-26, look review 4 question 5a-2). One
 * switch picks the kind of place, one the order, and Copy and Download CSV take the whole list with both years.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GeoChanges, type GeoChangesProps } from './GeoChanges'

const downloads = vi.hoisted(() => vi.fn())
vi.mock('../../../utils/csvExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/csvExport')>()),
  downloadCsv: downloads,
}))

const places = (counts: Record<string, number>) =>
  Object.entries(counts).map(([name, count]) => ({ name, count, percentage: 1 }))
const NONE = { city: [], school: [], synagogue: [], region: [] }
const NOW = {
  ...NONE,
  city: places({
    'Riverside, CA': 20,
    'Springfield, IL': 12,
    'Oak Valley, WA': 4,
    'Boston, MA': 3,
  }),
  region: places({ 'East Bay': 9 }),
}
const THEN = {
  ...NONE,
  city: places({ 'Riverside, CA': 26, 'Hillcrest, OR': 9, 'Springfield, IL': 9, 'Boston, MA': 3 }),
  school: places({ 'Oak Valley Elementary': 2 }),
  region: places({ 'East Bay': 12 }),
}

const onPick = vi.fn()
const onCategory = vi.fn()
const show = (over: Partial<GeoChangesProps> = {}) =>
  render(
    <GeoChanges
      now={NOW}
      before={THEN}
      year={2027}
      compareYear={2026}
      category="city"
      onCategory={onCategory}
      selectedItem={null}
      onPick={onPick}
      {...over}
    />
  )
const names = (side: 'Fewer' | 'More') =>
  within(screen.getByRole('list', { name: side }))
    .getAllByRole('listitem')
    .map((li) => /[A-Z][a-z]+( [A-Z][a-z]+)?, [A-Z]{2}/.exec(li.textContent)?.[0])
const order = (label: string) =>
  userEvent.click(
    within(screen.getByRole('group', { name: 'Order' })).getByRole('button', { name: label })
  )

beforeEach(() => vi.clearAllMocks())

describe('GeoChanges', () => {
  it('counts on the switch every place either season has', async () => {
    show()
    const kinds = within(screen.getByRole('group', { name: 'Ranking' })).getAllByRole('button')
    expect(kinds.map((b) => b.textContent)).toEqual([
      'Cities 5',
      'Schools 1',
      'Synagogues 0',
      'Regions 1',
    ])
    await userEvent.click(kinds[1] as HTMLElement)
    expect(onCategory).toHaveBeenCalledExactlyOnceWith('school')
  })

  it('puts the largest change first, and reorders by either year or by name', async () => {
    show()
    expect(names('Fewer')).toEqual(['Hillcrest, OR', 'Riverside, CA'])
    expect(names('More')).toEqual(['Oak Valley, WA', 'Springfield, IL'])
    await order('2027')
    expect(names('Fewer')).toEqual(['Riverside, CA', 'Hillcrest, OR'])
    expect(names('More')).toEqual(['Springfield, IL', 'Oak Valley, WA'])
    await order('2026')
    expect(names('Fewer')).toEqual(['Riverside, CA', 'Hillcrest, OR'])
    await order('Name')
    expect(names('Fewer')).toEqual(['Hillcrest, OR', 'Riverside, CA'])
    expect(names('More')).toEqual(['Oak Valley, WA', 'Springfield, IL'])
  })

  it('breaks a tie by the larger place, then by name', () => {
    show({
      now: { ...NONE, city: places({ 'Boston, MA': 1, 'Albany, NY': 1, 'Davis, CA': 30 }) },
      before: { ...NONE, city: places({ 'Boston, MA': 3, 'Albany, NY': 3, 'Davis, CA': 32 }) },
    })
    expect(names('Fewer')).toEqual(['Davis, CA', 'Albany, NY', 'Boston, MA'])
  })

  it('hands on the place that was pressed with both of its counts', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: /Hillcrest, OR/ }))
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: 'Hillcrest, OR', then: 9, now: 0 })
  })

  it('opens nothing for a region, and never rings one for a city of the same name', () => {
    show({ category: 'region', selectedItem: 'East Bay' })
    expect(screen.queryByRole('button', { name: /East Bay/ })).toBeNull()
    expect(document.querySelector('.ring-primary')).toBeNull()
  })

  it('downloads the whole list in the order on screen, with both years', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    const [csv, file] = downloads.mock.calls[0] as [string, string]
    expect(csv.trim().split(/\r?\n/)).toEqual([
      'City,2027,2026,Change',
      '"Hillcrest, OR",0,9,-9',
      '"Riverside, CA",20,26,-6',
      '"Oak Valley, WA",4,0,4',
      '"Springfield, IL",12,9,3',
      '"Boston, MA",3,3,0',
    ])
    expect(file).toMatch(/^2027-cities-/)
  })

  it('says a kind neither season has any of, with nothing to order or download', () => {
    show({ category: 'synagogue' })
    expect(screen.getByText('No synagogues on file for 2027 or 2026.')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Order' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Download CSV' })).toBeNull()
  })

  it('opens each kind short again', async () => {
    const long = (word: string) =>
      places(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${word} ${String(i)}`, 2])))
    const all = { ...NONE, city: long('City'), school: long('School') }
    const props = { now: all, before: NONE }
    const { rerender } = show(props)
    await userEvent.click(screen.getByRole('button', { name: /^Show all/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(30)
    rerender(
      <GeoChanges
        {...props}
        year={2027}
        compareYear={2026}
        category="school"
        onCategory={onCategory}
        selectedItem={null}
        onPick={onPick}
      />
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(14)
  })

  it.each(['Largest change', '2027', '2026', 'Name'])(
    'ends the list on "Other answers" in the order %s',
    async (label) => {
      show({
        category: 'synagogue',
        now: { ...NONE, synagogue: places({ 'Other answers': 9, 'Temple Oak': 2 }) },
        before: { ...NONE, synagogue: places({ 'Other answers': 1, 'Temple Oak': 1 }) },
      })
      await order(label)
      await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
      const [csv] = downloads.mock.calls[0] as [string]
      expect(csv.trim().split(/\r?\n/).slice(1)).toEqual([
        'Temple Oak,2,1,1',
        'Other answers,9,1,8',
      ])
    }
  )
})
