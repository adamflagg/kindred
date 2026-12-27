import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

/**
 * App navigation chrome: the top bar, its links and menu triggers, the secondary bar, the sticky
 * tab region and the admin preview strip. Menu panels, rows and dividers are the popover family's.
 */

/** Top app bar: a lodge-backed `nav` with a left group (brand, switcher, links) and a right group. */
export function AppBar({ left, right }: { readonly left: ReactNode; readonly right: ReactNode }) {
  return (
    <nav className="backdrop-lodge border-border/50 relative border-b">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 justify-between">
          <div className="flex items-center gap-2 sm:gap-4">{left}</div>
          <div className="flex items-center gap-2">{right}</div>
        </div>
      </div>
    </nav>
  )
}

export function NavLinkRow({ children }: { readonly children: ReactNode }) {
  return <div className="flex gap-1">{children}</div>
}

export function NavLinkItem({
  to,
  active,
  children,
}: {
  readonly to: string
  readonly active: boolean
  readonly children: ReactNode
}) {
  return (
    <Link to={to} className={`nav-link-lodge ${active ? 'active' : ''}`}>
      {children}
    </Link>
  )
}

export type NavMenuTriggerProps =
  | {
      readonly variant: 'program'
      readonly open: boolean
      readonly onClick: () => void
      readonly children: ReactNode
    }
  | {
      readonly variant: 'user'
      readonly open: boolean
      readonly onClick: () => void
      readonly avatar: ReactNode
      readonly name: ReactNode
      readonly detail: ReactNode
    }

/** Menu trigger in the bar: the program pill, or the avatar + name block of the user menu. */
export function NavMenuTrigger(props: NavMenuTriggerProps) {
  if (props.variant === 'program') {
    return (
      <button
        onClick={props.onClick}
        className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/20"
      >
        {props.children}
        <ChevronDown className={`h-3 w-3 transition-transform ${props.open ? 'rotate-180' : ''}`} />
      </button>
    )
  }
  return (
    <button
      onClick={props.onClick}
      className="flex items-center gap-2 rounded-xl px-2 py-1.5 transition-all hover:bg-white/10"
    >
      {props.avatar}
      <div className="hidden text-left lg:block">
        <div className="text-sm leading-tight font-semibold text-white">{props.name}</div>
        <div className="text-xs leading-tight text-white/70">{props.detail}</div>
      </div>
      <ChevronDown
        className={`h-3 w-3 text-white/70 transition-transform ${props.open ? 'rotate-180' : ''}`}
      />
    </button>
  )
}

/** Head of the account menu: avatar beside the name and email. */
export function NavMenuHead({
  avatar,
  name,
  detail,
}: {
  readonly avatar: ReactNode
  readonly name: ReactNode
  readonly detail: ReactNode
}) {
  return (
    <div className="border-border mb-2 border-b px-3 py-3">
      <div className="flex items-center gap-3">
        {avatar}
        <div className="min-w-0 flex-1">
          <p className="text-foreground truncate font-semibold">{name}</p>
          <p className="text-muted-foreground truncate text-xs">{detail}</p>
        </div>
      </div>
    </div>
  )
}

/** Icon class for the leading icon of a menu row. */
export const NAV_MENU_ICON = 'text-muted-foreground h-4 w-4'

/** Check slot of a menu row: reserves the width, draws the check only when on. */
export function NavMenuCheck({ on }: { readonly on: boolean }) {
  return (
    <span className="text-primary w-4 flex-shrink-0">{on && <Check className="h-4 w-4" />}</span>
  )
}

/** Square icon button in the bar (help, theme). */
export function NavIconButton({
  onClick,
  label,
  children,
}: {
  readonly onClick: () => void
  readonly label: string
  readonly children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className="flex h-10 w-10 items-center justify-center rounded-xl p-0 text-white/70 transition-all hover:bg-white/10 hover:text-white"
      aria-label={label}
    >
      {children}
    </button>
  )
}

/** Secondary bar under the app bar (season, freshness, program controls). */
export function SubBar({ left, right }: { readonly left: ReactNode; readonly right: ReactNode }) {
  return (
    <div data-app-chrome className="bg-muted/20 border-border/30 border-b">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-12 items-center justify-between">
          <div className="flex items-center gap-4">{left}</div>
          <div className="flex min-w-0 items-center gap-2">{right}</div>
        </div>
      </div>
    </div>
  )
}

/** A labelled control in the secondary bar. */
export function SubBarField({
  label,
  children,
}: {
  readonly label: ReactNode
  readonly children: ReactNode
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
        {label}
      </span>
      {children}
    </div>
  )
}

const SUB_BAR_GROUP = {
  freshness: 'text-muted-foreground flex items-center gap-3 text-xs',
  aid: 'ml-4 flex min-w-0 items-center gap-3.5',
} as const

/** A group of items in the secondary bar: the freshness line, or the aid bar's right side. */
export function SubBarGroup({
  variant,
  children,
}: {
  readonly variant: 'freshness' | 'aid'
  readonly children: ReactNode
}) {
  return <div className={SUB_BAR_GROUP[variant]}>{children}</div>
}

/**
 * Sticky region holding a page's tabs and filters. The app header is sticky too and covers the top of the window:
 * give `headerHeight` (`useAppChromeHeight`) to keep the region in view under it. Without it the region scrolls
 * away behind the header.
 */
export function StickyNav({
  printHidden = false,
  appChrome = false,
  headerHeight,
  children,
}: {
  readonly printHidden?: boolean
  readonly appChrome?: boolean
  readonly headerHeight?: number
  readonly children: ReactNode
}) {
  return (
    <div
      {...(appChrome ? { 'data-app-chrome': true } : {})}
      className={[
        'bg-background/95 sticky top-0 backdrop-blur-sm',
        // Held in view it goes over a list's own sticky head (z-10), and under the band's menus (z-20).
        headerHeight === undefined ? 'z-10' : 'z-11',
        printHidden ? 'print:hidden' : '',
        // On paper it keeps its own place: under the header, it would cover a line of a page printed while scrolled.
        headerHeight === undefined ? '' : 'print:static',
      ]
        .filter(Boolean)
        .join(' ')}
      style={headerHeight === undefined ? undefined : { top: headerHeight }}
    >
      {children}
    </div>
  )
}

export type PreviewStripProps =
  | {
      readonly variant: 'shell'
      readonly icon: LucideIcon
      readonly message: ReactNode
      readonly actions: ReactNode
      readonly testId?: string
    }
  | { readonly variant: 'popout'; readonly icon: LucideIcon; readonly message: ReactNode }

/** Amber strip announcing an admin's role preview: in the shell, or at the top of a pop-out. */
export function PreviewStrip(props: PreviewStripProps) {
  const Icon = props.icon
  if (props.variant === 'popout') {
    return (
      <div className="text-forest-900 flex items-center gap-2 border-b border-amber-600 bg-amber-500 px-3 py-1.5 text-xs font-bold">
        <Icon className="h-3.5 w-3.5 flex-shrink-0" />
        <span>{props.message}</span>
      </div>
    )
  }
  return (
    <div
      data-testid={props.testId}
      className="text-forest-900 border-b border-amber-600 bg-amber-500 text-xs font-semibold dark:border-amber-700 dark:bg-amber-600"
    >
      <div className="mx-auto flex h-7 max-w-7xl items-center gap-2 px-4 sm:px-6 lg:px-8">
        <Icon className="h-3.5 w-3.5 flex-shrink-0" />
        <span className="truncate">{props.message}</span>
        <span className="flex-1" />
        {props.actions}
      </div>
    </div>
  )
}

export function PreviewStripButton({
  onClick,
  children,
}: {
  readonly onClick: () => void
  readonly children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-amber-400 dark:hover:bg-amber-500"
    >
      {children}
    </button>
  )
}
