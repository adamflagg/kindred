import { render, screen } from '@testing-library/react'
import { Info } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { SWITCH_WELL, SwitchButton, type SwitchLook, type SwitchWellLook } from './SwitchButton'

const tokens = (s: string | null | undefined) => new Set((s ?? '').split(/\s+/).filter(Boolean))

const WELL_ON = 'bg-primary text-primary-foreground shadow-lodge-sm'
const WELL_OFF = 'text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80'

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
]

const WELLS: Readonly<Record<SwitchWellLook, string>> = {
  'well-wrap':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex flex-wrap items-center gap-1 rounded-xl border p-1',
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
    expect(LOOKS).toHaveLength(1)
  })

  it.each(LOOKS)("$look draws today's on and off classes", ({ look, on, off }) => {
    const { rerender } = render(sw(look, true))
    expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(on))
    rerender(sw(look, false))
    expect(tokens(screen.getByTestId('sw').getAttribute('class'))).toEqual(tokens(off))
  })

  it('adds no attribute it was not given', () => {
    const { rerender } = render(sw('well-icon', true))
    let b = screen.getByTestId('sw')
    expect(b.tagName).toBe('BUTTON')
    for (const a of ['type', 'aria-pressed', 'title', 'disabled', 'data-tour'])
      expect(b.hasAttribute(a), a).toBe(false)
    rerender(
      <SwitchButton
        look="well-icon"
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

  it("wells hold today's strings", () => {
    expect(SWITCH_WELL).toEqual(WELLS)
  })
})
