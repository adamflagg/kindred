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

const ROWS: ReadonlyArray<readonly [ToolbarRowVariant, readonly string[]]> = [
  ['requestsHead', ['border-border border-b p-3 sm:p-4', 'flex items-center gap-3']],
  ['requestsFilters', ['border-border border-b px-4 py-2', 'flex flex-wrap items-center gap-4']],
  [
    'bulkRequests',
    [
      'fixed right-0 bottom-0 left-0 z-50 bg-background/95 border-border border-t shadow-lg backdrop-blur-sm transition-transform duration-300 ease-out will-change-transform',
      'mx-auto max-w-7xl px-4 py-3 sm:px-6',
      'flex items-center justify-between gap-4',
    ],
  ],
  [
    'heroBand',
    [
      'from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-6 py-5',
      'flex flex-col gap-3 sm:flex-row sm:items-center',
    ],
  ],
  [
    'areaBand',
    ['border-border/50 border-b py-2.5', 'flex flex-wrap items-center justify-between gap-4'],
  ],
  [
    'graphHead',
    ['border-border relative z-30 border-b px-4 py-2', 'flex items-center justify-between gap-3'],
  ],
  ['scenarioFilter', ['mb-4 flex items-center gap-2']],
  ['scenarioFilterWrap', ['mb-4 flex flex-wrap items-center gap-2']],
  [
    'bulkLock',
    [
      'bg-background shadow-lodge-lg fixed right-0 bottom-0 left-0 z-40 border-t',
      'container mx-auto px-4 py-3',
      'flex items-center justify-between gap-4',
    ],
  ],
  ['solverFilters', ['relative mb-4 flex items-center gap-3 text-sm']],
  [
    'pipelineCard',
    ['card-lodge bg-parchment-100/30 dark:bg-bark-900/20 p-3', 'flex flex-wrap items-center gap-3'],
  ],
  [
    'parseCard',
    ['card-lodge bg-parchment-100/50 dark:bg-bark-900/30 flex flex-wrap items-center gap-4 p-4'],
  ],
  ['roster', ['mb-3 flex flex-wrap items-center justify-between gap-3']],
  [
    'bulkFriend',
    [
      'bg-background shadow-lodge-lg fixed right-0 bottom-0 left-0 z-40 border-t',
      'container mx-auto px-4 py-3',
      'flex flex-wrap items-center justify-between gap-4',
    ],
  ],
  ['velocityCard', ['card-lodge p-4', 'flex flex-wrap items-start justify-between gap-4']],
  ['geoLayers', ['flex flex-wrap items-center gap-x-4 gap-y-2']],
  ['zoom', ['mb-3 flex flex-wrap items-center gap-3 text-sm']],
  ['drillDown', ['border-border flex items-center gap-3 border-b px-6 py-3']],
  [
    'syncCard',
    [
      'bg-card border-border shadow-lodge-sm overflow-hidden rounded-xl border',
      'flex flex-col gap-4 p-3 sm:p-4 lg:flex-row lg:items-center',
    ],
  ],
  [
    'syncWell',
    [
      'bg-muted/50 dark:bg-muted/30 border-border/50 flex items-center gap-2 rounded-xl border p-1.5',
    ],
  ],
  ['syncChecks', ['lg:border-border/50 flex items-center gap-4 lg:border-l lg:pl-4']],
  ['syncPipeline', ['flex items-center justify-between gap-3']],
  [
    'auditCard',
    [
      'bg-card border-border shadow-lodge-sm flex flex-wrap items-center gap-2.5 rounded-xl border p-3',
    ],
  ],
  ['auditCountLine', ['text-muted-foreground flex justify-between px-0.5 pt-2 text-sm']],
  ['users', ['flex flex-wrap items-center gap-2.5']],
  ['rolesHead', ['mb-3 flex items-center justify-between gap-3']],
  [
    'floatingSave',
    [
      'animate-in slide-in-from-bottom-4 fixed right-4 bottom-4 z-50 flex items-center gap-3 duration-200 sm:right-6 sm:bottom-6',
    ],
  ],
  ['introActions', ['flex flex-wrap items-center justify-between gap-3']],
  ['aliasesFilter', ['mb-3 flex items-center gap-3']],
  [
    'floatingBulk',
    [
      'animate-in slide-in-from-bottom-4 border-forest-300 bg-forest-50 dark:border-forest-600 dark:bg-forest-800 fixed right-4 bottom-4 z-50 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 shadow-lg duration-200 sm:right-6 sm:bottom-6',
    ],
  ],
  ['geoFooter', ['border-border bg-muted/30 flex items-center justify-between border-t px-4 py-2']],
  ['kitBare', [KIT_TOOLBAR]],
]

const TEXTS: ReadonlyArray<readonly [ToolbarTextVariant, string, string]> = [
  ['requestsTitle', 'H2', 'font-display text-foreground hidden text-lg font-semibold sm:block'],
  ['requestsCount', 'DIV', 'text-muted-foreground hidden flex-shrink-0 text-xs sm:block'],
  ['chipGroupLabel', 'SPAN', 'text-muted-foreground text-xs font-semibold'],
  ['bulkCount', 'DIV', 'text-foreground flex items-center gap-2 text-sm font-medium'],
  ['bulkPreview', 'SPAN', 'text-muted-foreground hidden truncate text-sm sm:block'],
  [
    'graphTitle',
    'H3',
    'font-display text-foreground flex min-w-0 shrink items-center gap-2 font-semibold',
  ],
  ['filterLabelSm', 'SPAN', 'text-muted-foreground mr-2 text-sm'],
  ['selectedCount', 'SPAN', 'font-medium'],
  ['mutedSm', 'SPAN', 'text-muted-foreground text-sm'],
  ['dangerSm', 'SPAN', 'text-destructive text-sm'],
  ['dangerLine', 'DIV', 'text-destructive flex items-center gap-2 text-sm'],
  ['controlLabelXs', 'LABEL', 'text-muted-foreground text-xs font-medium'],
  ['filtersHead', 'DIV', 'text-forest-600 dark:text-forest-400 flex items-center gap-2'],
  ['semiboldSm', 'SPAN', 'text-sm font-semibold'],
  ['countSm', 'SPAN', 'text-muted-foreground text-sm tabular-nums'],
  ['groupHeading', 'H3', 'text-foreground mb-2 text-sm font-medium'],
  ['hintXs', 'P', 'text-muted-foreground mt-1 text-xs'],
  ['muted', 'SPAN', 'text-muted-foreground'],
  ['flabel', 'SPAN', KIT_FLABEL],
  ['seasonLine', 'P', 'text-muted-foreground text-sm whitespace-nowrap'],
  ['auditHint', 'P', 'text-muted-foreground px-0.5 text-xs'],
  ['intro', 'P', 'text-muted-foreground max-w-2xl text-sm'],
  ['mutedXs', 'SPAN', 'text-muted-foreground text-xs'],
  ['selectedCountSemibold', 'SPAN', 'text-foreground text-sm font-semibold tabular-nums'],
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
        variant="bulkRequests"
        className="translate-y-full"
        role="toolbar"
        data-app-chrome=""
        style={{ top: 1 }}
      >
        x
      </ToolbarRow>
    )
    const outer = container.firstElementChild as HTMLElement
    expect(outer.className.endsWith(' translate-y-full')).toBe(true)
    expect(outer.getAttribute('role')).toBe('toolbar')
    expect(outer.hasAttribute('data-app-chrome')).toBe(true)
    expect(outer.style.top).toBe('1px')
    expect(outer.firstElementChild?.className).not.toContain('translate-y-full')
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

  it('forwards htmlFor on controlLabelXs', () => {
    const { container } = render(
      <ToolbarText variant="controlLabelXs" htmlFor="zoom">
        Zoom:
      </ToolbarText>
    )
    expect(container.firstElementChild?.getAttribute('for')).toBe('zoom')
  })
})

describe('ToolbarDivider', () => {
  it.each<readonly [ToolbarDividerVariant, string]>([
    ['bar', 'bg-border h-6 w-px'],
    ['well', 'bg-border/50 h-6 w-px'],
    ['geo', 'bg-border hidden h-5 w-px sm:block'],
  ])('draws %s as an empty rule', (variant, className) => {
    const { container } = render(<ToolbarDivider variant={variant} aria-hidden="true" />)
    const el = container.firstElementChild as HTMLElement
    expect(el.className).toBe(className)
    expect(el.childElementCount).toBe(0)
    expect(el.getAttribute('aria-hidden')).toBe('true')
  })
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
