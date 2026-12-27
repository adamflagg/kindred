import { ChevronRight, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import type { ComponentType, KeyboardEvent, ReactNode } from 'react'

import { Chip } from './Chip'
import { DefRef } from './DefinitionNotes'
import { Money } from './MoneyText'

/**
 * Figure tiles (C1 capture, provisional but for `metric`, the standard tile, and `LoudCard`): each look is a named variant of `StatTile`, copied
 * class for class from the call site that drew it. Logic (trend maths, number formatting,
 * words, thresholds) stays in the caller and arrives as props.
 */

export type TileIcon = ComponentType<{ readonly className?: string }>
export type TrendDirection = 'up' | 'down' | 'neutral'

export type StatTileProps =
  | {
      readonly variant: 'metric'
      /** Small and muted, before the label. */
      readonly icon?: TileIcon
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

export type IconTint = 'blue' | 'emerald' | 'amber' | 'primary'
export type IconTileProps =
  | {
      readonly variant: 'side'
      readonly icon: TileIcon
      readonly tint: IconTint
      readonly value: ReactNode
      readonly label: ReactNode
    }
  | {
      readonly variant: 'side-name'
      readonly icon: TileIcon
      readonly tint: IconTint
      readonly name: string
      readonly label: ReactNode
    }
  | {
      readonly variant: 'toggle'
      readonly icon: TileIcon
      readonly label: ReactNode
      readonly value: ReactNode
      readonly alert: 'red' | 'amber' | null
      readonly onClick: () => void
      readonly testId?: string
    }

const ICON_TINT = {
  blue: { chip: 'rounded-lg bg-blue-500/10 p-2', icon: 'h-5 w-5 text-blue-500' },
  emerald: { chip: 'rounded-lg bg-emerald-500/10 p-2', icon: 'h-5 w-5 text-emerald-500' },
  amber: { chip: 'rounded-lg bg-amber-500/10 p-2', icon: 'h-5 w-5 text-amber-500' },
  primary: { chip: 'bg-primary/10 rounded-lg p-2', icon: 'text-primary h-5 w-5' },
} as const

const TOGGLE_ALERT = {
  red: {
    box: 'bg-red-50 ring-1 ring-red-200 dark:bg-red-950/30 dark:ring-red-800',
    chip: 'bg-red-100 dark:bg-red-900/50',
    icon: 'text-red-600 dark:text-red-400',
    value: 'text-red-700 dark:text-red-300',
  },
  amber: {
    box: 'bg-amber-50 ring-1 ring-amber-200 dark:bg-amber-950/30 dark:ring-amber-800',
    chip: 'bg-amber-100 dark:bg-amber-900/50',
    icon: 'text-amber-600 dark:text-amber-400',
    value: 'text-amber-700 dark:text-amber-300',
  },
} as const
const TOGGLE_CALM = {
  box: 'bg-muted/50',
  chip: 'bg-background',
  icon: 'text-muted-foreground',
  value: '',
} as const

const TREND_ICON = { up: TrendingUp, down: TrendingDown, neutral: Minus } as const

function MetricTile(props: Extract<StatTileProps, { variant: 'metric' }>) {
  const {
    icon: Icon,
    label,
    note,
    value,
    trend,
    badge,
    subtitle,
    detail,
    onOpen,
    className = '',
  } = props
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
      {Icon ? (
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm font-medium">
          <Icon className="h-4 w-4 shrink-0" />
          <span>
            {label}
            {note !== undefined && <DefRef n={note} />}
          </span>
        </p>
      ) : (
        <p className="text-muted-foreground text-sm font-medium">
          {label}
          {note !== undefined && <DefRef n={note} />}
        </p>
      )}
      <div className="mt-2 flex items-baseline gap-2">
        <p className="text-foreground text-2xl font-bold tabular-nums">{value}</p>
        {badge ? (
          <span className="flex items-center text-sm font-medium tabular-nums">{badge}</span>
        ) : (
          trend && (
            <span className={`flex items-center gap-0.5 text-sm font-medium ${trend.ink}`}>
              {(() => {
                const TrendIcon = TREND_ICON[trend.direction]
                return <TrendIcon className="h-4 w-4" />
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
  }
}

export function IconTile(props: IconTileProps) {
  switch (props.variant) {
    case 'side': {
      const { icon: Icon, tint, value, label } = props
      return (
        <div className="card-lodge p-4">
          <div className="flex items-center gap-3">
            <div className={ICON_TINT[tint].chip}>
              <Icon className={ICON_TINT[tint].icon} />
            </div>
            <div>
              <div className="text-foreground text-2xl font-bold">{value}</div>
              <div className="text-muted-foreground text-sm">{label}</div>
            </div>
          </div>
        </div>
      )
    }
    case 'side-name': {
      const { icon: Icon, tint, name, label } = props
      return (
        <div className="card-lodge p-4">
          <div className="flex items-center gap-3">
            <div className={ICON_TINT[tint].chip}>
              <Icon className={ICON_TINT[tint].icon} />
            </div>
            <div className="min-w-0">
              <div className="text-foreground truncate text-lg font-bold" title={name}>
                {name}
              </div>
              <div className="text-muted-foreground text-sm">{label}</div>
            </div>
          </div>
        </div>
      )
    }
    case 'toggle': {
      const { icon: Icon, label, value, alert, onClick, testId } = props
      const tone = alert ? TOGGLE_ALERT[alert] : TOGGLE_CALM
      return (
        <button
          data-testid={testId}
          onClick={onClick}
          className={`flex cursor-pointer items-center gap-3 rounded-xl p-3 text-left transition-all ${tone.box}`}
        >
          <div
            className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg ${tone.chip}`}
          >
            <Icon className={`h-5 w-5 ${tone.icon}`} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-muted-foreground text-xs tracking-wide uppercase">{label}</p>
            <p
              className={
                tone.value ? `text-lg font-semibold ${tone.value}` : 'text-lg font-semibold'
              }
            >
              {value}
            </p>
          </div>
        </button>
      )
    }
  }
}

/**
 * One-line figure strip (board header). `ruled` is the weekend variant: the same row under a
 * bottom rule, never lower than a kit control (`KIT_CTL_H`), so it stands as tall as summer's bar with its area switch.
 */
export function StatStrip({
  ruled,
  children,
}: {
  readonly ruled?: boolean
  readonly children: ReactNode
}) {
  if (ruled === true) {
    return (
      <div className="border-border/50 border-b py-2.5">
        <div className="flex min-h-[26px] flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          {children}
        </div>
      </div>
    )
  }
  return <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">{children}</div>
}

const STAT_ITEM_GAP = {
  1: 'flex items-center gap-1',
  2: 'flex items-center gap-2',
  3: 'flex items-center gap-3',
} as const

/** One group inside a `StatStrip`; amber is the "needs attention" tone (gap 2 only). */
export function StatItem({
  gap = 2,
  tone,
  children,
}: {
  readonly gap?: 1 | 2 | 3
  readonly tone?: 'amber'
  readonly children: ReactNode
}) {
  return (
    <div
      className={
        tone === 'amber'
          ? 'flex items-center gap-2 text-amber-600 dark:text-amber-400'
          : STAT_ITEM_GAP[gap]
      }
    >
      {children}
    </div>
  )
}

/** The `|` between groups of a `StatStrip`, hidden below sm. */
export function StatDivider() {
  return <span className="text-border hidden sm:inline">|</span>
}

/**
 * A figure on the forest page band: a right-aligned 20px display number over a small forest-300 label. The Sessions
 * and Weekends lists took the household band's size (owner, 2026-12-23, #3695).
 */
export type BandFigureProps =
  | {
      readonly variant?: undefined
      readonly value: ReactNode
      readonly label: ReactNode
      readonly ink?: 'white' | 'amber'
    }
  | {
      /** Camperships' household band: a Money figure (white unless the module inks it), an 11px label. */
      readonly variant: 'money'
      readonly amount: number | null
      readonly label: ReactNode
      readonly ink?: string | undefined
      /** Keep the cents, as `Money exact` does. */
      readonly exact?: boolean | undefined
    }

export function BandFigure(props: BandFigureProps) {
  if (props.variant === 'money') {
    return (
      <div className="text-right">
        <Money
          value={props.amount}
          exact={props.exact}
          className={`font-display block text-lg font-bold sm:text-xl ${props.ink ?? 'text-white'}`}
        />
        <span className="text-forest-300 text-[11px] whitespace-nowrap">{props.label}</span>
      </div>
    )
  }
  const { value, label, ink = 'white' } = props
  return (
    <div className="text-right">
      <div
        className={`font-display text-xl font-bold tabular-nums ${ink === 'amber' ? 'text-amber-400' : 'text-white'}`}
      >
        {value}
      </div>
      <div className="text-forest-300 text-xs whitespace-nowrap">{label}</div>
    </div>
  )
}

export type LoudTone = 'purple' | 'blue' | 'emerald'

/** Each gradient is deep enough for white and the tone's 100 tint to read on it at 12px. */
const LOUD_TONE: Record<LoudTone, { gradient: string; accent: string }> = {
  purple: {
    gradient: 'from-purple-600 to-purple-800 dark:from-purple-700 dark:to-purple-900',
    accent: 'text-purple-100',
  },
  blue: {
    gradient: 'from-blue-600 to-blue-800 dark:from-blue-700 dark:to-blue-900',
    accent: 'text-blue-100',
  },
  emerald: {
    gradient: 'from-emerald-700 to-emerald-900',
    accent: 'text-emerald-100',
  },
}

/**
 * The loud card (rule 31): Registration › Day 1's three phases, and nowhere else. Tone gradient, white
 * text, a dated head, one big figure with its breakdown, then a change line and a footnote. The change
 * is white both ways: its arrow and sign carry the direction, because red and green sink into the
 * gradients. The caller computes every word and number; `upcoming` swaps the figure block for two
 * lines and dims the card.
 */
export function LoudCard({
  tone,
  title,
  date,
  chip,
  upcoming,
  figure,
  breakdown,
  change,
  footnote,
}: {
  readonly tone: LoudTone
  readonly title: string
  readonly date: string
  readonly chip: ReactNode
  readonly upcoming?: { readonly title: string; readonly note: string } | undefined
  readonly figure: ReactNode
  readonly breakdown: ReadonlyArray<{ readonly label: string; readonly value: ReactNode }>
  readonly change?: ReactNode
  readonly footnote?: string | undefined
}) {
  const { gradient, accent } = LOUD_TONE[tone]
  return (
    <div
      className={`relative overflow-hidden rounded-xl bg-gradient-to-br ${gradient} p-5 text-white shadow-lg ${upcoming ? 'opacity-60' : ''}`}
    >
      <div className="mb-3 flex items-start justify-between">
        <div>
          <h3 className="text-lg font-bold">{title}</h3>
          <p className={`text-sm ${accent}`}>{date}</p>
        </div>
        <Chip shape="pill" tone="on-dark">
          {chip}
        </Chip>
      </div>

      {upcoming ? (
        <div className="py-4 text-center">
          <p className="text-xl font-semibold text-white/80">{upcoming.title}</p>
          <p className={`mt-1 text-sm ${accent}`}>{upcoming.note}</p>
        </div>
      ) : (
        <>
          <div className="mb-3">
            <p className="text-4xl font-bold tabular-nums">{figure}</p>
          </div>

          <div className="mb-3 flex gap-4 text-sm">
            {breakdown.map((item) => (
              <div key={item.label}>
                <span className={accent}>{item.label}</span>{' '}
                <span className="font-semibold">{item.value}</span>
              </div>
            ))}
          </div>

          {change && <p className="text-sm font-medium text-white">{change}</p>}

          {footnote !== undefined && <p className={`mt-1 text-xs ${accent}`}>{footnote}</p>}
        </>
      )}
    </div>
  )
}
