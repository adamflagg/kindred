/**
 * Menu row and divider classes (capture C1, provisional). Class-function exports live in a `.ts` file so the
 * `.tsx` kit files export components only (Fast Refresh).
 */
export type MenuItemVariant =
  | 'account'
  | 'account-muted'
  | 'account-danger'
  | 'program'
  | 'view-as'
  | 'view-as-heading'
  | 'context'
  | 'context-warn'
  | 'context-split'
  | 'graph-export'
  | 'graph-option'
  | 'map-writein'
  | 'map-family'

const ITEM: Readonly<Record<MenuItemVariant, string>> = {
  account:
    'hover:bg-muted/50 text-foreground flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors',
  'account-muted':
    'hover:bg-muted/50 text-muted-foreground flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors',
  'account-danger':
    'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20',
  program:
    'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors',
  'view-as':
    'hover:bg-muted/50 text-foreground flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition-colors',
  'view-as-heading':
    'text-muted-foreground flex-shrink-0 px-3 pt-1.5 pb-1 text-xs font-bold tracking-wider uppercase',
  context:
    'hover:bg-muted/50 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors',
  'context-warn':
    'hover:bg-muted/50 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-amber-600 transition-colors',
  'context-split':
    'hover:bg-muted/50 flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm transition-colors',
  'graph-export': 'hover:bg-muted text-foreground block w-full px-3 py-2 text-left text-sm',
  'graph-option':
    'hover:bg-muted flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm',
  'map-writein':
    'bg-card flex w-full flex-col items-start gap-0.5 rounded-md border px-1.5 py-1 text-left',
  'map-family':
    'bg-card hover:bg-muted/60 flex w-full flex-col items-start gap-0.5 rounded-md border px-1.5 py-1 text-left',
}

/** A menu row's classes; `extra` is appended (the active fill, or a program's own active/inactive classes). */
export function menuItemClass(variant: MenuItemVariant, extra?: string): string {
  return extra ? `${ITEM[variant]} ${extra}` : ITEM[variant]
}

export type MenuDividerVariant = 'nav' | 'context' | 'view-as' | 'view-as-fixed'

const DIVIDER: Readonly<Record<MenuDividerVariant, string>> = {
  nav: 'bg-border my-2 h-px',
  context: 'border-border my-1 border-t',
  'view-as': 'bg-border my-1.5 h-px',
  'view-as-fixed': 'bg-border my-1.5 h-px flex-shrink-0',
}

export function menuDividerClass(variant: MenuDividerVariant): string {
  return DIVIDER[variant]
}
