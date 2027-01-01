import { describe, expect, it } from 'vitest'

import { MENU_CARD, MENU_DIVIDER, menuItemClass, type MenuItemVariant } from './menuStyles'
import { entries } from './registry/overlays'

/** The owner's pick of 2026-12-31 ("Medium"): 7px above and below, 14px text, 10px at the sides and to the icon. */
const ROW = ['px-2.5', 'py-[7px]', 'gap-2.5', 'text-sm', 'font-medium', 'rounded-md']
const ROWS: readonly MenuItemVariant[] = ['item', 'muted', 'warn', 'danger', 'program']
const BOXES: readonly MenuItemVariant[] = ['map-writein', 'map-family']

describe('menuItemClass', () => {
  it.each(ROWS)('%s is the one medium row', (variant) => {
    expect(menuItemClass(variant).split(' ')).toEqual(expect.arrayContaining(ROW))
  })

  it('a row lights up under the pointer, and Sign Out does so in red', () => {
    for (const v of ['item', 'muted', 'warn'] as const)
      expect(menuItemClass(v).split(' ')).toContain('hover:bg-muted')
    expect(menuItemClass('danger')).toContain('hover:bg-red-50')
    expect(menuItemClass('danger')).not.toContain('hover:bg-muted')
  })

  it('a colour that warns has its partner in dark', () => {
    expect(menuItemClass('warn')).toContain('dark:text-amber-400')
    expect(menuItemClass('danger')).toContain('dark:text-red-400')
  })

  it('a program brings its own colours, so the row sets none', () => {
    expect(menuItemClass('program')).not.toMatch(/text-foreground|hover:/)
    expect(menuItemClass('program', 'bg-forest-50')).toBe(
      `${menuItemClass('program')} bg-forest-50`
    )
  })

  it('a heading stands in line with the rows under it', () => {
    expect(menuItemClass('heading').split(' ')).toContain('px-2.5')
  })

  it('every row is final in the registry; the two boxes on the map still wait', () => {
    for (const v of [...ROWS, 'heading' as const, ...BOXES])
      expect(
        entries.find((x) => x.id === `popover.item-${v}`),
        v
      ).toMatchObject({
        export: 'menuItemClass',
        variant: v,
        status: BOXES.includes(v) ? 'provisional' : 'final',
      })
    expect(entries.filter((e) => e.export === 'menuItemClass')).toHaveLength(8)
  })
})

describe('the card and the line between groups', () => {
  it('is white in light, the card colour in dark, with a thin border and 6px inside', () => {
    expect(MENU_CARD.split(' ')).toEqual(
      expect.arrayContaining(['bg-card', 'border', 'border-border', 'rounded-xl', 'p-1.5'])
    )
  })

  it('is one line, 6px from the rows on both sides', () => {
    expect(MENU_DIVIDER).toBe('bg-border my-1.5 h-px flex-none')
    expect(entries.filter((e) => e.export === 'MENU_DIVIDER')).toMatchObject([{ status: 'final' }])
  })
})
