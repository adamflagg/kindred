import { ChevronRight, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import type { ComponentType, KeyboardEvent, ReactNode } from 'react'

import { DefRef } from './DefinitionNotes'

/**
 * Figure tiles (C1 capture, provisional): each look is a named variant of `StatTile`, copied
 * class for class from the call site that drew it. Logic (trend maths, number formatting,
 * words, thresholds) stays in the caller and arrives as props.
 */

export type TileIcon = ComponentType<{ readonly className?: string }>
export type TrendDirection = 'up' | 'down' | 'neutral'

export type StatTileProps =
  | {
      readonly variant: 'metric'
      readonly label: string
      readonly note?: number | undefined
      readonly value: ReactNode
      readonly trend?:
        | { readonly direction: TrendDirection; readonly text: string; readonly ink: string }
        | undefined
      readonly badge?: ReactNode
      readonly subtitle?: ReactNode
      readonly detail?: ReactNode
      readonly onOpen?: (() => void) | undefined
      readonly className?: string | undefined
    }
  | {
      readonly variant: 'compact'
      readonly label: ReactNode
      readonly value: ReactNode
      readonly valueInk?: string
      readonly sub?: ReactNode
    }
  | {
      readonly variant: 'labelled'
      readonly icon: TileIcon
      readonly label: ReactNode
      readonly value: ReactNode
      readonly tabular?: boolean
      readonly sub?: ReactNode
    }
  | {
      readonly variant: 'tinted'
      readonly tone: 'green' | 'red'
      readonly icon: TileIcon
      readonly label: ReactNode
      readonly value: ReactNode
    }
  | {
      readonly variant: 'caps'
      readonly toneClass: string
      readonly label: ReactNode
      readonly value: ReactNode
      readonly testId?: string
    }
  | {
      readonly variant: 'caps-row'
      readonly toneClass: string
      readonly label: ReactNode
      readonly value: ReactNode
      readonly summary?: ReactNode
    }

const TREND_ICON = { up: TrendingUp, down: TrendingDown, neutral: Minus } as const

const TINTED = {
  green: {
    box: 'rounded-lg border border-green-200 bg-green-50/50 p-4 dark:border-green-800 dark:bg-green-950/30',
    ink: 'mt-1 text-2xl font-bold text-green-700 dark:text-green-400',
  },
  red: {
    box: 'rounded-lg border border-red-200 bg-red-50/50 p-4 dark:border-red-800 dark:bg-red-950/30',
    ink: 'mt-1 text-2xl font-bold text-red-700 dark:text-red-400',
  },
} as const

const CAPS_LABEL = 'text-xs font-bold tracking-wider uppercase opacity-80'
const CAPS_VALUE = 'text-xl font-bold tabular-nums'

function MetricTile(props: Extract<StatTileProps, { variant: 'metric' }>) {
  const { label, note, value, trend, badge, subtitle, detail, onOpen, className = '' } = props
  const handleKeyDown = (e: KeyboardEvent) => {
    if (onOpen && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      onOpen()
    }
  }
  const rootClass = [
    'card-lodge p-4',
    onOpen ? 'group cursor-pointer hover:bg-muted/30 transition-colors' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <div
      className={rootClass}
      onClick={onOpen}
      onKeyDown={handleKeyDown}
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
    >
      <p className="text-muted-foreground text-sm font-medium">
        {label}
        {note !== undefined && <DefRef n={note} />}
      </p>
      <div className="mt-2 flex items-baseline gap-2">
        <p className="text-foreground text-2xl font-bold tabular-nums">{value}</p>
        {badge ? (
          <span className="flex items-center text-sm font-medium tabular-nums">{badge}</span>
        ) : (
          trend && (
            <span className={`flex items-center gap-0.5 text-sm font-medium ${trend.ink}`}>
              {(() => {
                const Icon = TREND_ICON[trend.direction]
                return <Icon className="h-4 w-4" />
              })()}
              {trend.text}
            </span>
          )
        )}
        {onOpen && (
          <ChevronRight className="text-muted-foreground group-hover:text-forest-700 dark:group-hover:text-forest-300 ml-auto h-4 w-4 flex-shrink-0 self-center" />
        )}
      </div>
      {subtitle && <p className="text-muted-foreground mt-1 text-sm">{subtitle}</p>}
      {detail && <p className="text-muted-foreground mt-0.5 text-xs tabular-nums">{detail}</p>}
    </div>
  )
}

export function StatTile(props: StatTileProps) {
  switch (props.variant) {
    case 'metric':
      return <MetricTile {...props} />
    case 'compact': {
      const { label, value, valueInk = 'text-foreground', sub } = props
      return (
        <div className="card-lodge p-3">
          <p className="text-muted-foreground text-xs font-medium">{label}</p>
          <p className={`text-xl font-bold ${valueInk}`}>{value}</p>
          {sub !== undefined && <p className="text-muted-foreground text-xs">{sub}</p>}
        </div>
      )
    }
    case 'labelled': {
      const { icon: Icon, label, value, tabular, sub } = props
      return (
        <div className="border-border bg-card rounded-lg border p-4">
          <div className="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs font-medium">
            <Icon className="h-3.5 w-3.5" />
            {label}
          </div>
          <div
            className={
              tabular
                ? 'text-foreground text-2xl font-bold tabular-nums'
                : 'text-foreground text-2xl font-bold'
            }
          >
            {value}
          </div>
          {sub !== undefined && <p className="text-muted-foreground mt-1 text-xs">{sub}</p>}
        </div>
      )
    }
    case 'tinted': {
      const { tone, icon: Icon, label, value } = props
      return (
        <div className={TINTED[tone].box}>
          <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
            <Icon className="h-4 w-4" />
            {label}
          </div>
          <div className={TINTED[tone].ink}>{value}</div>
        </div>
      )
    }
    case 'caps': {
      const { toneClass, label, value, testId } = props
      return (
        <div
          data-testid={testId}
          className={`flex flex-col gap-1 rounded-2xl border-2 p-3 ${toneClass}`}
        >
          <span className={CAPS_LABEL}>{label}</span>
          <span className={CAPS_VALUE}>{value}</span>
        </div>
      )
    }
    case 'caps-row': {
      const { toneClass, label, value, summary } = props
      return (
        <div className={`flex flex-col gap-1 rounded-2xl border-2 p-3 ${toneClass}`}>
          <div className="flex items-baseline justify-between gap-2">
            <span className={CAPS_LABEL}>{label}</span>
            <span className={CAPS_VALUE}>{value}</span>
          </div>
          {summary !== undefined && <p className="truncate text-xs opacity-80">{summary}</p>}
        </div>
      )
    }
  }
}
