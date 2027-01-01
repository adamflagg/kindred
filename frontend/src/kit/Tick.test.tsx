import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TickCheck, TickMark } from './Tick'

const TICK =
  'inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground'
describe('TickCheck', () => {
  it("is the kit's one check box on a small line, with the muted aside", () => {
    const { container, rerender } = render(
      <TickCheck label="Posted" aside="Jun 15" checked disabled={false} onChange={() => {}} />
    )
    const box = screen.getByRole('checkbox')
    expect(box).toHaveClass('accent-primary', 'size-3.5')
    expect(box).toBeChecked()
    expect(container.querySelector('label')?.className).toBe(TICK)
    const aside = container.querySelector('.text-muted-foreground')
    expect(aside?.textContent).toBe(' Jun 15')
    rerender(<TickCheck label="Posted" checked={false} disabled onChange={() => {}} />)
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(container.querySelector('.text-muted-foreground')).toBeNull()
  })

  it('reports the new checked state', () => {
    const onChange = vi.fn()
    render(<TickCheck label="Posted" checked={false} disabled={false} onChange={onChange} />)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe('TickMark', () => {
  it('is the same box, but nothing can press or reach it', () => {
    const { rerender } = render(<TickMark on label="Accepted" aside="Jun 2" testId="tick-a" />)
    const root = screen.getByTestId('tick-a')
    expect(root.className).toBe(TICK)
    const box = root.querySelector('input')
    expect(box).toHaveClass('accent-primary', 'size-3.5')
    expect(box).toBeChecked()
    expect(box).toBeEnabled()
    expect(box?.closest('[inert]')).not.toBeNull()
    expect(root.textContent).toBe('Accepted Jun 2')
    rerender(<TickMark on={false} label="Accepted" testId="tick-a" />)
    expect(screen.getByTestId('tick-a').querySelector('input')).not.toBeChecked()
  })
})
