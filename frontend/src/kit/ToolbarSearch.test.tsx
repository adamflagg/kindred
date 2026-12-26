import { createRef } from 'react'
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ToolbarSearch, type ToolbarSearchVariant } from './ToolbarSearch'
import { KIT_SEARCH_INPUT } from './kitStyles'

interface SearchLook {
  readonly wrap: string
  readonly icon?: string
  readonly glyphBox?: string
  readonly input: string
  readonly clear?: string
  readonly clearIcon?: string
}

// The expected look per variant, restated so the test pins the class strings independently of the source.
const HERO_ICON =
  'text-forest-300 pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2'
const HERO_INPUT =
  'w-full rounded-lg border-2 border-transparent bg-white py-2.5 pr-10 pl-10 text-base shadow-sm transition-all placeholder:text-stone-400 focus:border-amber-400 focus:outline-none dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500'
const GRID_ICON =
  'text-muted-foreground pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2'

const TOOLBAR_SEARCHES: Record<ToolbarSearchVariant, SearchLook> = {
  hero: {
    wrap: 'relative flex-1',
    icon: HERO_ICON,
    input: HERO_INPUT,
    clear:
      'absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-0.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600 dark:text-stone-500 dark:hover:bg-stone-700 dark:hover:text-stone-300',
    clearIcon: 'h-4 w-4',
  },
  heroUnpairedClear: {
    wrap: 'relative flex-1',
    icon: HERO_ICON,
    input: HERO_INPUT,
    clear:
      'absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-0.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600',
    clearIcon: 'h-4 w-4',
  },
  requests: {
    wrap: 'relative max-w-xs flex-1',
    icon: 'text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transform',
    input: 'input-lodge w-full py-2 pl-9 text-sm',
  },
  audit: {
    wrap: 'relative min-w-[220px] flex-1',
    icon: 'text-muted-foreground absolute top-2.5 left-3 h-4 w-4',
    input:
      'bg-muted/40 border-border focus:ring-primary/20 w-full rounded-lg border py-2 pr-3 pl-9 text-sm focus:ring-2 focus:outline-none',
  },
  users: {
    wrap: 'relative',
    icon: 'text-muted-foreground absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2',
    input: 'bg-card border-border h-[34px] w-60 rounded-lg border pr-3 pl-8 text-sm',
  },
  drillDown: {
    wrap: 'relative flex-1',
    icon: 'text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2',
    input:
      'bg-background border-input focus:ring-ring w-full rounded-md border py-2 pr-4 pl-10 text-sm focus:ring-2 focus:outline-none',
  },
  parse: {
    wrap: 'relative',
    icon: 'text-bark-400 pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2',
    input:
      'dark:bg-bark-800 border-bark-200 dark:border-bark-700 hover:border-forest-400 dark:hover:border-forest-600 focus:ring-forest-500/20 focus:border-forest-500 placeholder:text-bark-400 dark:placeholder:text-bark-500 w-48 rounded-xl border-2 bg-white py-2.5 pr-8 pl-9 text-sm font-medium transition-all duration-200 focus:ring-2 focus:outline-none',
    clear:
      'hover:bg-bark-100 dark:hover:bg-bark-700 text-bark-400 hover:text-bark-600 dark:hover:text-bark-300 absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 transition-colors',
    clearIcon: 'h-3.5 w-3.5',
  },
  pipeline: {
    wrap: 'relative',
    icon: GRID_ICON,
    input:
      'border-bark-300 bg-parchment-50 text-foreground dark:border-bark-600 dark:bg-bark-800 w-52 rounded-md border py-1 pr-2 pl-7 text-xs focus:ring-1 focus:ring-amber-500/50 focus:outline-none',
  },
  config: {
    wrap: 'relative',
    icon: 'text-muted-foreground absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2',
    input:
      'bg-muted/30 dark:bg-muted/50 border-border focus:border-forest-500 focus:ring-forest-500 w-full rounded-lg border py-3 pr-12 pl-12 text-base focus:ring-1 focus:outline-none',
    clear: 'text-muted-foreground hover:text-foreground absolute top-1/2 right-4 -translate-y-1/2',
    clearIcon: 'h-5 w-5',
  },
  canonical: {
    wrap: 'relative',
    glyphBox: 'pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3',
    input:
      'border-border focus:border-forest-400 focus:ring-forest-400 dark:focus:border-forest-500 dark:focus:ring-forest-500 w-full rounded-lg border bg-white py-2 pr-4 pl-10 text-sm placeholder:text-stone-400 focus:ring-1 focus:outline-none dark:bg-stone-900/30 dark:placeholder:text-stone-500',
  },
  // the lodging forms' field as it was before KIT_FIELD (#3799), with the call site's own width and padding
  aliases: {
    wrap: 'relative w-full max-w-xs',
    icon: 'text-muted-foreground absolute top-2 left-2.5 h-4 w-4',
    input:
      'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none w-full pl-8',
  },
  kitForm: { wrap: 'relative flex-none', icon: GRID_ICON, input: KIT_SEARCH_INPUT },
  kitFixed: { wrap: 'relative w-[220px] flex-none', icon: GRID_ICON, input: KIT_SEARCH_INPUT },
}

const VARIANTS = Object.keys(TOOLBAR_SEARCHES) as ToolbarSearchVariant[]

describe('ToolbarSearch', () => {
  it('has the thirteen variants', () => {
    expect(VARIANTS).toHaveLength(13)
  })

  it.each(VARIANTS.filter((v) => v !== 'canonical'))('draws the %s box, glyph and input', (v) => {
    const look = TOOLBAR_SEARCHES[v]
    const { container } = render(<ToolbarSearch variant={v} placeholder="Find" />)
    const wrap = container.firstElementChild as HTMLElement
    expect(wrap.className).toBe(look.wrap)
    const svg = wrap.querySelector('svg')!
    expect(svg.getAttribute('class')).toContain('lucide-search')
    expect(svg.getAttribute('class')).toContain(look.icon!)
    expect(wrap.querySelector('input')!.className).toBe(look.input)
  })

  it('pins a few strings byte for byte', () => {
    expect(TOOLBAR_SEARCHES.requests.input).toBe('input-lodge w-full py-2 pl-9 text-sm')
    expect(TOOLBAR_SEARCHES.users.input).toBe(
      'bg-card border-border h-[34px] w-60 rounded-lg border pr-3 pl-8 text-sm'
    )
    expect(TOOLBAR_SEARCHES.kitForm.input).toBe(KIT_SEARCH_INPUT)
    expect(TOOLBAR_SEARCHES.kitFixed.wrap).toBe('relative w-[220px] flex-none')
  })

  it.each(['hero', 'heroUnpairedClear', 'parse', 'config'] as const)(
    'shows the %s clear button only when given, with its attributes',
    (v) => {
      const look = TOOLBAR_SEARCHES[v]
      const none = render(<ToolbarSearch variant={v} />)
      expect(none.container.querySelector('button')).toBeNull()
      none.unmount()
      const onClick = vi.fn()
      const { container } = render(
        <ToolbarSearch variant={v} clear={{ type: 'button', 'aria-label': 'Clear', onClick }} />
      )
      const button = container.querySelector('button')!
      expect(button.className).toBe(look.clear)
      expect(button.getAttribute('aria-label')).toBe('Clear')
      expect(button.querySelector('svg')!.getAttribute('class')).toContain(look.clearIcon!)
      fireEvent.click(button)
      expect(onClick).toHaveBeenCalledTimes(1)
    }
  )

  it('keeps the unpaired clear button without dark partners', () => {
    expect(TOOLBAR_SEARCHES.heroUnpairedClear.clear).not.toContain('dark:')
    expect(TOOLBAR_SEARCHES.hero.clear).toContain('dark:')
  })

  it('kitForm draws its box as a form and passes the form attributes', () => {
    const onSubmit = vi.fn((e) => e.preventDefault())
    const { container } = render(
      <ToolbarSearch variant="kitForm" form={{ style: { width: 220 }, onSubmit }} />
    )
    const form = container.firstElementChild as HTMLFormElement
    expect(form.tagName).toBe('FORM')
    expect(form.className).toBe('relative flex-none')
    expect(form.style.width).toBe('220px')
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('every other variant draws a div and ignores form', () => {
    const { container } = render(
      <ToolbarSearch variant="kitFixed" form={{ style: { width: 9 } }} />
    )
    const box = container.firstElementChild as HTMLElement
    expect(box.tagName).toBe('DIV')
    expect(box.style.width).toBe('')
  })

  it('forwards ref, value, onChange, placeholder and type to the input', () => {
    const ref = createRef<HTMLInputElement>()
    const onChange = vi.fn()
    const { container } = render(
      <ToolbarSearch
        variant="users"
        ref={ref}
        type="search"
        value="abc"
        placeholder="Find"
        onChange={onChange}
      />
    )
    const input = container.querySelector('input')!
    expect(ref.current).toBe(input)
    expect(input.type).toBe('search')
    expect(input.value).toBe('abc')
    expect(input.placeholder).toBe('Find')
    fireEvent.change(input, { target: { value: 'abcd' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('canonical draws the glyph it is given inside its glyph box', () => {
    const { container } = render(
      <ToolbarSearch variant="canonical" glyph={<i data-testid="g" />} />
    )
    const box = container.firstElementChild!.firstElementChild as HTMLElement
    expect(box.className).toBe(TOOLBAR_SEARCHES.canonical.glyphBox)
    expect(box.querySelector('[data-testid="g"]')).not.toBeNull()
    expect(container.querySelector('svg')).toBeNull()
  })
})
