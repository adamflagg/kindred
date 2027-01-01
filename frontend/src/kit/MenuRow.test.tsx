import { fireEvent, render, screen } from '@testing-library/react'
import { Copy } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { MenuRow } from './MenuRow'
import { menuItemClass } from './menuStyles'

describe('MenuRow', () => {
  it('is a button that says what it does and why', () => {
    const onClick = vi.fn()
    render(<MenuRow icon={Copy} label="Mark duplicate" detail="A second copy." onClick={onClick} />)
    const row = screen.getByRole('menuitem', { name: /Mark duplicate/ })
    expect(row).toHaveTextContent('Mark duplicateA second copy.')
    expect(screen.queryByTestId('menu-row-on')).toBeNull()
    fireEvent.click(row)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('ticks what is already so, and is off while disabled', () => {
    render(<MenuRow icon={Copy} label="A" detail="B" on disabled onClick={vi.fn()} />)
    expect(screen.getByTestId('menu-row-on')).toBeInTheDocument()
    expect(screen.getByRole('menuitem')).toBeDisabled()
  })
  it('is the row of every menu: 7px above and below, 14px words, 16px icon', () => {
    render(<MenuRow icon={Copy} label="A" detail="B" on onClick={vi.fn()} />)
    const row = screen.getByRole('menuitem')
    for (const c of menuItemClass('item').split(' ')) expect(row).toHaveClass(c)
    for (const icon of row.querySelectorAll('svg')) expect(icon).toHaveClass('h-4', 'w-4')
  })

  it('outside a menu box it is a plain button', () => {
    render(<MenuRow icon={Copy} label="A" detail="B" button onClick={vi.fn()} />)
    expect(screen.queryByRole('menuitem')).toBeNull()
    expect(screen.getByRole('button')).not.toHaveAttribute('role')
  })
})
