import type { LucideIcon } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { Link, NavLink, type To } from 'react-router'

import { KIT_TAB_ACTIVE, KIT_TAB_IDLE, KIT_TABBAR } from './tokens'

/**
 * A page tab: a tab is a place, a route or a panel of the page. Captured (C1) from fourteen hand-written tab looks;
 * each look draws exactly the classes its call sites drew, so none is a design choice yet (C2 merges them).
 */
export type PageTabLook =
  | 'pill'
  | 'pill-session'
  | 'sub'
  | 'raised'
  | 'on-band'
  | 'on-band-icon'
  | 'underline-forest'
  | 'underline-filled'
  | 'underline-blue'
  | 'underline-amber'
  | 'fold'
  | 'jump'
  | 'tint-strip'
  | 'tint-side'

interface DataAttrs {
  [key: `data-${string}`]: string | boolean | undefined
}

interface PageTabBase extends DataAttrs {
  look: PageTabLook
  children: ReactNode
  /** Drawn before the label, sized per look; never for underline-forest/-blue/-amber, fold, jump. */
  icon?: LucideIcon | undefined
  /** Drawn after the label in the look's own markup; looks pill, on-band, tint-strip only. */
  count?: number | undefined
  /** tint-side only: the second line under the label. */
  meta?: ReactNode
  title?: string | undefined
}

export type PageTabProps = PageTabBase &
  (
    | { to: To; active: boolean; 'aria-current'?: 'page' | undefined } // <Link>
    | { to: To; active: 'route' } // <NavLink>, the router decides
    | {
        to?: undefined
        active: boolean
        onClick: () => void // <button>
        type?: 'button'
        role?: 'tab'
        id?: string
        disabled?: boolean
        'aria-selected'?: boolean
        'aria-controls'?: string
        'aria-label'?: string
      }
  )

interface LookClasses {
  on: string
  off: string
}

const PILL =
  'flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-200'
const SUB =
  'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200'
const RAISED =
  'flex flex-1 items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-semibold transition-colors sm:flex-none sm:px-5 sm:text-base'
const ON_BAND =
  'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors'
const ON_BAND_ICON =
  'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-all'
const UNDERLINE_FOREST =
  'relative -mb-px inline-flex items-center gap-2 rounded-t-lg border-b-2 px-5 py-3 font-medium transition-all duration-200'
const UNDERLINE_FILLED =
  'flex items-center gap-2 rounded-t-lg px-4 py-2.5 text-sm font-medium transition-colors'
const UNDERLINE_BLUE = 'border-b-2 px-3 py-2 text-sm font-medium transition-colors'
const UNDERLINE_AMBER = 'px-4 py-2 text-sm font-medium transition-colors'
const FOLD =
  'inline-flex items-baseline gap-2 whitespace-nowrap rounded-lg border px-2.5 py-[5px] text-[13.5px] font-bold text-foreground cursor-pointer'
const JUMP =
  'inline-flex h-5 items-center gap-1 rounded-md px-2 text-xs leading-4 whitespace-nowrap no-underline'
const TINT_STRIP =
  'flex flex-shrink-0 items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors'
const TINT_SIDE = 'block w-full rounded-lg px-4 py-3.5 text-left transition-colors'
const TINT_ON = 'bg-forest-100 dark:bg-forest-900/40 text-forest-800 dark:text-forest-200'

const LOOK: Readonly<Record<PageTabLook, LookClasses>> = {
  // The kit's own tab look: no copy, the tokens are the strings.
  pill: { on: KIT_TAB_ACTIVE, off: KIT_TAB_IDLE },
  'pill-session': {
    on: `${PILL} bg-primary text-primary-foreground shadow-lodge-sm`,
    // forest-950 emits no dark hover rule (the scale stops at 900): kept as it was written
    off: `${PILL} text-muted-foreground hover:text-foreground hover:bg-forest-50/50 dark:hover:bg-forest-950/30`,
  },
  sub: {
    on: `${SUB} bg-primary text-primary-foreground shadow-lodge-sm`,
    off: `${SUB} text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80`,
  },
  raised: {
    on: `${RAISED} bg-card text-forest-800 dark:text-forest-200 shadow-sm`,
    off: `${RAISED} text-muted-foreground hover:text-foreground`,
  },
  'on-band': {
    on: `${ON_BAND} bg-white text-forest-800 shadow-sm`,
    off: `${ON_BAND} text-forest-200 hover:bg-white/10`,
  },
  'on-band-icon': {
    on: `${ON_BAND_ICON} text-forest-800 bg-white`,
    off: `${ON_BAND_ICON} text-white/70 hover:bg-white/10 hover:text-white`,
  },
  'underline-forest': {
    on: `${UNDERLINE_FOREST} border-forest-500 text-forest-700 dark:text-forest-400 bg-forest-50/50 dark:bg-forest-900/20`,
    off: `${UNDERLINE_FOREST} border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200`,
  },
  'underline-filled': {
    on: `${UNDERLINE_FILLED} bg-forest-100 text-forest-800 dark:bg-forest-800 dark:text-forest-200 border-forest-500 border-b-2`,
    off: `${UNDERLINE_FILLED} text-muted-foreground hover:bg-muted hover:text-foreground border-b-2 border-transparent`,
  },
  'underline-blue': {
    on: `${UNDERLINE_BLUE} border-blue-500 text-blue-700 dark:text-blue-400`,
    off: `${UNDERLINE_BLUE} text-muted-foreground hover:text-foreground border-transparent`,
  },
  'underline-amber': {
    on: `${UNDERLINE_AMBER} border-b-2 border-amber-500 text-amber-700 dark:text-amber-400`,
    off: `${UNDERLINE_AMBER} text-bark-500 hover:text-bark-700 dark:text-bark-400 dark:hover:text-bark-200`,
  },
  fold: {
    on: `${FOLD} bg-forest-100 border-forest-700/25 dark:bg-forest-900/40 dark:border-forest-300/30`,
    off: `${FOLD} border-transparent hover:bg-muted/50`,
  },
  jump: {
    on: `${JUMP} bg-primary text-primary-foreground font-semibold`,
    off: `${JUMP} text-muted-foreground hover:text-foreground font-medium`,
  },
  'tint-strip': {
    on: `${TINT_STRIP} ${TINT_ON}`,
    off: `${TINT_STRIP} bg-muted/50 dark:bg-muted text-muted-foreground hover:bg-muted`,
  },
  'tint-side': {
    on: `${TINT_SIDE} ${TINT_ON}`,
    off: `${TINT_SIDE} text-muted-foreground hover:bg-muted/50 dark:hover:bg-muted`,
  },
}

/** Icon size per look; looks absent here never draw an icon. */
const ICON_SIZE: Partial<Record<PageTabLook, string>> = {
  pill: 'h-4 w-4',
  'pill-session': 'h-4 w-4',
  sub: 'h-3.5 w-3.5',
  raised: 'h-4 w-4 sm:h-5 sm:w-5',
  'on-band': 'h-4 w-4',
  'on-band-icon': 'h-4 w-4',
  'underline-filled': 'h-4 w-4',
  'tint-strip': 'h-4 w-4',
  'tint-side': 'h-5 w-5',
}

export type PageTabBarLook =
  | 'row'
  | 'row-top'
  | 'rule-row'
  | 'sub-rule'
  | 'sub-well'
  | 'raised-well'
  | 'on-band'
  | 'on-band-well'
  | 'underline-forest-rule'
  | 'underline-forest'
  | 'underline-filled'
  | 'underline-blue'
  | 'underline-amber'
  | 'fold'
  | 'jump-bar'
  | 'jump'
  | 'tint-strip'
  | 'tint-side'

/** The element around a row of tabs, one string per look a call site drew. */
// eslint-disable-next-line react-refresh/only-export-components -- class maps for the bars around the tabs, kept beside the tab they frame
export const PAGE_TAB_BAR: Readonly<Record<PageTabBarLook, string>> = {
  row: 'flex flex-wrap items-center gap-1.5',
  'row-top': 'flex flex-wrap gap-1.5',
  'rule-row': `${KIT_TABBAR} flex flex-wrap items-center gap-1`,
  'sub-rule': 'border-border/50 border-b py-2.5',
  'sub-well':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex w-fit items-center gap-1 rounded-xl border p-1',
  'raised-well':
    'bg-muted/50 dark:bg-muted flex w-full flex-wrap gap-1.5 rounded-lg p-1.5 sm:w-fit',
  'on-band': 'flex flex-wrap gap-1',
  'on-band-well': 'flex items-center gap-2 rounded-xl bg-white/10 p-1',
  'underline-forest-rule': 'border-border/70 mb-5 border-b',
  'underline-forest': 'flex gap-1 text-sm',
  'underline-filled': 'border-border flex items-center gap-1 border-b px-4',
  'underline-blue': 'border-border flex gap-1 border-b',
  'underline-amber': 'border-bark-200 dark:border-bark-700 flex border-b px-6',
  fold: '-mx-1.5 -my-1 flex flex-wrap items-stretch gap-1',
  'jump-bar':
    'bg-background sticky top-[var(--app-chrome-h,0px)] z-10 flex [scrollbar-width:none] flex-nowrap gap-2.5 overflow-x-auto py-[5px]',
  jump: 'border-border flex h-[26px] shrink-0 items-center gap-0.5 rounded-[9px] border bg-[color-mix(in_oklab,var(--color-muted)_55%,transparent)] p-0.5 whitespace-nowrap',
  'tint-strip': '-mx-1 flex scrollbar-none gap-2 overflow-x-auto px-1 pb-2',
  'tint-side': 'sticky top-4 space-y-1.5',
}

/** Type for the text a fold tab or a jump strip carries beside its tabs. */
// eslint-disable-next-line react-refresh/only-export-components -- class map, kept beside the tab it belongs to
export const PAGE_TAB_PART: Readonly<{
  foldMeta: string
  foldMetaPills: string
  jumpLabel: string
}> = {
  foldMeta: 'text-muted-foreground text-xs font-normal',
  foldMetaPills: '[&>span]:text-[11px]',
  jumpLabel: 'text-muted-foreground px-[5px] text-[11.5px] font-bold whitespace-nowrap',
}

/** The whole call-site surface in one shape: the discriminated union is read through this, nothing is added. */
interface LoosePageTab extends PageTabBase {
  to?: To | undefined
  active: boolean | 'route'
  onClick?: (() => void) | undefined
  [attr: string]: unknown
}

function Inner({
  look,
  icon: Icon,
  count,
  meta,
  active,
  children,
}: {
  look: PageTabLook
  icon: LucideIcon | undefined
  count: number | undefined
  meta: ReactNode
  active: boolean
  children: ReactNode
}): ReactElement {
  const size = ICON_SIZE[look]
  const icon = Icon && size ? <Icon className={size} /> : null
  if (look === 'tint-side') {
    return (
      <div className="flex items-center gap-3">
        {icon}
        <div className="flex-1">
          <div className="text-base font-semibold">{children}</div>
          <div className="text-muted-foreground mt-0.5 text-sm">{meta}</div>
        </div>
      </div>
    )
  }
  if (look === 'pill') {
    return (
      <>
        {Icon ? (
          <>
            <Icon className="h-4 w-4" aria-hidden="true" />
            <span>{children}</span>
          </>
        ) : (
          children
        )}
        {count !== undefined && (
          <>
            {' '}
            <span className="font-normal opacity-75">{count}</span>
          </>
        )}
      </>
    )
  }
  if (look === 'pill-session' || look === 'sub') {
    return (
      <>
        {icon}
        <span>{children}</span>
      </>
    )
  }
  if (look === 'on-band-icon') {
    return (
      <>
        {icon}
        <span className="hidden sm:inline">{children}</span>
      </>
    )
  }
  if (look === 'fold') {
    return (
      <>
        {children}
        <span className="text-muted-foreground text-[11px] font-normal">{active ? '▴' : '▸'}</span>
      </>
    )
  }
  return (
    <>
      {icon}
      {children}
      {count !== undefined && look === 'on-band' && (
        <span className="font-medium tabular-nums opacity-75">{count}</span>
      )}
      {count !== undefined && look === 'tint-strip' && (
        <span className="text-sm opacity-60">({count})</span>
      )}
    </>
  )
}

export function PageTab(props: PageTabProps): ReactElement {
  const { look, children, icon, count, meta, to, active, ...rest } = props as LoosePageTab
  const classes = LOOK[look]
  const inner = (
    <Inner look={look} icon={icon} count={count} meta={meta} active={active === true}>
      {children}
    </Inner>
  )
  if (to !== undefined && active === 'route') {
    return (
      <NavLink
        to={to}
        {...rest}
        className={({ isActive }) => (isActive ? classes.on : classes.off)}
      >
        {inner}
      </NavLink>
    )
  }
  const className = active === true ? classes.on : classes.off
  if (to !== undefined) {
    return (
      <Link to={to} {...rest} className={className}>
        {inner}
      </Link>
    )
  }
  return (
    <button {...rest} className={className}>
      {inner}
    </button>
  )
}
