import type {
  AriaRole,
  CSSProperties,
  MouseEventHandler,
  ReactElement,
  ReactNode,
  Ref,
} from 'react'

import { MENU_CARD, MENU_FRAME } from './menuStyles'

/**
 * The frame of a floating card whose position the caller computes. `holders`, `context-menu` and `optimize-menu` are
 * menus, so they are the kit's one menu card; the rest are provisional (capture C1).
 * Look only: it never portals, never positions and owns no outside-click or Escape logic. Callers keep
 * `createPortal` and pass their computed `style`.
 */
export type PopoverCardVariant =
  'note' | 'holders' | 'friend-group' | 'map' | 'context-menu' | 'optimize-menu'

const CARD: Readonly<Record<Exclude<PopoverCardVariant, 'optimize-menu'>, string>> = {
  note: 'animate-scale-in fixed z-[80]',
  holders: `${MENU_CARD} fixed z-50`,
  'friend-group':
    'border-border/60 bg-popover pointer-events-none fixed z-[100] min-w-[200px] rounded-lg border p-3 shadow-lg',
  map: 'bg-card shadow-lodge-sm max-w-[15rem] rounded-xl border-2 p-2',
  'context-menu': `${MENU_CARD} animate-scale-in fixed z-[9999]`,
}

const OPTIMIZE_OUTER =
  'animate-in fade-in slide-in-from-top-2 fixed z-[9999] flex flex-col duration-200'
const OPTIMIZE_CARD = `${MENU_FRAME} overflow-x-hidden overflow-y-auto`

export interface PopoverCardProps {
  variant: PopoverCardVariant
  children: ReactNode
  ref?: Ref<HTMLDivElement>
  /** The caller's computed position, as today. */
  style?: CSSProperties
  role?: AriaRole
  'aria-label'?: string
  'data-testid'?: string
  /** `holders` only: appends `invisible` while the card is clipped. */
  invisible?: boolean
  onMouseDown?: MouseEventHandler<HTMLDivElement>
}

export function PopoverCard({
  variant,
  children,
  ref,
  style,
  role,
  'aria-label': ariaLabel,
  'data-testid': testId,
  invisible,
  onMouseDown,
}: PopoverCardProps): ReactElement {
  if (variant === 'optimize-menu') {
    return (
      <div
        ref={ref}
        role={role}
        aria-label={ariaLabel}
        data-testid={testId}
        className={OPTIMIZE_OUTER}
        style={style}
        onMouseDown={onMouseDown}
      >
        <div className={OPTIMIZE_CARD}>{children}</div>
      </div>
    )
  }

  const className = variant === 'holders' && invisible ? `${CARD.holders} invisible` : CARD[variant]
  return (
    <div
      ref={ref}
      role={role}
      aria-label={ariaLabel}
      data-testid={testId}
      data-note-popover={variant === 'note' ? true : undefined}
      data-map-popover={variant === 'map' ? true : undefined}
      data-context-menu={variant === 'context-menu' ? true : undefined}
      className={className}
      style={style}
      onMouseDown={onMouseDown}
    >
      {children}
    </div>
  )
}
