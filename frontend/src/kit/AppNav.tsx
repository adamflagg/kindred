import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router'

import { heldTabsContext } from './heldTabs'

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
 * The held region as a band across the whole window, like the bar above it: the page's own colour, solid, and the
 * tab row's own line carried on to both ends. Its content stays in the page's column. Each is a shadow cut to the
 * row's height, because a box this wide would let the page scroll sideways. Not on paper.
 */
const HELD_BAND = [
  'before:absolute before:inset-0 before:-z-10 before:bg-background before:shadow-[0_0_0_100vmax] before:shadow-background before:[clip-path:inset(0_-100vmax)] print:before:hidden',
  'after:absolute after:inset-x-0 after:bottom-0 after:h-px after:shadow-[0_0_0_100vmax] after:shadow-border/50 after:[clip-path:inset(0_-100vmax)] print:after:hidden',
].join(' ')

/** Whether a sticky element is held `top` px down the window. Never, where no `top` is given. */
function useHeld(top: number | undefined) {
  const ref = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (top === undefined || el === null) return undefined
    // One px past the line it sticks at, so sticking there takes it over the edge. The other edges never cut it.
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1)
        if (last !== undefined) setHeld(last.boundingClientRect.top < top + 1)
      },
      { rootMargin: `-${String(top + 1)}px 100% 100% 100%`, threshold: 1 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [top])
  return { ref, held: held && top !== undefined }
}

const ANCHOR = 'overflow-anchor'

/**
 * A tab clicked while its row is held opens at its start: the page goes to where the row just begins to stick, so the
 * row stays where it is and the tab's first line is right under it. It scrolls once the new tab is drawn and before
 * the window shows it. Only a click on a tab does this: Back, a reload and a link from elsewhere land as they did.
 */
function useOpenAtStart(
  row: RefObject<HTMLDivElement | null>,
  held: boolean,
  headerHeight: number | undefined
) {
  const clicked = useRef<string | null>(null)
  const start = useRef(0)
  // The new tab can be too short to scroll that far, for good or while it loads. Then the row keeps the page long
  // enough. At the top of the page this can go without moving anything.
  const [room, setRoom] = useState(false)
  useEffect(() => {
    if (!room) return undefined
    const release = () => document.body.style.removeProperty(ANCHOR)
    const onScroll = () => {
      if (Math.abs(window.scrollY - start.current) > 1) release()
      if (window.scrollY <= 0) setRoom(false)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      release()
    }
  }, [room])
  const tabs = useMemo(
    () =>
      headerHeight === undefined
        ? null
        : {
            opening: (tab: string) => {
              clicked.current = held ? tab : null
              if (held) setRoom(true)
            },
            opened: (tab: string) => {
              const el = row.current
              if (clicked.current !== tab || el === null) return
              clicked.current = null
              // Its own place in the page, which a held row does not report.
              el.style.position = 'static'
              const place = el.getBoundingClientRect().top + window.scrollY
              el.style.position = ''
              start.current = Math.ceil(place - headerHeight)
              // A line the tab draws late would scroll the page by its height, to keep what is under it in place.
              document.body.style.setProperty(ANCHOR, 'none')
              window.scrollTo({ top: start.current, behavior: 'instant' })
            },
          },
    [row, held, headerHeight]
  )
  return { tabs, room: room && headerHeight !== undefined }
}

/**
 * Sticky region holding a page's tabs and filters. The app header is sticky too and covers the top of the window:
 * give `headerHeight` (`useAppChromeHeight`) to keep the region in view under it. Without it the region scrolls
 * away behind the header. While it is held there it runs the full width of the window, and a `PageTab` clicked in it
 * opens at its start.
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
  const { ref, held } = useHeld(headerHeight)
  const { tabs, room } = useOpenAtStart(ref, held, headerHeight)
  return (
    <div
      ref={ref}
      {...(appChrome ? { 'data-app-chrome': true } : {})}
      className={[
        'bg-background/95 sticky top-0 backdrop-blur-sm',
        // Held in view it goes over a list's own sticky head (z-10), and under the band's menus (z-20).
        held ? 'z-11' : 'z-10',
        printHidden ? 'print:hidden' : '',
        // On paper it keeps its own place: under the header, it would cover a line of a page printed while scrolled.
        headerHeight === undefined ? '' : 'print:static',
        held ? HELD_BAND : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={headerHeight === undefined ? undefined : { top: headerHeight }}
    >
      <heldTabsContext.Provider value={tabs}>{children}</heldTabsContext.Provider>
      {room && (
        <div
          data-tab-room
          className="pointer-events-none absolute top-0 left-0 w-px print:hidden"
          style={{ height: `calc(100vh - ${String(headerHeight)}px)` }}
        />
      )}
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
