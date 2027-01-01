import type { CSSProperties, ReactElement, ReactNode, Ref } from 'react'

import { MENU_CARD, MENU_FRAME } from './menuStyles'

/**
 * The floating frame that hangs off its trigger. A menu is the kit's one card (`MENU_CARD`) in its own place; the
 * last four hold settings, a form or a status and keep their own look (capture C1, provisional). Look only: open
 * state, Escape and outside-click stay with the caller.
 */
export type MenuPanelVariant =
  | 'nav-left'
  | 'nav-right'
  | 'view-as'
  | 'view-as-low'
  | 'graph-display'
  | 'graph-export'
  | 'graph-filter'
  | 'context-submenu'
  | 'csv-pipeline'
  | 'scenario-editor'
  | 'solver-columns'
  | 'hub-tip'

const PANEL: Readonly<
  Record<Exclude<MenuPanelVariant, 'scenario-editor' | 'context-submenu'>, string>
> = {
  'nav-left': `${MENU_CARD} animate-scale-in absolute top-full left-0 z-50 mt-2 w-52`,
  'nav-right': `${MENU_CARD} animate-scale-in absolute top-full right-0 z-50 mt-2 w-64`,
  'view-as': `${MENU_CARD} animate-scale-in absolute top-full right-0 z-50 mt-2 flex max-h-[calc(100vh-5rem)] w-72 flex-col`,
  'view-as-low': `${MENU_CARD} animate-scale-in absolute top-full right-0 z-50 mt-[4.6rem] flex max-h-[calc(100vh-5rem)] w-72 flex-col`,
  'graph-display': `${MENU_CARD} absolute right-0 z-30 mt-1 w-56`,
  'graph-export': `${MENU_CARD} absolute right-0 z-30 mt-1 w-44`,
  'graph-filter': `${MENU_FRAME} absolute top-full right-0 z-30 mt-1 w-80 overflow-hidden`,
  'csv-pipeline':
    'absolute top-full right-0 z-50 mt-1 w-72 rounded-xl border border-border bg-card p-3 shadow-lodge',
  'solver-columns':
    'absolute top-[calc(100%+6px)] right-0 z-20 w-[620px] rounded-xl border border-border bg-card text-foreground p-3 shadow-lodge-lg',
  'hub-tip':
    'card-lodge shadow-lodge-lg animate-fade-in absolute bottom-full left-0 mb-2 w-64 p-3 text-sm',
}

const SCENARIO_EDITOR = 'absolute top-full z-30 mt-1 shadow-lg rounded-[10px]'

const SUBMENU_SIDE = { left: 'left-full ml-1', right: 'right-full mr-1' }

export interface MenuPanelProps {
  variant: MenuPanelVariant
  children: ReactNode
  ref?: Ref<HTMLDivElement>
  role?: 'menu' | 'dialog' | 'region'
  'aria-label'?: string
  'data-testid'?: string
  style?: CSSProperties
  /**
   * `scenario-editor`: which edge the panel hangs from. `context-submenu`: 'right' flies out to the
   * left of its row. Default 'left'.
   */
  align?: 'left' | 'right'
}

export function MenuPanel({
  variant,
  children,
  ref,
  role,
  'aria-label': ariaLabel,
  'data-testid': testId,
  style,
  align = 'left',
}: MenuPanelProps): ReactElement {
  let className: string
  if (variant === 'scenario-editor') {
    className = `${SCENARIO_EDITOR} ${align === 'right' ? 'right-0' : 'left-0'}`
  } else if (variant === 'context-submenu') {
    className = `${MENU_CARD} animate-scale-in absolute ${SUBMENU_SIDE[align]} min-w-[160px]`
  } else {
    className = PANEL[variant]
  }
  return (
    <div
      ref={ref}
      role={role}
      aria-label={ariaLabel}
      data-testid={testId}
      className={className}
      style={style}
    >
      {children}
    </div>
  )
}
