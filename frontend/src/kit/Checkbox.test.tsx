import { createRef } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Checkbox, ColorSwatchRadio, Radio, type CheckboxLook, type RadioLook } from './Checkbox'

const CHECKBOX_STRINGS: Record<Exclude<CheckboxLook, 'native'>, string> = {
  accent: 'accent-primary',
  accentSm: 'accent-primary h-3.5 w-3.5 rounded',
  accentMd: 'accent-primary h-4 w-4 rounded',
  accent13: 'accent-primary h-[13px] w-[13px]',
  kitCheck:
    'accent-primary size-[13px] cursor-pointer align-middle disabled:cursor-not-allowed disabled:opacity-50',
  rounded: 'rounded',
  roundedLocked: 'rounded cursor-not-allowed',
  roundedGray: 'rounded border-gray-300',
  graphTree: 'text-primary focus:ring-ring h-4 w-4 rounded',
  graphLeaf: 'text-primary h-3.5 w-3.5 rounded',
  geoLayer: 'text-primary focus:ring-primary h-4 w-4 rounded border-gray-300',
  amber: 'rounded border-amber-400 text-amber-600 focus:ring-amber-500',
  process:
    'border-border text-primary focus:ring-primary/30 h-4 w-4 rounded focus:ring-offset-0 disabled:opacity-50',
  lodge: 'checkbox-lodge',
}

describe('Checkbox', () => {
  it.each(Object.entries(CHECKBOX_STRINGS))(
    'draws look %s with exactly its class string',
    (look, cls) => {
      render(<Checkbox look={look as CheckboxLook} readOnly />)
      expect(screen.getByRole('checkbox').className).toBe(cls)
    }
  )

  it('native draws no class attribute', () => {
    render(<Checkbox look="native" readOnly />)
    expect(screen.getByRole('checkbox').hasAttribute('class')).toBe(false)
  })

  it('defaults to native', () => {
    render(<Checkbox readOnly />)
    expect(screen.getByRole('checkbox').hasAttribute('class')).toBe(false)
  })

  it('appends placement className after the look', () => {
    render(<Checkbox look="accent" className="m-0" readOnly />)
    expect(screen.getByRole('checkbox').className).toBe('accent-primary m-0')
  })

  it('placement alone on native yields just the placement', () => {
    render(<Checkbox className="mt-0.5" readOnly />)
    expect(screen.getByRole('checkbox').className).toBe('mt-0.5')
  })

  it('changed adds the amber outline', () => {
    render(<Checkbox look="kitCheck" changed readOnly />)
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
  const RADIO_STRINGS: Record<RadioLook, string | null> = {
    native: null,
    scenario: 'text-primary focus:ring-primary h-4 w-4 focus:ring-2',
    hidden: 'sr-only',
    accent: 'accent-primary',
  }
  it.each(Object.entries(RADIO_STRINGS))('draws look %s', (look, cls) => {
    render(<Radio look={look as RadioLook} readOnly />)
    const r = screen.getByRole('radio')
    if (cls === null) expect(r.hasAttribute('class')).toBe(false)
    else expect(r.className).toBe(cls)
  })

  it('appends placement className', () => {
    render(<Radio look="accent" className="m-0 align-[-1px]" readOnly />)
    expect(screen.getByRole('radio').className).toBe('accent-primary m-0 align-[-1px]')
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
