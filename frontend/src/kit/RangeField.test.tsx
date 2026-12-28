import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RangeField } from './RangeField'

function setup() {
  const onInput = vi.fn()
  const onCommit = vi.fn()
  const { container } = render(
    <RangeField
      value={30}
      min={0}
      max={100}
      step={5}
      readout="30%"
      onInput={onInput}
      onCommit={onCommit}
    />
  )
  return { onInput, onCommit, container, slider: screen.getByRole('slider') }
}

describe('RangeField', () => {
  it("draws today's slider and readout", () => {
    const { container, slider } = setup()
    expect(container.firstElementChild?.className).toBe('flex w-36 items-center gap-3 sm:w-48')
    expect(slider.className).toBe(
      'accent-forest-600 dark:accent-forest-400 h-2 flex-1 cursor-pointer appearance-none rounded-full bg-stone-200 dark:bg-stone-700'
    )
    expect(slider.getAttribute('min')).toBe('0')
    expect(slider.getAttribute('max')).toBe('100')
    expect(slider.getAttribute('step')).toBe('5')
    expect((slider as HTMLInputElement).value).toBe('30')
    const readout = screen.getByText('30%')
    expect(readout.tagName).toBe('SPAN')
    expect(readout.className).toBe(
      'text-muted-foreground w-14 text-right font-mono text-xs tabular-nums sm:w-16 sm:text-sm'
    )
  })

  it('reports input as a number', () => {
    const { onInput, slider } = setup()
    fireEvent.change(slider, { target: { value: '45' } })
    expect(onInput).toHaveBeenCalledWith(45)
  })

  it('commits on mouse up and on touch end', () => {
    const { onCommit, slider } = setup()
    fireEvent.mouseUp(slider)
    expect(onCommit).toHaveBeenCalledTimes(1)
    fireEvent.touchEnd(slider)
    expect(onCommit).toHaveBeenCalledTimes(2)
  })

  it('commits when an arrow key is let go, and when the slider is left with the key still down', () => {
    const { onCommit, slider } = setup()
    fireEvent.keyUp(slider, { key: 'ArrowRight' })
    expect(onCommit).toHaveBeenCalledTimes(1)
    fireEvent.blur(slider)
    expect(onCommit).toHaveBeenCalledTimes(2)
  })
})
