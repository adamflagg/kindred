import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Toggle } from './Toggle'

const BASE =
  'focus:ring-forest-500 dark:focus:ring-offset-card relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:ring-2 focus:ring-offset-2 focus:outline-none'
const KNOB = 'inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform'

describe('Toggle', () => {
  it('draws the track and knob for on, off and disabled, with role switch and aria-checked', () => {
    const { rerender } = render(<Toggle checked onToggle={() => {}} />)
    let sw = screen.getByRole('switch')
    expect(sw.className).toBe(`${BASE} bg-forest-600 dark:bg-forest-500 `)
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(sw.firstElementChild?.className).toBe(`${KNOB} translate-x-6`)
    rerender(<Toggle checked={false} onToggle={() => {}} />)
    sw = screen.getByRole('switch')
    expect(sw.className).toBe(`${BASE} bg-stone-300 dark:bg-stone-600 `)
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(sw.firstElementChild?.className).toBe(`${KNOB} translate-x-1`)
    rerender(<Toggle checked={false} disabled onToggle={() => {}} />)
    sw = screen.getByRole('switch')
    expect(sw.className).toBe(
      `${BASE} bg-stone-300 dark:bg-stone-600 cursor-not-allowed opacity-50`
    )
    expect(sw.hasAttribute('type')).toBe(false)
  })

  it('calls onToggle on click, but not while disabled', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<Toggle checked onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('switch'))
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(<Toggle checked disabled onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('switch'))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })
})
