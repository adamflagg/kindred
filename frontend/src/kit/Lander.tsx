import type { ComponentType, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'

/**
 * Session lander. PROVISIONAL (kit capture 13): captured as-is from components/SessionList.tsx
 * (summer) and pages/WeekendSessionList.tsx (Family Camp). The status tone maps, labels and icons
 * stay in the pages and come in as props; the row body (name, dates, stats, badges) is children.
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
}: {
  readonly variant: LanderVariant
  readonly to: string
  /** Module extras on the Link: hover pair, embedded rail, muted opacity. */
  readonly className: string
  /** The tile's tone. */
  readonly tileClass: string
  readonly icon: ReactNode
  /** Everything between the tile and the chevron. */
  readonly children: ReactNode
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
        <ChevronRight className={CHEVRON[variant]} />
      </div>
    </Link>
  )
}
