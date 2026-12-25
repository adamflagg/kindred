import type { ComponentType, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'

/**
 * Session lander. PROVISIONAL (kit capture 13): captured as-is from components/SessionList.tsx
 * (summer) and pages/WeekendSessionList.tsx (Family Camp). The status tone maps, labels and icons
 * stay in the pages and come in as props; the row body (name, dates) is children, and the figure
 * columns go in the row's `figures` slot as `LanderFigure` cells (their icons and numbers stay in
 * the pages).
 */

export interface LanderTone {
  readonly bg: string
  readonly border: string
  readonly text: string
  readonly iconBg: string
}

export type LanderVariant = 'summer' | 'weekend'

export function LanderGroup({ children }: { readonly children: ReactNode }) {
  return (
    <div className="border-b border-stone-200/80 last:border-b-0 dark:border-stone-700/80">
      {children}
    </div>
  )
}

export function LanderStatusHead({
  variant,
  tone,
  icon: Icon,
  label,
  subtitle,
  count,
}: {
  readonly variant: LanderVariant
  readonly tone: LanderTone
  readonly icon: ComponentType<{ className?: string }>
  readonly label: string
  readonly subtitle: string
  readonly count: number
}) {
  if (variant === 'summer') {
    return (
      <div
        className={`flex items-center gap-2.5 px-3 py-2 sm:gap-3 sm:px-4 sm:py-2.5 ${tone.bg} border-b ${tone.border}`}
      >
        <div className={`rounded-lg p-1 sm:p-1.5 ${tone.iconBg}`}>
          <Icon className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${tone.text}`} />
        </div>
        <div className="min-w-0 flex-1">
          <span className={`text-xs font-semibold sm:text-sm ${tone.text}`}>{label}</span>
          <span className="text-muted-foreground ml-2 hidden text-xs sm:inline">{subtitle}</span>
        </div>
        <span className={`text-xs font-semibold sm:text-sm ${tone.text} tabular-nums`}>
          {count}
        </span>
      </div>
    )
  }
  return (
    <div className={`flex items-center gap-3 border-b px-4 py-2.5 ${tone.bg} ${tone.border}`}>
      <div className={`flex h-7 w-7 items-center justify-center rounded-lg ${tone.iconBg}`}>
        <Icon className={`h-4 w-4 ${tone.text}`} />
      </div>
      <div className="min-w-0">
        <h2 className={`text-sm font-bold ${tone.text}`}>
          {label}
          <span className="ml-2 font-semibold tabular-nums opacity-70">{count}</span>
        </h2>
        <p className="text-muted-foreground text-xs">{subtitle}</p>
      </div>
    </div>
  )
}

const CHEVRON: Record<LanderVariant, string> = {
  summer:
    'text-muted-foreground group-hover:text-primary h-4 w-4 flex-shrink-0 transition-all group-hover:translate-x-0.5 sm:h-5 sm:w-5',
  weekend: 'text-muted-foreground group-hover:text-primary h-5 w-5 flex-shrink-0 transition-colors',
}

export function LanderRow({
  variant,
  to,
  className,
  tileClass,
  icon,
  children,
  figures,
}: {
  readonly variant: LanderVariant
  readonly to: string
  /** Module extras on the Link: hover pair, embedded rail, muted opacity. */
  readonly className: string
  /** The tile's tone. */
  readonly tileClass: string
  readonly icon: ReactNode
  /** The row body: everything between the tile and the figure columns. */
  readonly children: ReactNode
  /** The figure columns, drawn after the body and before the chevron (`LanderFigure` cells). */
  readonly figures?: ReactNode
}) {
  return (
    <Link to={to} className={`group block transition-all duration-200 ${className}`}>
      <div className="flex items-center gap-3 px-3 py-3 sm:gap-4 sm:px-4">
        <div
          className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl sm:h-10 sm:w-10 ${tileClass}`}
        >
          {icon}
        </div>
        {children}
        {figures}
        <ChevronRight className={CHEVRON[variant]} />
      </div>
    </Link>
  )
}

/**
 * The figure columns of a lander row. Summer: `campers`, `cabins`, `newRet`, the `pending` /
 * `blank` placeholders that stand in for all three, and `badges`. Family Camp: `placed`,
 * `spaces`, `needCabin`.
 */
export type LanderFigureColumn =
  | 'campers'
  | 'cabins'
  | 'newRet'
  | 'pending'
  | 'blank'
  | 'badges'
  | 'placed'
  | 'spaces'
  | 'needCabin'

const FIGURE: Record<LanderFigureColumn, string> = {
  campers: 'hidden w-[200px] flex-shrink-0 items-center justify-end gap-3 text-sm sm:flex',
  cabins: 'hidden w-[160px] flex-shrink-0 items-center justify-center gap-1.5 text-sm sm:flex',
  newRet:
    'text-muted-foreground hidden w-[140px] flex-shrink-0 items-center justify-start gap-1 text-xs sm:flex',
  pending: 'hidden w-[500px] flex-shrink-0 items-center justify-center sm:flex',
  blank: 'hidden w-[500px] flex-shrink-0 sm:block',
  badges: 'hidden w-[140px] items-center justify-end gap-2 sm:flex',
  placed: 'hidden w-[150px] flex-shrink-0 items-center justify-end gap-1.5 text-sm sm:flex',
  spaces: 'hidden w-[120px] flex-shrink-0 items-center justify-center gap-1.5 text-sm sm:flex',
  needCabin: 'hidden w-[130px] items-center justify-end sm:flex',
}

/** One desktop figure column in a lander row's `figures` slot. */
export function LanderFigure({
  column,
  children,
}: {
  readonly column: LanderFigureColumn
  readonly children?: ReactNode
}) {
  return <div className={FIGURE[column]}>{children}</div>
}

/** The summer row's mobile stats line, under the dates inside the row body. */
export function LanderFigureStrip({ children }: { readonly children: ReactNode }) {
  return (
    <div className="text-muted-foreground mt-1.5 flex items-center gap-3 text-[11px] sm:hidden">
      {children}
    </div>
  )
}
