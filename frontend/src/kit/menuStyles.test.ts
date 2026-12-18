import { describe, expect, it } from 'vitest'

import {
  menuDividerClass,
  menuItemClass,
  type MenuDividerVariant,
  type MenuItemVariant,
} from './menuStyles'
import { entries } from './registry/overlays'

const ITEMS: Array<[MenuItemVariant, string]> = [
  [
    'account',
    'hover:bg-muted/50 text-foreground flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors',
  ],
  [
    'account-muted',
    'hover:bg-muted/50 text-muted-foreground flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors',
  ],
  [
    'account-danger',
    'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20',
  ],
  [
    'program',
    'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors',
  ],
  [
    'view-as',
    'hover:bg-muted/50 text-foreground flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition-colors',
  ],
  [
    'view-as-heading',
    'text-muted-foreground flex-shrink-0 px-3 pt-1.5 pb-1 text-xs font-bold tracking-wider uppercase',
  ],
  [
    'context',
    'hover:bg-muted/50 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors',
  ],
  [
    'context-warn',
    'hover:bg-muted/50 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-amber-600 transition-colors',
  ],
  [
    'context-split',
    'hover:bg-muted/50 flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm transition-colors',
  ],
  ['graph-export', 'hover:bg-muted text-foreground block w-full px-3 py-2 text-left text-sm'],
  [
    'graph-option',
    'hover:bg-muted flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm',
  ],
  [
    'map-writein',
    'bg-card flex w-full flex-col items-start gap-0.5 rounded-md border px-1.5 py-1 text-left',
  ],
  [
    'map-family',
    'bg-card hover:bg-muted/60 flex w-full flex-col items-start gap-0.5 rounded-md border px-1.5 py-1 text-left',
  ],
]

const DIVIDERS: Array<[MenuDividerVariant, string]> = [
  ['nav', 'bg-border my-2 h-px'],
  ['context', 'border-border my-1 border-t'],
  ['view-as', 'bg-border my-1.5 h-px'],
  ['view-as-fixed', 'bg-border my-1.5 h-px flex-shrink-0'],
]

describe('menuItemClass', () => {
  it.each(ITEMS)("%s is today's string", (variant, classes) => {
    expect(menuItemClass(variant)).toBe(classes)
  })

  it('account appends bg-muted/50 when given', () => {
    expect(menuItemClass('account', 'bg-muted/50')).toBe(`${ITEMS[0]![1]} bg-muted/50`)
  })

  it("program appends the module's own classes", () => {
    expect(menuItemClass('program', 'bg-forest-50 text-forest-800')).toBe(
      `${ITEMS[3]![1]} bg-forest-50 text-forest-800`
    )
  })

  it('every MenuItemVariant has an overlays registry entry', () => {
    for (const [v] of ITEMS) {
      const e = entries.find((x) => x.id === `popover.item-${v}`)
      expect(e, v).toBeDefined()
      expect(e).toMatchObject({ export: 'menuItemClass', variant: v, status: 'provisional' })
    }
  })
})

describe('menuDividerClass', () => {
  it.each(DIVIDERS)("%s is today's string", (variant, classes) => {
    expect(menuDividerClass(variant)).toBe(classes)
  })

  it('every divider variant has an overlays registry entry', () => {
    for (const [v] of DIVIDERS) {
      const e = entries.find((x) => x.id === `popover.divider-${v}`)
      expect(e, v).toBeDefined()
      expect(e).toMatchObject({ export: 'menuDividerClass', variant: v, status: 'provisional' })
    }
  })
})
