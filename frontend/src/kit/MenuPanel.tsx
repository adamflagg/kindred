import type { CSSProperties, ReactElement, ReactNode, Ref } from 'react'

/**
 * Menu panels (capture C1, provisional): the floating frame of a dropdown menu, popover or tip that hangs
 * off its trigger. Look only: open state, Escape and outside-click stay with the caller.
 */
export type MenuPanelVariant =
  | 'nav-left'
  | 'nav-right'
  | 'view-as'
  | 'view-as-low'
  | 'graph-display'
  | 'graph-export'
  | 'graph-filter'
  | 'csv-pipeline'
  | 'scenario'
  | 'scenario-editor'
  | 'context-submenu'
  | 'solver-columns'
  | 'hub-tip'

const PANEL: Readonly<
  Record<Exclude<MenuPanelVariant, 'scenario' | 'scenario-editor' | 'context-submenu'>, string>
> = {
  'nav-left':
    'card-lodge shadow-lodge-lg animate-scale-in absolute top-full left-0 z-50 mt-2 w-52 p-2',
  'nav-right':
    'card-lodge shadow-lodge-lg animate-scale-in absolute top-full right-0 z-50 mt-2 w-64 p-2',
  'view-as':
    'card-lodge shadow-lodge-lg animate-scale-in text-foreground absolute top-full right-0 z-50 mt-2 flex max-h-[calc(100vh-5rem)] w-72 flex-col p-2',
  'view-as-low':
    'card-lodge shadow-lodge-lg animate-scale-in text-foreground absolute top-full right-0 z-50 mt-[4.6rem] flex max-h-[calc(100vh-5rem)] w-72 flex-col p-2',
  'graph-display':
    'border-border bg-card shadow-lodge-md absolute right-0 z-30 mt-1 w-52 overflow-hidden rounded-xl border p-2',
  'graph-export':
    'border-border bg-card shadow-lodge-md absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-xl border',
  'graph-filter':
    'border-border bg-background absolute top-full right-0 z-30 mt-1 w-80 overflow-hidden rounded-lg border shadow-lg',
  'csv-pipeline':
    'absolute top-full right-0 z-50 mt-1 w-72 rounded-xl border border-border bg-card p-3 shadow-lodge',
  'solver-columns':
    'absolute top-[calc(100%+6px)] right-0 z-20 w-[620px] rounded-xl border border-border bg-card text-foreground p-3 shadow-lodge-lg',
  'hub-tip':
    'card-lodge shadow-lodge-lg animate-fade-in absolute bottom-full left-0 mb-2 w-64 p-3 text-sm',
}

const SCENARIO = 'absolute top-full z-30 mt-1 shadow-lg'
const SCENARIO_CARD = 'bg-card border-border rounded-lg border p-2'
const SCENARIO_EDITOR_CARD = 'rounded-[10px]'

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
   * `scenario` and `scenario-editor`: which edge the panel hangs from. `context-submenu`: 'right' flies out to the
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
  if (variant === 'scenario' || variant === 'scenario-editor') {
    const look = variant === 'scenario-editor' ? SCENARIO_EDITOR_CARD : SCENARIO_CARD
    className = `${SCENARIO} ${look} ${align === 'right' ? 'right-0' : 'left-0'}`
  } else if (variant === 'context-submenu') {
    className = `card-lodge shadow-lodge-lg animate-scale-in absolute ${SUBMENU_SIDE[align]} min-w-[160px] p-1`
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
