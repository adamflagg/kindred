import { createRef } from 'react'
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ToolbarSearch } from './ToolbarSearch'
import { KIT_SEARCH_INPUT } from './kitStyles'

// The two search boxes (owner, 2026-12-31), restated so the test pins the class strings apart from the source.
const LOOKS = {
  small: {
    wrap: 'relative max-w-full flex-none',
    icon: 'text-muted-foreground pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2',
    input: KIT_SEARCH_INPUT,
    clear:
      'text-muted-foreground hover:text-foreground absolute top-1/2 right-1 -translate-y-1/2 rounded p-1',
    clearIcon: 'h-3.5 w-3.5',
  },
  big: {
    wrap: 'relative flex-1',
    icon: 'text-forest-300 pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2',
    input:
      'w-full rounded-lg border-2 border-transparent bg-white py-2.5 pr-10 pl-10 text-base shadow-sm transition-all placeholder:text-stone-400 focus:border-amber-400 focus:outline-none dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500',
    clear:
      'absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-0.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600 dark:text-stone-500 dark:hover:bg-stone-700 dark:hover:text-stone-300',
    clearIcon: 'h-4 w-4',
  },
} as const
const SIZES = ['small', 'big'] as const

describe('ToolbarSearch', () => {
  it.each(SIZES)('draws the %s box, glyph and input', (size) => {
    const look = LOOKS[size]
    const { container } = render(<ToolbarSearch size={size} placeholder="Find" />)
    const wrap = container.firstElementChild as HTMLElement
    expect(wrap.tagName).toBe('DIV')
    expect(wrap.className).toBe(look.wrap)
    const svg = wrap.querySelector('svg')!
    expect(svg.getAttribute('class')).toContain('lucide-search')
    expect(svg.getAttribute('class')).toContain(look.icon)
    expect(wrap.querySelector('input')!.className).toBe(look.input)
  })

  it('is the small one, 220px wide, unless told otherwise', () => {
    const { container } = render(<ToolbarSearch />)
    const wrap = container.firstElementChild as HTMLElement
    expect(wrap.className).toBe(LOOKS.small.wrap)
    expect(wrap.style.width).toBe('220px')
  })

  it('takes a width for longer hints; the big one fills its row', () => {
    const small = render(<ToolbarSearch width={330} />)
    expect((small.container.firstElementChild as HTMLElement).style.width).toBe('330px')
    small.unmount()
    const big = render(<ToolbarSearch size="big" />)
    expect((big.container.firstElementChild as HTMLElement).style.width).toBe('')
  })

  it('gives way down to `minWidth` where its row is short of room', () => {
    const { container } = render(<ToolbarSearch width={170} minWidth={50} />)
    const wrap = container.firstElementChild as HTMLElement
    expect(wrap.className).toBe('relative max-w-full shrink')
    expect(wrap.style.width).toBe('170px')
    expect(wrap.style.minWidth).toBe('50px')
  })

  it.each(SIZES)('shows the %s clear button only when given, with its attributes', (size) => {
    const look = LOOKS[size]
    const none = render(<ToolbarSearch size={size} />)
    expect(none.container.querySelector('button')).toBeNull()
    none.unmount()
    const onClick = vi.fn()
    const { container } = render(
      <ToolbarSearch size={size} clear={{ type: 'button', 'aria-label': 'Clear', onClick }} />
    )
    const button = container.querySelector('button')!
    expect(button.className).toBe(look.clear)
    expect(button.getAttribute('aria-label')).toBe('Clear')
    expect(button.querySelector('svg')!.getAttribute('class')).toContain(look.clearIcon)
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('keeps typed words clear of the small clear button', () => {
    const { container } = render(<ToolbarSearch clear={{ type: 'button' }} />)
    expect(container.querySelector('input')!.className).toBe(`${KIT_SEARCH_INPUT} !pr-7`)
  })

  it('draws its box as a form when given one, and passes the form attributes', () => {
    const onSubmit = vi.fn((e) => e.preventDefault())
    const { container } = render(<ToolbarSearch form={{ onSubmit }} />)
    const form = container.firstElementChild as HTMLFormElement
    expect(form.tagName).toBe('FORM')
    expect(form.className).toBe(LOOKS.small.wrap)
    expect(form.style.width).toBe('220px')
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('forwards ref, value, onChange, placeholder and type to the input', () => {
    const ref = createRef<HTMLInputElement>()
    const onChange = vi.fn()
    const { container } = render(
      <ToolbarSearch ref={ref} type="search" value="abc" placeholder="Find" onChange={onChange} />
    )
    const input = container.querySelector('input')!
    expect(ref.current).toBe(input)
    expect(input.type).toBe('search')
    expect(input.value).toBe('abc')
    expect(input.placeholder).toBe('Find')
    fireEvent.change(input, { target: { value: 'abcd' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
