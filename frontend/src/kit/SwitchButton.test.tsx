import { render, screen } from '@testing-library/react'
import { Info } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { SWITCH_WELL, SwitchButton, type SwitchLook, type SwitchWellLook } from './SwitchButton'

const tokens = (s: string | null | undefined) => new Set((s ?? '').split(/\s+/).filter(Boolean))

const WELL_ON = 'bg-primary text-primary-foreground shadow-lodge-sm'
const WELL_OFF = 'text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80'
const CHECK_ON =
  'bg-forest-100 dark:bg-forest-900/50 text-forest-800 dark:text-forest-200 border-forest-300 dark:border-forest-700'
const CHECK_OFF =
  'text-muted-foreground border-border hover:border-forest-300 dark:hover:border-forest-700 hover:text-foreground bg-transparent'
const TINT_ON = 'bg-forest-100 text-forest-700 dark:bg-forest-800 dark:text-forest-300'
const TINT_OFF = 'text-muted-foreground hover:text-foreground'

interface LookRow {
  look: SwitchLook
  on: string
  off: string
}

const LOOKS: readonly LookRow[] = [
  {
    look: 'well',
    on: `rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 ${WELL_ON}`,
    off: `rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 ${WELL_OFF}`,
  },
  {
    look: 'well-icon',
    on: `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 ${WELL_ON}`,
    off: `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 ${WELL_OFF}`,
  },
  {
    look: 'well-small',
    on: `rounded-lg px-2.5 py-1 text-xs font-medium transition-all duration-200 ${WELL_ON}`,
    off: `rounded-lg px-2.5 py-1 text-xs font-medium transition-all duration-200 ${WELL_OFF}`,
  },
  {
    look: 'outline',
    on: 'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors bg-primary text-primary-foreground',
    off: 'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors text-muted-foreground hover:bg-muted hover:text-foreground',
  },
  {
    look: 'joined',
    on: 'px-3 py-1.5 text-xs font-medium transition-colors bg-primary text-primary-foreground',
    off: 'px-3 py-1.5 text-xs font-medium transition-colors bg-card text-muted-foreground hover:bg-muted/50',
  },
  {
    look: 'loose',
    on: 'rounded-lg px-3 py-1.5 text-sm font-medium transition-all bg-primary text-primary-foreground',
    off: 'rounded-lg px-3 py-1.5 text-sm font-medium transition-all bg-muted/50 text-muted-foreground hover:bg-muted',
  },
  {
    look: 'compact',
    on: 'rounded-md px-3 py-1.5 text-xs font-medium transition-colors bg-primary text-primary-foreground',
    off: 'rounded-md px-3 py-1.5 text-xs font-medium transition-colors text-muted-foreground hover:text-foreground',
  },
  {
    look: 'tint-left',
    on: `flex items-center gap-1 rounded-l-md px-2 py-1 text-xs transition-colors ${TINT_ON}`,
    off: `flex items-center gap-1 rounded-l-md px-2 py-1 text-xs transition-colors ${TINT_OFF}`,
  },
  {
    look: 'tint-right',
    on: `flex items-center gap-1 rounded-r-md px-2 py-1 text-xs transition-colors ${TINT_ON}`,
    off: `flex items-center gap-1 rounded-r-md px-2 py-1 text-xs transition-colors ${TINT_OFF}`,
  },
  {
    look: 'grid',
    on: 'rounded-xl px-3 py-2 text-sm font-medium transition-colors bg-primary text-primary-foreground',
    off: 'rounded-xl px-3 py-2 text-sm font-medium transition-colors bg-muted/50 text-foreground hover:bg-muted',
  },
  {
    look: 'count',
    on: 'rounded-lg px-2.5 py-1 text-[13px] font-medium bg-primary text-primary-foreground',
    off: 'rounded-lg px-2.5 py-1 text-[13px] font-medium text-muted-foreground',
  },
  {
    look: 'icon-count',
    on: 'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium tabular-nums transition-colors bg-primary text-primary-foreground shadow-lodge-sm',
    off: 'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium tabular-nums transition-colors text-muted-foreground hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent',
  },
  {
    look: 'mini',
    on: 'rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors bg-card text-foreground shadow-lodge-sm',
    off: 'rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors text-muted-foreground hover:text-foreground',
  },
  {
    look: 'tone-amber',
    on: 'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-semibold transition-all bg-amber-100 text-amber-700 shadow-sm dark:bg-amber-900/60 dark:text-amber-400',
    off: 'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-semibold transition-all text-bark-500 dark:text-bark-400 hover:text-amber-600 dark:hover:text-amber-400',
  },
  {
    look: 'tone-forest',
    on: 'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-semibold transition-all bg-forest-100 text-forest-700 dark:bg-forest-900/60 dark:text-forest-400 shadow-sm',
    off: 'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-semibold transition-all text-bark-500 dark:text-bark-400 hover:text-forest-600 dark:hover:text-forest-400',
  },
  {
    look: 'raised-lead',
    on: 'inline-flex cursor-pointer items-baseline gap-[7px] whitespace-nowrap rounded-[7px] border px-[11px] py-1 text-[12.5px] bg-card border-border text-foreground shadow-sm',
    off: 'inline-flex cursor-pointer items-baseline gap-[7px] whitespace-nowrap rounded-[7px] border px-[11px] py-1 text-[12.5px] text-muted-foreground border-transparent',
  },
  {
    look: 'stone',
    on: 'rounded-full border border-stone-900 bg-stone-900 px-3 py-0.5 font-sans text-xs font-medium text-white',
    off: 'rounded-full border border-stone-300 bg-white px-3 py-0.5 font-sans text-xs font-medium text-stone-700 hover:bg-stone-50',
  },
  {
    look: 'check',
    on: `rounded-full border px-3 py-1 text-xs font-medium transition-all ${CHECK_ON}`,
    off: `rounded-full border px-3 py-1 text-xs font-medium transition-all ${CHECK_OFF}`,
  },
  {
    look: 'check-caps',
    on: `rounded-full border px-3 py-1 text-xs font-medium capitalize transition-all ${CHECK_ON}`,
    off: `rounded-full border px-3 py-1 text-xs font-medium capitalize transition-all ${CHECK_OFF}`,
  },
]

const WELLS: Readonly<Record<SwitchWellLook, string>> = {
  well: 'bg-muted/50 dark:bg-muted/30 border-border/50 flex items-center gap-1 rounded-xl border p-1',
  'well-wrap':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex flex-wrap items-center gap-1 rounded-xl border p-1',
  outline:
    'border-border bg-background hidden shrink-0 items-center gap-0.5 rounded-xl border p-0.5 sm:flex',
  joined: 'border-border flex overflow-hidden rounded-lg border',
  inset: 'bg-background flex rounded-lg p-0.5',
  'well-55':
    'bg-muted/55 dark:bg-muted/30 border-border flex flex-wrap gap-0.5 rounded-xl border p-1',
  tint: 'flex items-center gap-0.5 rounded-md border border-stone-200 dark:border-stone-700',
  grid: 'grid grid-cols-2 gap-2',
  count: 'bg-muted/50 border-border/50 flex gap-1 rounded-xl border p-1',
  mini: 'bg-muted ml-auto inline-flex flex-shrink-0 rounded-lg p-0.5',
  bark: 'bg-bark-100 dark:bg-bark-800 inline-flex rounded-lg p-0.5',
  raised: 'bg-muted/55 border-border inline-flex flex-wrap gap-1 rounded-[10px] border p-1',
}

const UNAVAILABLE = 'text-bark-300 dark:text-bark-600 cursor-not-allowed opacity-50'

function sw(look: SwitchLook, on: boolean) {
  return (
    <SwitchButton look={look} on={on} data-testid="sw">
      Open
    </SwitchButton>
  )
}

describe('SwitchButton', () => {
  it('covers every look', () => {
    expect(LOOKS).toHaveLength(19)
  })

  it.each(LOOKS)("$look draws today's on and off classes", ({ look, on, off }) => {
    const { rerender } = render(sw(look, true))
    expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(on))
    rerender(sw(look, false))
    expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(off))
  })

  it('adds no attribute it was not given', () => {
    const { rerender } = render(sw('well', true))
    let b = screen.getByTestId('sw')
    expect(b.tagName).toBe('BUTTON')
    for (const a of ['type', 'aria-pressed', 'title', 'disabled', 'data-tour'])
      expect(b.hasAttribute(a), a).toBe(false)
    rerender(
      <SwitchButton
        look="well"
        on
        type="button"
        aria-pressed
        title="Hi"
        disabled
        data-tour="x"
        data-testid="sw"
      >
        Open
      </SwitchButton>
    )
    b = screen.getByTestId('sw')
    expect(b.getAttribute('type')).toBe('button')
    expect(b.getAttribute('aria-pressed')).toBe('true')
    expect(b.getAttribute('title')).toBe('Hi')
    expect(b.getAttribute('data-tour')).toBe('x')
    expect((b as HTMLButtonElement).disabled).toBe(true)
  })

  it.each(['tone-amber', 'tone-forest'] as const)(
    'tone look %s draws the unavailable state when off and disabled',
    (look) => {
      const row = LOOKS.find((l) => l.look === look)
      if (!row) throw new Error(look)
      const base = row.on.split(' ').slice(0, 9).join(' ')
      const { rerender } = render(
        <SwitchButton look={look} on={false} disabled data-testid="sw">
          Debug
        </SwitchButton>
      )
      expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(
        tokens(`${base} ${UNAVAILABLE}`)
      )
      rerender(
        <SwitchButton look={look} on disabled data-testid="sw">
          Debug
        </SwitchButton>
      )
      expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(row.on))
      rerender(
        <SwitchButton look={look} on={false} data-testid="sw">
          Debug
        </SwitchButton>
      )
      expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(row.off))
    }
  )

  it('icons sit first at the look size', () => {
    const sizes: Array<[SwitchLook, string]> = [
      ['well-icon', 'lucide lucide-info h-3.5 w-3.5 flex-shrink-0'],
      ['tint-left', 'lucide lucide-info h-3.5 w-3.5'],
      ['tint-right', 'lucide lucide-info h-3.5 w-3.5'],
      ['tone-amber', 'lucide lucide-info h-3 w-3'],
      ['tone-forest', 'lucide lucide-info h-3 w-3'],
    ]
    for (const [look, cls] of sizes) {
      const { container, unmount } = render(
        <SwitchButton look={look} on icon={Info}>
          Sort
        </SwitchButton>
      )
      const btn = container.querySelector('button')
      expect(btn?.firstElementChild?.tagName.toLowerCase(), look).toBe('svg')
      expect(tokens(btn?.firstElementChild?.getAttribute('class')), look).toEqual(tokens(cls))
      expect(btn?.lastChild?.textContent).toBe('Sort')
      unmount()
    }
  })

  it('count draws per look', () => {
    const { container, rerender } = render(
      <SwitchButton look="count" on count={12}>
        All
      </SwitchButton>
    )
    expect(container.querySelector('button')?.textContent).toBe('All 12')
    expect(container.querySelector('button')?.innerHTML).toBe(
      'All <span class="tabular-nums opacity-75">12</span>'
    )
    rerender(
      <SwitchButton look="stone" on count={3}>
        Open
      </SwitchButton>
    )
    expect(container.querySelector('button')?.innerHTML).toBe(
      'Open<span class="ml-1.5 tabular-nums opacity-65">3</span>'
    )
  })

  it('raised-lead draws its lead in forest when on', () => {
    const { container, rerender } = render(
      <SwitchButton look="raised-lead" on lead="Version A">
        <span>Jan 1</span>
      </SwitchButton>
    )
    const b = container.querySelector('button b')
    expect(tokens(b?.getAttribute('class'))).toEqual(
      tokens('text-forest-800 font-semibold dark:text-forest-200')
    )
    expect(container.querySelector('button')?.lastElementChild?.textContent).toBe('Jan 1')
    rerender(
      <SwitchButton look="raised-lead" on={false} lead="Version A">
        <span>Jan 1</span>
      </SwitchButton>
    )
    expect(tokens(container.querySelector('button b')?.getAttribute('class'))).toEqual(
      tokens('text-foreground font-semibold')
    )
  })

  it('check looks draw the check icon only when on', () => {
    const { container, rerender } = render(
      <SwitchButton look="check" on>
        pending
      </SwitchButton>
    )
    const svg = container.querySelector('button > svg')
    expect(tokens(svg?.getAttribute('class'))).toEqual(
      tokens('lucide lucide-circle-check-big lucide-check-circle mr-1 inline h-3 w-3')
    )
    rerender(
      <SwitchButton look="check-caps" on={false}>
        pending
      </SwitchButton>
    )
    expect(container.querySelector('button > svg')).toBeNull()
  })

  it("wells hold today's strings", () => {
    expect(SWITCH_WELL).toEqual(WELLS)
  })
})
