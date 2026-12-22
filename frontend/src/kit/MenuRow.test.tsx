import { fireEvent, render, screen } from '@testing-library/react'
import { Copy } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { MenuRow } from './MenuRow'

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
})
