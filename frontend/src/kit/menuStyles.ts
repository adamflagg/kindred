/**
 * The one look of every menu (owner, 2026-12-31: "Medium"): its card, its rows and the line between groups. What
 * opens from a picker is a list, not a menu, and keeps its own smaller size (`Picker`). Class exports live in a
 * `.ts` file so the `.tsx` kit files export components only (Fast Refresh).
 */

/** The card with no room inside, for a panel whose own sections run from side to side. */
export const MENU_FRAME =
  'border-border bg-card text-foreground rounded-xl border shadow-[0_8px_24px_hsl(var(--shadow-color)/0.16),0_2px_6px_hsl(var(--shadow-color)/0.08)]'

/** The card of a menu's rows. Where it hangs and how wide it is come from `MenuPanel` or `PopoverCard`. */
export const MENU_CARD = `${MENU_FRAME} p-1.5`

/** The line between two groups of rows. */
export const MENU_DIVIDER = 'bg-border my-1.5 h-px flex-none'

export type MenuItemVariant =
  | 'item'
  | 'muted'
  | 'warn'
  | 'danger'
  /** The row with no colours of its own: a program brings them. */
  | 'program'
  | 'heading'
  | 'map-writein'
  | 'map-family'

/** 7px above and below the words, 14px words, 10px to the 16px icon and to the sides. */
const ROW =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-[7px] text-left text-sm font-medium transition-colors'

const ITEM: Readonly<Record<MenuItemVariant, string>> = {
  item: `${ROW} hover:bg-muted text-foreground`,
  muted: `${ROW} hover:bg-muted text-muted-foreground`,
  warn: `${ROW} hover:bg-muted text-amber-600 dark:text-amber-400`,
  danger: `${ROW} text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20`,
  program: ROW,
  heading:
    'text-muted-foreground flex-shrink-0 px-2.5 pt-1.5 pb-1 text-xs font-bold tracking-wider uppercase',
  // The families and write-ins listed on the map's cabin card: bordered boxes, not menu rows (capture C1, provisional).
  'map-writein':
    'bg-card flex w-full flex-col items-start gap-0.5 rounded-md border px-1.5 py-1 text-left',
  'map-family':
    'bg-card hover:bg-muted/60 flex w-full flex-col items-start gap-0.5 rounded-md border px-1.5 py-1 text-left',
}

/** A menu row's classes; `extra` is appended (the active fill, or a program's own active/inactive classes). */
export function menuItemClass(variant: MenuItemVariant, extra?: string): string {
  return extra ? `${ITEM[variant]} ${extra}` : ITEM[variant]
}
