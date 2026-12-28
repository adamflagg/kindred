/**
 * RankList: places (or anything counted) ranked, one line each, the bar lying behind the name (owner, 2026-12-26,
 * look review 4 question 5a, "The list says it").
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { RankList } from './RankList'

const ROWS = [
  { name: 'Riverside, CA', count: 1350, percentage: 58.34 },
  { name: 'Hillcrest, OR', count: 10, percentage: 0.5 },
]

const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement
const bar = (name: string) => row(name).querySelector('[data-rank-bar]') as HTMLElement

describe('RankList', () => {
  it('draws one row a name, in the order given, with its count and share in the app’s formats', () => {
    render(<RankList label="Cities" rows={ROWS} tone="blue" empty="No cities." />)
    const items = within(screen.getByRole('list', { name: 'Cities' })).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      'Riverside, CA1,35058.3%',
      'Hillcrest, OR100.5%',
    ])
  })

  it('leaves the share out, and its room with it, for a list that has none', () => {
    render(
      <RankList
        label="Impossible by reason"
        rows={[{ name: 'Different sessions', count: 3 }]}
        tone="amber"
        empty="None."
      />
    )
    expect(row('Different sessions')).toHaveTextContent(/^Different sessions3$/)
    expect(bar('Different sessions').parentElement).toHaveClass('right-12')
  })

  it('draws each bar against the largest count', () => {
    render(
      <RankList
        label="Cities"
        rows={[
          { name: 'Riverside, CA', count: 40, percentage: 40 },
          { name: 'Hillcrest, OR', count: 10, percentage: 10 },
        ]}
        tone="blue"
        empty="No cities."
      />
    )
    expect(bar('Riverside, CA').style.width).toBe('100%')
    expect(bar('Hillcrest, OR').style.width).toBe('25%')
  })

  it('draws empty bars, never a broken one, when every count is 0', () => {
    render(
      <RankList
        label="Cities"
        rows={[{ name: 'Riverside, CA', count: 0, percentage: 0 }]}
        tone="blue"
        empty="No cities."
      />
    )
    expect(bar('Riverside, CA').style.width).toBe('0%')
  })

  it('reports the row that was pressed', async () => {
    const onPick = vi.fn()
    render(<RankList label="Cities" rows={ROWS} tone="blue" empty="No cities." onPick={onPick} />)
    await userEvent.click(screen.getByRole('button', { name: /Hillcrest, OR/ }))
    expect(onPick).toHaveBeenCalledExactlyOnceWith('Hillcrest, OR')
  })

  it('is not pressable where nothing opens', () => {
    render(<RankList label="Regions" rows={ROWS} tone="violet" empty="No regions." />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('rings the picked row alone', () => {
    render(
      <RankList
        label="Cities"
        rows={ROWS}
        tone="blue"
        empty="No cities."
        onPick={vi.fn()}
        selected="Hillcrest, OR"
      />
    )
    expect(screen.getByRole('button', { name: /Hillcrest, OR/ })).toHaveClass('ring-2')
    expect(screen.getByRole('button', { name: /Riverside, CA/ })).not.toHaveClass('ring-2')
  })

  it('wraps a long name instead of cutting it', () => {
    const long = 'The Riverside and Hillcrest Community Elementary School of Arts and Sciences'
    render(
      <RankList
        label="Schools"
        rows={[{ name: long, count: 3, percentage: 1 }]}
        tone="emerald"
        empty="No schools."
      />
    )
    expect(screen.getByText(long)).not.toHaveClass('truncate')
    expect(screen.getByText(long)).toHaveClass('break-words')
  })

  it('says there is none, and draws no list, with no rows', () => {
    render(<RankList label="Synagogues" rows={[]} tone="amber" empty="No synagogues for 2026." />)
    expect(screen.getByText('No synagogues for 2026.')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })
})
