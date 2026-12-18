import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Lock } from 'lucide-react'

import { HeroKeys } from './HeroBar'
import {
  ChartLegend,
  HeroKeyButton,
  HeroKeyRow,
  KeyRow,
  KeySwatch,
  type KeyRowVariant,
  type KeySwatchShape,
} from './Legend'

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
describe('ChartLegend rendering', () => {
  it('should render one swatch per item', () => {
    const items = [
      { label: 'Red', color: '#f00' },
      { label: 'Blue', color: '#00f' },
      { label: 'Green', color: '#0f0' },
    ]
    render(<ChartLegend items={items} />)
    expect(screen.getByText('Red')).toBeInTheDocument()
    expect(screen.getByText('Blue')).toBeInTheDocument()
    expect(screen.getByText('Green')).toBeInTheDocument()
  })

  it('should apply swatch background color from items', () => {
    const items = [{ label: 'Teal', color: 'rgb(0, 128, 128)' }]
    const { container } = render(<ChartLegend items={items} />)
    const swatch = container.querySelector('.rounded-sm')
    expect(swatch).not.toBeNull()
    expect((swatch as HTMLElement).style.backgroundColor).toBe('rgb(0, 128, 128)')
  })

  it('should render empty when items is empty', () => {
    const { container } = render(<ChartLegend items={[]} />)
    const spans = container.querySelectorAll('span')
    expect(spans.length).toBe(0)
  })

  it('should use text-sm for <= 6 items (normal mode)', () => {
    const items = Array.from({ length: 6 }, (_, i) => ({
      label: `Item ${i}`,
      color: '#000',
    }))
    const { container } = render(<ChartLegend items={items} />)
    const labels = container.querySelectorAll('span')
    for (const label of labels) {
      expect(label.className).toContain('text-sm')
      expect(label.className).not.toContain('text-xs')
    }
  })

  it('should use text-xs for > 6 items (compact mode)', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({
      label: `Item ${i}`,
      color: '#000',
    }))
    const { container } = render(<ChartLegend items={items} />)
    const labels = container.querySelectorAll('span')
    for (const label of labels) {
      expect(label.className).toContain('text-xs')
      expect(label.className).not.toContain('text-sm')
    }
  })

  it('should apply custom className', () => {
    const { container } = render(
      <ChartLegend items={[{ label: 'A', color: '#000' }]} className="mt-4" />
    )
    const wrapper = container.firstChild as HTMLElement
    expect(wrapper.className).toContain('mt-4')
  })
})

// ---------------------------------------------------------------------------
// Key pieces (captured as drawn today)
// ---------------------------------------------------------------------------
const ROWS: Record<
  KeyRowVariant,
  { row: string; item: string; label: string | null; tag: string }
> = {
  heat: {
    row: 'mt-4 flex items-center gap-3 text-xs',
    item: 'flex items-center gap-1',
    label: null,
    tag: 'DIV',
  },
  availability: {
    row: 'mt-4 flex flex-wrap items-center gap-3 text-xs',
    item: 'flex items-center gap-1',
    label: null,
    tag: 'DIV',
  },
  phase: {
    row: 'mb-4 flex flex-wrap gap-4 text-xs',
    item: 'flex items-center gap-1.5',
    label: 'text-muted-foreground',
    tag: 'DIV',
  },
  icons: {
    row: 'text-muted-foreground inline-flex items-center gap-4 text-[10px] sm:gap-6 sm:text-xs',
    item: 'flex items-center gap-1.5 sm:gap-2',
    label: '',
    tag: 'DIV',
  },
  pace: {
    row: 'text-muted-foreground mt-0.5 flex flex-wrap gap-x-3.5 text-[12px] leading-4',
    item: 'whitespace-nowrap',
    label: null,
    tag: 'DIV',
  },
  freshness: {
    row: 'text-muted-foreground ml-auto flex items-center gap-3 text-xs',
    item: 'flex items-center gap-1',
    label: null,
    tag: 'SPAN',
  },
}

describe('KeyRow', () => {
  it.each(Object.keys(ROWS) as KeyRowVariant[])('%s draws its row and item classes', (variant) => {
    const spec = ROWS[variant]
    const { container } = render(
      <KeyRow variant={variant} items={[{ key: 'a', swatch: <i data-sw />, label: 'Alpha' }]} />
    )
    const outer = container.firstElementChild as HTMLElement
    // icons wraps its row in a centring div
    const row = variant === 'icons' ? (outer.firstElementChild as HTMLElement) : outer
    if (variant === 'icons') expect(outer.className).toBe('flex justify-center px-4')
    expect(row.tagName).toBe(spec.tag)
    expect(row.className).toBe(spec.row)
    const item = row.firstElementChild as HTMLElement
    expect(item.tagName).toBe(
      spec.tag === 'SPAN' ? 'SPAN' : variant === 'icons' || variant === 'phase' ? 'DIV' : 'SPAN'
    )
    expect(item.className).toBe(spec.item)
    expect(item.firstElementChild?.hasAttribute('data-sw')).toBe(true)
    if (spec.label !== null) {
      const label = item.querySelector('span') as HTMLElement
      expect(label.textContent).toBe('Alpha')
      expect(label.getAttribute('class') ?? '').toBe(spec.label)
    }
  })

  it('freshness puts one space between swatch and label', () => {
    const { container } = render(
      <KeyRow variant="freshness" items={[{ key: 'a', swatch: <span />, label: 'this week' }]} />
    )
    expect((container.firstElementChild?.firstElementChild as HTMLElement).innerHTML).toMatch(
      /<\/span> this week$/
    )
  })

  it('renders lead first, in text-muted-foreground', () => {
    const { container } = render(
      <KeyRow variant="pace" lead="Pace:" items={[{ key: 'a', label: 'Alpha' }]} />
    )
    const first = container.firstElementChild?.firstElementChild as HTMLElement
    expect(first.tagName).toBe('SPAN')
    expect(first.className).toBe('text-muted-foreground')
    expect(first.textContent).toBe('Pace:')
  })

  it('writes data-tour after class', () => {
    const { container } = render(
      <KeyRow variant="heat" tour="x" items={[{ key: 'a', label: 'Alpha' }]} />
    )
    expect(container.innerHTML).toMatch(/^<div class="[^"]+" data-tour="x">/)
  })
})

const SHAPES: Record<KeySwatchShape, { tag: string; cls: string; style: string | null }> = {
  heat: { tag: 'SPAN', cls: 'inline-block h-3 w-3 rounded T', style: null },
  box: { tag: 'SPAN', cls: 'border-border/50 h-5 w-5 rounded border T', style: null },
  band: {
    tag: 'SPAN',
    cls: 'inline-block h-3 w-5 rounded-sm',
    style: 'background-color: red; opacity: 0.25;',
  },
  line: { tag: 'SPAN', cls: 'inline-block w-5 border-t', style: 'border-color: red;' },
  dot: { tag: 'SPAN', cls: 'h-2 w-2 shrink-0 rounded-full T', style: null },
  pip: { tag: 'SPAN', cls: 'h-2 w-2 rounded-full T', style: null },
  key: { tag: 'I', cls: 'mr-1.5 inline-block size-[9px] rounded-[2px] T', style: null },
  dash: { tag: 'I', cls: 'T mr-1 inline-block h-[3px] w-3.5 rounded-sm align-middle', style: null },
  icon: { tag: 'svg', cls: 'T h-3 w-3 sm:h-3.5 sm:w-3.5', style: null },
}

describe('KeySwatch', () => {
  it.each(Object.keys(SHAPES) as KeySwatchShape[])('%s draws its element and classes', (shape) => {
    const spec = SHAPES[shape]
    const { container } = render(<KeySwatch shape={shape} tone="T" color="red" icon={Lock} />)
    const el = container.firstElementChild as Element
    expect(el.tagName.toUpperCase()).toBe(spec.tag.toUpperCase())
    const cls = el.getAttribute('class') ?? ''
    // lucide adds its own classes to the svg; the caller's classes come last
    expect(shape === 'icon' ? cls.endsWith(spec.cls) : cls).toBe(shape === 'icon' ? true : spec.cls)
    expect(el.getAttribute('style')).toBe(spec.style)
  })
})

describe('HeroKeyRow', () => {
  it('uses the same class as HeroKeys', () => {
    const a = render(<HeroKeyRow>x</HeroKeyRow>)
    const b = render(
      <HeroKeys segments={[{ key: 'a', value: 1, label: 'A', figure: '1', tone: 'done' }]} />
    )
    expect((a.container.firstElementChild as HTMLElement).className).toBe(
      (b.container.firstElementChild as HTMLElement).className
    )
  })
})

describe('HeroKeyButton', () => {
  it('draws a key button that fires onClick', () => {
    const onClick = vi.fn()
    const { container } = render(
      <HeroKeyButton tone="done" label="Label" figure="12" onClick={onClick} />
    )
    const btn = container.firstElementChild as HTMLElement
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.getAttribute('type')).toBe('button')
    expect(btn.className).toBe('text-foreground cursor-pointer whitespace-nowrap hover:underline')
    const sw = btn.querySelector('i') as HTMLElement
    expect(sw.className).toBe(
      'mr-1.5 inline-block size-[9px] rounded-[2px] bg-forest-700 dark:bg-forest-500'
    )
    expect(btn.textContent).toBe('Label 12')
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledOnce()
  })
})
