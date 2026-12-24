/** The banded table: grouped headings, a green band per section, cells that run over several columns, joined lines. */
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { BandTable, type BandColumn, type BandSection } from './BandTable'
import { KIT_BAND } from './kitStyles'

const COLUMNS: readonly BandColumn[] = [
  { key: 'season', head: 'Season', width: 100 },
  { key: 'camper', head: 'Camper', width: 200 },
  { key: 'price', head: 'Price', width: 50, num: true, rule: true },
  { key: 'r1', head: 'Round 1', width: 50, num: true, rule: true, group: 'Camp aid' },
  { key: 'total', head: 'Total', width: 100, num: true, title: 'All rounds' },
]
const SECTIONS: readonly BandSection[] = [
  {
    key: 'one',
    band: 'At Camp',
    rows: [
      {
        key: 'a',
        joined: true,
        cells: [
          { content: '2027' },
          { content: '2 campers', strong: true },
          { content: '$900', strong: true },
          { content: 'nothing posted yet', span: 2, words: true },
        ],
      },
      { key: 'b', cells: [{ content: '' }, { content: 'A note.', span: 4, note: true }] },
    ],
  },
  { key: 'two', band: 'Family Camp', rows: [{ key: 'c', cells: [{ content: '2027' }] }] },
]

function draw() {
  render(<BandTable label="Seasons" columns={COLUMNS} sections={SECTIONS} minWidth={600} />)
  return screen.getByRole('table', { name: 'Seasons' })
}

describe('BandTable', () => {
  it('sizes its columns as shares of the card, and scrolls inside it below its least width', () => {
    const table = draw()
    expect([...table.querySelectorAll('col')].map((c) => c.style.width)).toEqual([
      '20%',
      '40%',
      '10%',
      '10%',
      '20%',
    ])
    expect(table).toHaveStyle({ minWidth: '600px' })
    expect(table.parentElement).toHaveClass('overflow-x-auto')
  })

  it('heads each group over its own columns, and leaves the others blank', () => {
    const [groups, heads] = [...draw().querySelectorAll('thead tr')]
    const cells = [...groups!.querySelectorAll('th')].map((th) => [th.textContent, th.colSpan])
    expect(cells).toEqual([
      ['', 2],
      ['', 1],
      ['Camp aid', 2],
    ])
    expect(within(heads as HTMLElement).getByText('Total')).toHaveAttribute('title', 'All rounds')
  })

  it('draws no heading row for groups when no column has one', () => {
    render(
      <BandTable label="Plain" columns={COLUMNS.slice(0, 2)} sections={SECTIONS} minWidth={300} />
    )
    expect(screen.getByRole('table', { name: 'Plain' }).querySelectorAll('thead tr')).toHaveLength(
      1
    )
  })

  it('names each section on one green band across the table', () => {
    draw()
    const band = screen.getByRole('cell', { name: 'Family Camp' })
    expect(band).toHaveAttribute('colspan', '5')
    expect(band).toHaveClass(...KIT_BAND.split(' '))
  })

  it('takes each cell its alignment and rule from the column it starts on', () => {
    draw()
    expect(screen.getByRole('cell', { name: '$900' })).toHaveClass(
      'text-right',
      'border-l',
      'font-semibold'
    )
    expect(screen.getByRole('cell', { name: '2 campers' })).not.toHaveClass('text-right')
    const words = screen.getByRole('cell', { name: 'nothing posted yet' })
    expect(words).toHaveAttribute('colspan', '2')
    expect(words).toHaveClass('text-center', 'text-muted-foreground', 'border-l')
  })

  it('draws no line under a joined row, so it reads as one with the row below', () => {
    draw()
    expect(screen.getByRole('cell', { name: '$900' })).not.toHaveClass('border-b')
    const note = screen.getByRole('cell', { name: 'A note.' })
    expect(note).toHaveClass('border-b', 'whitespace-normal')
  })
})
