import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TickCheck, TickMark } from './Tick'

const TICK =
  'inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground'
const TICK_BOX =
  'inline-flex size-3.5 shrink-0 appearance-none items-center justify-center rounded-[3px] border-[1.5px] border-muted-foreground text-[11px] leading-none text-white checked:border-forest-700 checked:bg-forest-700 disabled:cursor-not-allowed disabled:border-muted-foreground/50 disabled:opacity-50 dark:checked:border-forest-400 dark:checked:bg-forest-500'
const TICK_BOX_ON = 'border-forest-700 bg-forest-700 dark:border-forest-400 dark:bg-forest-500'

describe('TickCheck', () => {
  it('renders the 14px forest box with a check overlay only when checked, and the muted aside', () => {
    const { container, rerender } = render(
      <TickCheck label="Posted" aside="Jun 15" checked disabled={false} onChange={() => {}} />
    )
    const box = screen.getByRole('checkbox')
    expect(box.className).toBe(TICK_BOX)
    expect(container.querySelector('label')?.className).toBe(TICK)
    expect(container.textContent).toContain('✓')
    const aside = container.querySelector('.text-muted-foreground')
    expect(aside?.textContent).toBe(' Jun 15')
    rerender(<TickCheck label="Posted" checked={false} disabled onChange={() => {}} />)
    expect(container.textContent).not.toContain('✓')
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
  it('renders no input, adds the ON classes when on, and carries the test id', () => {
    const { container, rerender } = render(
      <TickMark on label="Accepted" aside="Jun 2" testId="tick-a" />
    )
    expect(container.querySelector('input')).toBeNull()
    const root = screen.getByTestId('tick-a')
    expect(root.className).toBe(TICK)
    expect(root.firstElementChild?.className).toBe(`${TICK_BOX} ${TICK_BOX_ON}`)
    expect(root.firstElementChild?.textContent).toBe('✓')
    expect(root.querySelector('.text-muted-foreground')?.textContent).toBe(' Jun 2')
    rerender(<TickMark on={false} label="Accepted" testId="tick-a" />)
    const off = screen.getByTestId('tick-a')
    expect(off.firstElementChild?.className).toBe(`${TICK_BOX} `)
    expect(off.firstElementChild?.textContent).toBe('')
  })
})
