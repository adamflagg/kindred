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

interface LookRow {
  look: SwitchLook
  on: string
  off: string
}

const LOOKS: readonly LookRow[] = [
  {
    look: 'well-icon',
    on: `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 ${WELL_ON}`,
    off: `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 ${WELL_OFF}`,
  },
  {
    look: 'joined',
    on: 'px-3 py-1.5 text-xs font-medium transition-colors bg-primary text-primary-foreground',
    off: 'px-3 py-1.5 text-xs font-medium transition-colors bg-card text-muted-foreground hover:bg-muted/50',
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
  'well-wrap':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex flex-wrap items-center gap-1 rounded-xl border p-1',
  joined: 'border-border flex overflow-hidden rounded-lg border',
}

function sw(look: SwitchLook, on: boolean) {
  return (
    <SwitchButton look={look} on={on} data-testid="sw">
      Open
    </SwitchButton>
  )
}

describe('SwitchButton', () => {
  it('covers every look that stays', () => {
    expect(LOOKS).toHaveLength(4)
  })

  it.each(LOOKS)("$look draws today's on and off classes", ({ look, on, off }) => {
    const { rerender } = render(sw(look, true))
    expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(on))
    rerender(sw(look, false))
    expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(off))
  })

  it('adds no attribute it was not given', () => {
    const { rerender } = render(sw('joined', true))
    let b = screen.getByTestId('sw')
    expect(b.tagName).toBe('BUTTON')
    for (const a of ['type', 'aria-pressed', 'title', 'disabled', 'data-tour'])
      expect(b.hasAttribute(a), a).toBe(false)
    rerender(
      <SwitchButton
        look="joined"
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

  it('the roster filter draws its icon first', () => {
    const { container } = render(
      <SwitchButton look="well-icon" on icon={Info}>
        Sort
      </SwitchButton>
    )
    const btn = container.querySelector('button')
    expect(tokens(btn?.firstElementChild?.getAttribute('class'))).toEqual(
      tokens('lucide lucide-info h-3.5 w-3.5 flex-shrink-0')
    )
    expect(btn?.lastChild?.textContent).toBe('Sort')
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
