import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  FilterPill,
  ToolbarDivider,
  ToolbarRow,
  ToolbarText,
  type ToolbarDividerVariant,
  type ToolbarRowVariant,
  type ToolbarTextVariant,
} from './ToolbarParts'
import { KIT_FLABEL, KIT_TOOLBAR } from './tokens'

// The one row above a list, and the one box after ticking rows (owner, 2026-12-31). Restated so the test pins them.
const LIST =
  'flex min-h-[30px] flex-wrap items-center gap-x-2.5 gap-y-2 text-[12.5px] leading-[18px]'
const PICKED =
  'bg-card border-border text-foreground animate-in fixed inset-x-0 bottom-4 z-40 mx-auto flex w-max max-w-[calc(100vw-32px)] items-center gap-3.5 rounded-xl border px-3 py-2 shadow-[0_8px_28px_hsl(var(--shadow-color)/0.22),0_2px_6px_hsl(var(--shadow-color)/0.12)]'

const ROWS: ReadonlyArray<readonly [ToolbarRowVariant, readonly string[]]> = [
  ['list', [LIST]],
  ['listCard', ['border-border border-b px-3.5 py-1.5', LIST]],
  ['listCardEdge', ['border-border border-b px-4 py-1.5', LIST]],
  ['listDialog', ['border-border border-b px-6 py-2.5', LIST]],
  ['picked', [PICKED]],
  // one level: the gradient frame is kit PageBandFrame's (page-head.band-frame), not restated here
  ['heroBand', ['flex flex-col gap-3 sm:flex-row sm:items-center']],
  [
    'graphHead',
    ['border-border relative z-30 border-b px-4 py-2', 'flex items-center justify-between gap-3'],
  ],
  // the inner row only: the lodge card is kit Card's (card.lodge), used around this row
  ['geoLayers', ['flex flex-wrap items-center gap-x-4 gap-y-2']],
  ['auditCountLine', ['text-muted-foreground flex justify-between px-0.5 pt-2 text-sm']],
  [
    'floatingSave',
    [
      'animate-in slide-in-from-bottom-4 fixed right-4 bottom-4 z-50 flex items-center gap-3 duration-200 sm:right-6 sm:bottom-6',
    ],
  ],
  ['introActions', ['flex flex-wrap items-center justify-between gap-3']],
  ['kitBare', [KIT_TOOLBAR]],
]

const TEXTS: ReadonlyArray<readonly [ToolbarTextVariant, string, string]> = [
  ['listTitle', 'H2', 'text-foreground font-sans text-sm font-bold whitespace-nowrap'],
  ['listLead', 'SPAN', 'text-foreground font-sans text-sm font-bold whitespace-nowrap'],
  ['listCount', 'SPAN', 'text-muted-foreground whitespace-nowrap tabular-nums'],
  ['picked', 'SPAN', 'text-foreground flex items-center gap-2 text-sm font-semibold tabular-nums'],
  ['bulkPreview', 'SPAN', 'text-muted-foreground hidden truncate text-sm sm:block'],
  [
    'graphTitle',
    'H3',
    'font-display text-foreground flex min-w-0 shrink items-center gap-2 font-semibold',
  ],
  ['mutedSm', 'SPAN', 'text-muted-foreground text-sm'],
  ['dangerSm', 'SPAN', 'text-destructive text-sm'],
  ['dangerLine', 'DIV', 'text-destructive flex items-center gap-2 text-sm'],
  ['flabel', 'SPAN', KIT_FLABEL],
  ['auditHint', 'P', 'text-muted-foreground px-0.5 text-xs'],
  ['intro', 'P', 'text-muted-foreground max-w-2xl text-sm'],
  ['leadRest', 'SPAN', 'text-muted-foreground font-normal'],
]

describe('ToolbarRow', () => {
  it.each(ROWS)('draws the %s shell level by level', (variant, levels) => {
    const { container } = render(
      <ToolbarRow variant={variant}>
        <i data-testid="kid" />
      </ToolbarRow>
    )
    let el: Element | null = container.firstElementChild
    for (let i = 0; i < levels.length; i++) {
      expect(el?.className).toBe(levels[i])
      if (i < levels.length - 1) el = el?.firstElementChild ?? null
    }
    expect(el?.firstElementChild?.getAttribute('data-testid')).toBe('kid')
  })

  it('puts passthrough attributes and the state className on the outermost level', () => {
    const { container } = render(
      <ToolbarRow
        variant="picked"
        className="border-l-4"
        role="toolbar"
        data-app-chrome=""
        style={{ top: 1 }}
      >
        x
      </ToolbarRow>
    )
    const outer = container.firstElementChild as HTMLElement
    expect(outer.className.endsWith(' border-l-4')).toBe(true)
    expect(outer.getAttribute('role')).toBe('toolbar')
    expect(outer.hasAttribute('data-app-chrome')).toBe(true)
    expect(outer.style.top).toBe('1px')
  })

  it('puts `right` at the right end of the row, last', () => {
    const { getByTestId } = render(
      <ToolbarRow variant="listCard" right={<i data-testid="find" />}>
        <i data-testid="kid" />
      </ToolbarRow>
    )
    const group = getByTestId('find').parentElement as HTMLElement
    expect(group.className).toBe('ml-auto flex min-w-0 flex-wrap items-center gap-2.5')
    expect(group.previousElementSibling).toBe(getByTestId('kid'))
    expect(group.nextElementSibling).toBeNull()
  })

  it('starts a second line for `right` only when `rightMin` no longer fits, and keeps it at the right end', () => {
    const { container } = render(
      <ToolbarRow variant="list" right={<i />} rightMin={310}>
        <b />
      </ToolbarRow>
    )
    const group = container.querySelector('i')!.parentElement!
    expect(group.className).toBe('ml-auto flex flex-1 items-center justify-end gap-2.5')
    expect(group.style.minWidth).toBe('min(310px, 100%)')
  })

  it('draws no right group when nothing goes there', () => {
    const { container } = render(<ToolbarRow variant="list">x</ToolbarRow>)
    expect(container.firstElementChild?.childElementCount).toBe(0)
  })
})

describe('ToolbarText', () => {
  it.each(TEXTS)("draws %s as %s with today's classes", (variant, tag, className) => {
    const { container } = render(<ToolbarText variant={variant}>words</ToolbarText>)
    const el = container.firstElementChild as HTMLElement
    expect(el.tagName).toBe(tag)
    expect(el.className).toBe(className)
    expect(el.textContent).toBe('words')
  })
})

describe('ToolbarDivider', () => {
  it.each<readonly [ToolbarDividerVariant, string]>([['bar', 'bg-border h-6 w-px']])(
    'draws %s as an empty rule',
    (variant, className) => {
      const { container } = render(<ToolbarDivider variant={variant} aria-hidden="true" />)
      const el = container.firstElementChild as HTMLElement
      expect(el.className).toBe(className)
      expect(el.childElementCount).toBe(0)
      expect(el.getAttribute('aria-hidden')).toBe('true')
    }
  )
})

describe('FilterPill', () => {
  it('is the role pill with an icon clear button', () => {
    const onClick = vi.fn()
    const { container, getByLabelText } = render(
      <FilterPill
        variant="usersRole"
        data-testid="role-filter"
        clear={{ type: 'button', 'aria-label': 'Clear role', onClick }}
      >
        Admin
      </FilterPill>
    )
    const span = container.firstElementChild as HTMLElement
    expect(span.tagName).toBe('SPAN')
    expect(span.className).toBe(
      'bg-primary/12 text-primary inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm'
    )
    expect(span.getAttribute('data-testid')).toBe('role-filter')
    expect(span.firstChild?.textContent).toBe('Admin')
    const btn = getByLabelText('Clear role')
    expect(btn.hasAttribute('class')).toBe(false)
    expect(btn.querySelector('svg')?.getAttribute('class')).toContain('h-3.5 w-3.5')
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
