import { createRef } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Checkbox, ColorSwatchRadio, Radio, RowTick } from './Checkbox'

/** The owner's pick of 2026-12-31: the browser's own box in camp green, 14px, dark in dark mode. */
const BOX = [
  'accent-primary',
  'size-3.5',
  'flex-none',
  'cursor-pointer',
  'disabled:cursor-not-allowed',
  '[color-scheme:light]',
  'dark:[color-scheme:dark]',
]

describe('Checkbox', () => {
  it("is the browser's own box in camp green, and paints nothing over it", () => {
    render(<Checkbox readOnly />)
    const box = screen.getByRole('checkbox')
    expect(box).toHaveClass(...BOX)
    expect(box.className).not.toMatch(/appearance-|\bborder|rounded|\bbg-|ring/)
  })

  it('appends the placement after the box', () => {
    render(<Checkbox className="mt-0.5" readOnly />)
    expect(screen.getByRole('checkbox').className).toMatch(/ mt-0\.5$/)
  })

  it('changed adds the amber outline', () => {
    render(<Checkbox changed readOnly />)
    const cls = screen.getByRole('checkbox').className
    expect(cls).toContain('outline-amber-500')
    expect(cls).toContain('dark:outline-amber-400')
    expect(cls).toContain('outline-2 outline-offset-1')
  })

  it('forwards ref so a caller can set indeterminate', () => {
    const ref = createRef<HTMLInputElement>()
    render(<Checkbox ref={ref} readOnly />)
    expect(ref.current).toBe(screen.getByRole('checkbox'))
    ref.current!.indeterminate = true
    expect(ref.current!.indeterminate).toBe(true)
  })

  it('passes input props through', () => {
    const onChange = vi.fn()
    render(<Checkbox aria-label="Pick" checked={false} disabled={false} onChange={onChange} />)
    const box = screen.getByRole('checkbox', { name: 'Pick' })
    fireEvent.click(box)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})

describe('Radio', () => {
  it('is the same box as a check box', () => {
    render(<Radio readOnly />)
    expect(screen.getByRole('radio')).toHaveClass(...BOX)
  })

  it('hidden keeps it off the screen for a label that draws the choice itself', () => {
    render(<Radio look="hidden" readOnly />)
    expect(screen.getByRole('radio').className).toBe('sr-only')
  })

  it('appends the placement', () => {
    render(<Radio className="mt-[3px]" readOnly />)
    expect(screen.getByRole('radio').className).toMatch(/ mt-\[3px\]$/)
  })
})

describe('ColorSwatchRadio', () => {
  it.each([
    ['md', 'h-6 w-6'],
    ['sm', 'h-5 w-5'],
  ] as const)('%s keeps the sr-only radio, the swatch size and the name', (size, dims) => {
    const onSelect = vi.fn()
    const { container } = render(
      <ColorSwatchRadio
        name="g"
        color="#4f46e5"
        label="Indigo"
        checked={false}
        onSelect={onSelect}
        size={size}
      />
    )
    const radio = screen.getByRole('radio', { name: 'Indigo' })
    expect(radio.className).toBe('sr-only')
    const swatch = container.querySelector('span[aria-hidden="true"]') as HTMLElement
    expect(swatch.className).toBe(`block ${dims} rounded-full transition-all`)
    expect(swatch.style.backgroundColor).not.toBe('')
    fireEvent.click(radio)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('adds the ring when checked', () => {
    const { container } = render(
      <ColorSwatchRadio
        name="g"
        color="#4f46e5"
        label="Indigo"
        checked
        onSelect={() => undefined}
        size="md"
      />
    )
    const swatch = container.querySelector('span[aria-hidden="true"]') as HTMLElement
    expect(swatch.className).toContain('ring-2 ring-offset-2')
    expect(swatch.className).toContain('scale-110')
    expect(container.querySelector('label')?.className).toBe('cursor-pointer')
  })
})

describe('Tick, the box of a row that is ticked by clicking the row', () => {
  const box = () => screen.getByTestId<HTMLInputElement>('tick')

  it('is the same box as Checkbox, and leaves the click to its row', () => {
    render(<RowTick on />)
    expect(box()).toHaveClass(...BOX, 'pointer-events-none')
    expect(box()).toHaveAttribute('tabindex', '-1')
  })

  it('shows ticked, part of what the row covers, or empty', () => {
    const { rerender } = render(<RowTick on />)
    expect([box().checked, box().indeterminate]).toEqual([true, false])
    rerender(<RowTick on={false} part />)
    expect([box().checked, box().indeterminate]).toEqual([false, true])
    rerender(<RowTick on={false} />)
    expect([box().checked, box().indeterminate]).toEqual([false, false])
  })
})
