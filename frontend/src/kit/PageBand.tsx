import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router'

/**
 * Page bands: the forest gradient strip that heads a page. PROVISIONAL (kit capture 10): captured
 * as-is from the Sessions / Weekends / Manage bands (`lander`), the Camperships band (`aid`), the
 * Users band (`bar`), the boards' band (`board`: `aid` with a scenario line and buttons), the search-row frame, the band figures, link and text, and the Scenario
 * Comparison back band. The differences between the variants are accidents of being written
 * separately and are kept as they are; module words (as-of pill, session names, tab buttons) come
 * in as props or children.
 */

export type PageBandVariant = 'lander' | 'aid' | 'bar' | 'board'

const LANDER_OUTER =
  'from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-4 py-4 sm:px-6 sm:py-5'
const AID_OUTER =
  'from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-4 py-4 sm:px-6 sm:py-4'
const BAR_OUTER =
  'from-forest-700 to-forest-800 flex flex-wrap items-center gap-3 rounded-xl bg-gradient-to-r py-3 pr-3.5 pl-4.5'

function PageBandLeft({
  variant,
  icon: Icon,
  title,
  titleAside,
  subtitle,
  note,
}: {
  readonly variant: 'lander' | 'aid' | 'board'
  readonly icon: LucideIcon
  readonly title: ReactNode
  readonly titleAside: ReactNode
  readonly subtitle: ReactNode
  readonly note: ReactNode
}) {
  const board = variant === 'board'
  const aid = variant === 'aid' || board
  return (
    <div
      className={
        board
          ? 'flex min-w-0 flex-auto items-center gap-2.5 sm:gap-3'
          : 'flex items-center gap-2.5 sm:gap-3'
      }
    >
      <div
        className={
          aid
            ? `flex items-center justify-center rounded-lg bg-white/10 p-1.5 sm:size-[38px] sm:p-0 ${board ? 'flex-none' : ''}`
            : 'rounded-lg bg-white/10 p-1.5 sm:p-2'
        }
      >
        <Icon className="h-5 w-5 text-amber-400 sm:h-6 sm:w-6" />
      </div>
      <div className={board ? 'min-w-0 flex-auto' : undefined}>
        <h1
          className={
            aid
              ? 'font-display flex flex-wrap items-center gap-2 text-lg font-bold text-white sm:text-xl'
              : 'font-display text-lg font-bold text-white sm:text-xl'
          }
        >
          {title}
          {titleAside}
        </h1>
        {subtitle !== undefined && <p className="text-forest-200 text-xs sm:text-sm">{subtitle}</p>}
        {board ? <div className="flex h-5 min-w-0 items-center gap-3">{note}</div> : note}
      </div>
    </div>
  )
}

export function PageBand({
  variant,
  icon: Icon,
  title,
  titleAside,
  subtitle,
  note,
  stats,
}: {
  readonly variant: PageBandVariant
  readonly icon: LucideIcon
  readonly title: ReactNode
  /** aid and board: drawn inside the h1 after the title (the as-of pill, the weekend's kind). */
  readonly titleAside?: ReactNode
  /** The <p> renders only when this is given. */
  readonly subtitle?: ReactNode
  /** aid: a line under the subtitle (the household page's retired note). board: the 20px line under the title. */
  readonly note?: ReactNode
  /** lander/aid: the right column, rendered only when given. bar: the right-hand node, bare. board: the buttons. */
  readonly stats?: ReactNode
}) {
  if (variant === 'bar') {
    return (
      <div className={BAR_OUTER}>
        <div className="mr-auto flex items-center gap-3">
          <div className="rounded-lg bg-white/10 p-1.5">
            <Icon className="h-5 w-5 text-amber-400" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-white">{title}</h1>
            {subtitle !== undefined && <p className="text-forest-200 text-sm">{subtitle}</p>}
          </div>
        </div>
        {stats}
      </div>
    )
  }
  const left = (
    <PageBandLeft
      variant={variant}
      icon={Icon}
      title={title}
      titleAside={titleAside}
      subtitle={subtitle}
      note={note}
    />
  )
  if (variant === 'board') {
    // One row from 1024px, where only the scenario's name gives way; narrower, the buttons go under it.
    // It prints in its colours: white words on a background left off the paper would be nothing.
    return (
      <div className={`${AID_OUTER} [print-color-adjust:exact]`}>
        <div className="flex flex-wrap items-center gap-3 lg:flex-nowrap">
          {left}
          <div className="ml-auto flex flex-none flex-wrap items-center gap-2">{stats}</div>
        </div>
      </div>
    )
  }
  const column =
    stats !== undefined ? <div className="flex items-center gap-4 sm:gap-6">{stats}</div> : null
  if (variant === 'lander' && stats === undefined) {
    return <div className={LANDER_OUTER}>{left}</div>
  }
  return (
    <div className={variant === 'aid' ? AID_OUTER : LANDER_OUTER}>
      <div className="flex items-center justify-between gap-4">
        {left}
        {column}
      </div>
    </div>
  )
}

/** The band's gradient alone, holding a search row (All campers, Campers). */
export function PageBandFrame({ children }: { readonly children: ReactNode }) {
  return (
    <div className="from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-6 py-5">
      {children}
    </div>
  )
}

/** A link in the band's right slot. */
export function BandLink({
  to,
  title,
  children,
}: {
  readonly to: string
  readonly title: string
  readonly children: ReactNode
}) {
  return (
    <Link
      to={to}
      className="text-forest-200 text-sm whitespace-nowrap hover:underline"
      title={title}
    >
      {children}
    </Link>
  )
}

/** Right-aligned text in the band's right slot. */
export function BandText({ children }: { readonly children: ReactNode }) {
  return <div className="text-forest-200 text-right text-xs sm:text-sm">{children}</div>
}

/** The solid band with a back arrow (Scenario Comparison). */
export function BackBand({
  backTo,
  icon: Icon,
  title,
  subtitle,
  right,
}: {
  readonly backTo: string
  readonly icon: LucideIcon
  readonly title: ReactNode
  readonly subtitle: ReactNode
  readonly right?: ReactNode
}) {
  return (
    <header className="bg-forest-800 dark:bg-forest-900 shadow-lodge-lg relative z-20 mx-4 mt-4 rounded-2xl text-white">
      <div className="px-4 py-4 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Link
              to={backTo}
              className="btn-ghost rounded-xl p-2 text-white/70 hover:bg-white/10 hover:text-white"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="font-display flex items-center gap-3 text-xl font-bold">
                <Icon className="h-6 w-6 text-amber-400" />
                {title}
              </h1>
              <p className="text-sm text-white/60">{subtitle}</p>
            </div>
          </div>
          {right}
        </div>
      </div>
    </header>
  )
}
