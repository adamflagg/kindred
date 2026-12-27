import type { LucideIcon } from 'lucide-react'
import {
  useContext,
  useId,
  useLayoutEffect,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Link, NavLink, type To } from 'react-router'

import { heldTabsContext } from './heldTabs'
import { KIT_TAB_ACTIVE, KIT_TAB_IDLE, KIT_TABBAR } from './tokens'

/**
 * A page tab: a tab is a place, a route or a panel of the page. `pill` is the standard tab,
 * and `sub`, small in the grey well, is a row of tabs under it (owner, 2026-12-22).
 * `on-band` is the one white tab on the green band, for a page where vertical space matters, and `fold` is a
 * household card's tab that folds its panel shut (owner, 2026-12-23). `jump` is the chip that
 * scrolls to a chapter of the same page, bold only on the current one (owner, 2026-12-23).
 */
export type PageTabLook = 'pill' | 'sub' | 'on-band' | 'fold' | 'jump'

interface DataAttrs {
  [key: `data-${string}`]: string | boolean | undefined
}

interface PageTabBase extends DataAttrs {
  look: PageTabLook
  children: ReactNode
  /** Drawn before the label, sized per look; never for fold, jump. */
  icon?: LucideIcon | undefined
  /** Drawn after the label in the look's own markup; looks pill, on-band only. */
  count?: number | undefined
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

const SUB =
  'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200'
const ON_BAND =
  'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors'
const FOLD =
  'inline-flex items-baseline gap-2 whitespace-nowrap rounded-lg border px-2.5 py-[5px] text-[13.5px] font-semibold text-foreground cursor-pointer'
const JUMP =
  'inline-flex h-5 items-center gap-1 rounded-md px-2 text-xs leading-4 whitespace-nowrap no-underline'

const LOOK: Readonly<Record<PageTabLook, LookClasses>> = {
  // The kit's own tab look: no copy, the tokens are the strings.
  pill: { on: KIT_TAB_ACTIVE, off: KIT_TAB_IDLE },
  sub: {
    on: `${SUB} bg-primary text-primary-foreground shadow-lodge-sm`,
    off: `${SUB} text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80`,
  },
  'on-band': {
    on: `${ON_BAND} bg-white text-forest-800 shadow-sm`,
    off: `${ON_BAND} text-forest-200 hover:bg-white/10`,
  },
  fold: {
    on: `${FOLD} bg-forest-100 border-forest-700/25 dark:bg-forest-900/40 dark:border-forest-300/30`,
    off: `${FOLD} border-transparent hover:bg-muted/50`,
  },
  jump: {
    // Bold only on the current one (owner, 2026-12-23): the other chips are regular, so the bar fits.
    on: `${JUMP} bg-primary text-primary-foreground font-bold`,
    off: `${JUMP} text-muted-foreground hover:text-foreground font-normal`,
  },
}

/** Icon size per look; looks absent here never draw an icon. */
const ICON_SIZE: Partial<Record<PageTabLook, string>> = {
  pill: 'h-4 w-4',
  sub: 'h-3.5 w-3.5',
  'on-band': 'h-4 w-4',
}

export type PageTabBarLook =
  | 'row'
  | 'row-figures'
  | 'rule-row'
  | 'sub-rule'
  | 'sub-well'
  | 'on-band'
  | 'fold'
  | 'jump-bar'
  | 'jump'

/** The element around a row of tabs, one string per look a call site drew. */
// eslint-disable-next-line react-refresh/only-export-components -- class maps for the bars around the tabs, kept beside the tab they frame
export const PAGE_TAB_BAR: Readonly<Record<PageTabBarLook, string>> = {
  row: 'flex flex-wrap items-center gap-1.5',
  // A board's tab row, with its figures at the free end (`TabRowFigures`). Under 1280px the tabs give up their icons
  // and some padding, whether or not the open tab has figures, so a tab never moves when another opens.
  'row-figures':
    'flex flex-wrap items-center gap-1.5 max-xl:gap-1 max-xl:[&>:is(a,[role=tab])]:px-2.5 max-xl:[&>:is(a,[role=tab])>svg]:hidden',
  'rule-row': `${KIT_TABBAR} flex flex-wrap items-center gap-1`,
  'sub-rule': 'border-border/50 border-b py-2.5',
  'sub-well':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex w-fit flex-wrap items-center gap-1 rounded-xl border p-1',
  'on-band': 'flex flex-wrap gap-1',
  fold: '-mx-1.5 -my-1 flex flex-wrap items-stretch gap-1',
  'jump-bar':
    'bg-background sticky top-[var(--app-chrome-h,0px)] z-10 flex [scrollbar-width:none] flex-nowrap gap-2.5 overflow-x-auto py-[5px]',
  jump: 'border-border flex h-[26px] shrink-0 items-center gap-0.5 rounded-[9px] border bg-[color-mix(in_oklab,var(--color-muted)_55%,transparent)] p-0.5 whitespace-nowrap',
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
  active,
  children,
}: {
  look: PageTabLook
  icon: LucideIcon | undefined
  count: number | undefined
  active: boolean
  children: ReactNode
}): ReactElement {
  const size = ICON_SIZE[look]
  const icon = Icon && size ? <Icon className={size} /> : null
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
  if (look === 'sub') {
    return (
      <>
        {icon}
        <span>{children}</span>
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
    </>
  )
}

/** In a tab row that is held in view (`StickyNav`), tells the row of a click that opens this tab, then that it is open. */
function useHeldTab({ to, active, onClick }: LoosePageTab) {
  const held = useContext(heldTabsContext)
  const id = useId()
  useLayoutEffect(() => {
    if (active === true) held?.opened(id)
  }, [active, held, id])
  if (held === null) return onClick
  return (event: MouseEvent) => {
    // A link clicked with a key held opens elsewhere, and this page stays on its tab.
    const elsewhere =
      to !== undefined && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
    if (active === false && !elsewhere) held.opening(id)
    onClick?.()
  }
}

export function PageTab(props: PageTabProps): ReactElement {
  const loose = props as LoosePageTab
  const { look, children, icon, count, to, active, ...own } = loose
  const onClick = useHeldTab(loose)
  const rest = onClick === undefined ? own : { ...own, onClick }
  const classes = LOOK[look]
  const inner = (
    <Inner look={look} icon={icon} count={count} active={active === true}>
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
