import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SeasonTable } from './SeasonTable'

const columns = ['That day', '2027 vs it']
const now = {
  id: '2027',
  name: '2027',
  date: 'Dec 26',
  color: 'green',
  strong: true,
  cells: ['412', ''],
}
const then = {
  id: '2026',
  name: '2026',
  date: 'Jan 3',
  color: 'blue',
  cells: ['380', <b key="d">+32</b>],
  pick: { label: '2026', onRemove: vi.fn() },
}

describe('SeasonTable', () => {
  it('is the key and the figures: a colour, a season with its date, and a cell a column', () => {
    render(
      <SeasonTable title="Day 53" caption="By that day" columns={columns} rows={[now, then]} />
    )
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Season',
      ...columns,
    ])
    const cells = screen
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((c) => c.textContent)
      )
    expect(cells).toEqual([
      ['2027Dec 26', '412', ''],
      ['2026Jan 3', '380', '+32'],
    ])
    expect(document.querySelectorAll('[data-season-key]')).toHaveLength(2)
  })

  it('takes a season off by its own box, and puts another on from the row under them', () => {
    const onAdd = vi.fn()
    render(
      <SeasonTable
        title="Day 53"
        columns={columns}
        rows={[now, then]}
        add={{ options: [{ label: '2025' }, { label: '2024', disabled: true }], onAdd }}
      />
    )
    fireEvent.click(screen.getByRole('checkbox', { name: '2026' }))
    expect(then.pick.onRemove).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('checkbox', { name: '2025' }))
    expect(onAdd).toHaveBeenCalledWith('2025')
    expect(screen.getByRole('checkbox', { name: '2024' })).toBeDisabled()
    // The season on screen is always there, so it has no box
    expect(screen.getAllByRole('checkbox')).toHaveLength(3)
  })

  it('leaves its boxes off the paper', () => {
    render(
      <SeasonTable
        title="Day 53"
        columns={columns}
        rows={[now, then]}
        add={{ options: [{ label: '2025' }], onAdd: vi.fn(), hint: 'One at a time' }}
      />
    )
    for (const box of screen.getAllByRole('checkbox'))
      expect(box.closest('[data-app-chrome]')).not.toBeNull()
    expect(screen.getByText('One at a time').closest('[data-app-chrome]')).not.toBeNull()
    expect(screen.getByText('2026').closest('[data-app-chrome]')).toBeNull()
  })

  it('has no Add row when every season is on', () => {
    render(
      <SeasonTable
        title="Day 53"
        columns={columns}
        rows={[now]}
        add={{ options: [], onAdd: vi.fn() }}
      />
    )
    expect(screen.queryByText('Add')).toBeNull()
  })
})
