import { ChevronRight, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import type { ComponentType, KeyboardEvent, ReactNode } from 'react'

import { Chip } from './Chip'
import { DefRef } from './DefinitionNotes'
import { Money } from './MoneyText'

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

export type IconTint = 'blue' | 'emerald' | 'amber' | 'primary'
export type IconChipTone = 'forest' | 'amber' | 'green' | 'red' | 'bark'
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
      readonly variant: 'top'
      readonly icon: TileIcon
      readonly chip: IconChipTone
      readonly value: ReactNode
      readonly label: ReactNode
      readonly sub?: ReactNode
      readonly trend?: TrendDirection | undefined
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

const FOREST_CHIP = 'bg-forest-100 dark:bg-forest-900/30 text-forest-600 dark:text-forest-400'
const ICON_CHIP = {
  forest: FOREST_CHIP,
  amber: 'bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400',
  green: FOREST_CHIP,
  red: 'bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400',
  bark: 'bg-bark-100 dark:bg-bark-800/30 text-bark-600 dark:text-bark-400',
} as const

const TOP_TREND_INK = {
  up: 'text-forest-600',
  down: 'text-red-600',
  neutral: 'text-amber-600',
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
    case 'top': {
      const { icon: Icon, chip, value, label, sub, trend } = props
      const TrendIcon = trend ? TREND_ICON[trend] : null
      return (
        <div className="card-lodge p-4">
          <div className="mb-2 flex items-start justify-between">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${ICON_CHIP[chip]}`}
            >
              <Icon className="h-5 w-5" />
            </div>
            {trend && TrendIcon && (
              <div
                className={`flex items-center gap-1 text-xs font-medium ${TOP_TREND_INK[trend]}`}
              >
                <TrendIcon className="h-3 w-3" />
              </div>
            )}
          </div>
          <div className="stat-card-value text-2xl">{value}</div>
          <div className="text-muted-foreground mt-1 text-xs">{label}</div>
          {sub && <div className="text-muted-foreground/70 mt-0.5 text-xs">{sub}</div>}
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

const SCORE_PANEL_TONE = {
  production: 'border-dashed border-amber-400 bg-amber-50/40 dark:bg-amber-900/20',
  bark: 'border-bark-200 bg-bark-50 dark:border-bark-700 dark:bg-bark-900/20',
  forest: 'border-forest-200 bg-forest-50 dark:border-forest-700 dark:bg-forest-900/20',
} as const

const SCORE_INK = {
  good: 'text-forest-600',
  warn: 'text-amber-600',
  bad: 'text-red-600',
} as const

/**
 * Validation score panel: a border-2 tinted box holding a two-column grid of `ScoreFigure`s.
 * `production` is the dashed-amber live snapshot; `missing` is the dashed placeholder whose
 * children are its words.
 */
export function ScorePanel({
  title,
  tone,
  children,
}: {
  readonly title: string
  readonly tone: 'production' | 'bark' | 'forest' | 'missing'
  readonly children: ReactNode
}) {
  if (tone === 'missing') {
    return (
      <div className="border-muted rounded-xl border-2 border-dashed p-4">
        <div className="text-muted-foreground mb-2 truncate text-sm font-medium">{title}</div>
        <div className="text-muted-foreground/60 text-sm">{children}</div>
      </div>
    )
  }
  return (
    <div className={`rounded-xl border-2 p-4 ${SCORE_PANEL_TONE[tone]}`}>
      <div className="mb-3 truncate text-sm font-semibold">{title}</div>
      <div className="grid grid-cols-2 gap-3 text-sm">{children}</div>
    </div>
  )
}

/** One uppercase-labelled 20px figure; the caller maps its threshold to `ink`. */
export function ScoreFigure({
  label,
  value,
  ink,
  aside,
}: {
  readonly label: ReactNode
  readonly value: ReactNode
  readonly ink: 'good' | 'warn' | 'bad'
  readonly aside?: ReactNode
}) {
  return (
    <div>
      <div className="text-muted-foreground text-xs tracking-wider uppercase">{label}</div>
      {aside !== undefined ? (
        <div className="flex items-baseline gap-1">
          <span className={`text-xl font-bold ${SCORE_INK[ink]}`}>{value}</span>
          <span className="text-muted-foreground text-xs">{aside}</span>
        </div>
      ) : (
        <div className={`text-xl font-bold ${SCORE_INK[ink]}`}>{value}</div>
      )}
    </div>
  )
}

/**
 * One-line figure strip (board header). `ruled` is the weekend variant: the same row under a
 * bottom rule with a 40px minimum height.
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
        <div className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2 text-sm">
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
 * A figure on the forest page band: right-aligned display number over a forest-300 label.
 * `responsive` is the summer 10px-below-sm label; `xs` is the weekend 12px label.
 */
export type BandFigureProps =
  | {
      readonly variant?: undefined
      readonly value: ReactNode
      readonly label: ReactNode
      readonly ink?: 'white' | 'amber'
      readonly labelSize?: 'xs' | 'responsive'
    }
  | {
      /** Camperships' household band: a Money figure (white unless the module inks it), an 11px label. */
      readonly variant: 'money'
      readonly amount: number | null
      readonly label: ReactNode
      readonly ink?: string | undefined
    }

export function BandFigure(props: BandFigureProps) {
  if (props.variant === 'money') {
    return (
      <div className="text-right">
        <Money
          value={props.amount}
          className={`font-display block text-lg font-bold sm:text-xl ${props.ink ?? 'text-white'}`}
        />
        <span className="text-forest-300 text-[11px] whitespace-nowrap">{props.label}</span>
      </div>
    )
  }
  const { value, label, ink = 'white', labelSize = 'xs' } = props
  return (
    <div className="text-right">
      <div
        className={
          ink === 'amber'
            ? 'font-display text-xl font-bold text-amber-400 tabular-nums sm:text-2xl'
            : 'font-display text-xl font-bold text-white tabular-nums sm:text-2xl'
        }
      >
        {value}
      </div>
      <div
        className={
          labelSize === 'responsive'
            ? 'text-forest-300 text-[10px] sm:text-xs'
            : 'text-forest-300 text-xs'
        }
      >
        {label}
      </div>
    </div>
  )
}

export type TierHeroTone = 'purple' | 'blue' | 'emerald'

const TIER_HERO_TONE: Record<TierHeroTone, { gradient: string; accent: string }> = {
  purple: {
    gradient: 'from-purple-600 to-purple-800 dark:from-purple-700 dark:to-purple-900',
    accent: 'text-purple-200',
  },
  blue: {
    gradient: 'from-blue-500 to-blue-700 dark:from-blue-600 dark:to-blue-800',
    accent: 'text-blue-200',
  },
  emerald: {
    gradient: 'from-emerald-500 to-emerald-700 dark:from-emerald-600 dark:to-emerald-800',
    accent: 'text-emerald-200',
  },
}

/**
 * A registration tier's hero card (Day 1): loud tone gradient, white text, a dated head, one big
 * figure with its breakdown, then a change line and a footnote. The caller computes every word and
 * number; `upcoming` swaps the figure block for two lines and dims the card.
 */
export function TierHeroCard({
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
  readonly tone: TierHeroTone
  readonly title: string
  readonly date: string
  readonly chip: ReactNode
  readonly upcoming?: { readonly title: string; readonly note: string } | undefined
  readonly figure: ReactNode
  readonly breakdown: ReadonlyArray<{ readonly label: string; readonly value: ReactNode }>
  readonly change?:
    | { readonly kind: 'pending'; readonly text: ReactNode }
    | { readonly kind: 'delta'; readonly text: ReactNode; readonly ink: string }
    | undefined
  readonly footnote?: string | undefined
}) {
  const { gradient, accent } = TIER_HERO_TONE[tone]
  return (
    <div
      className={`relative overflow-hidden rounded-xl bg-gradient-to-br ${gradient} p-5 text-white shadow-lg ${upcoming ? 'opacity-60' : ''}`}
    >
      <div className="mb-3 flex items-start justify-between">
        <div>
          <h3 className="text-lg font-bold">{title}</h3>
          <p className={`text-sm ${accent}`}>{date}</p>
        </div>
        <Chip shape="full-2.5x0.5-xs-m" tone="white_20.noink.nodark">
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

          {change &&
            (change.kind === 'pending' ? (
              <p className={`text-xs font-normal whitespace-nowrap ${accent}`}>{change.text}</p>
            ) : (
              <p className={`text-sm font-medium ${change.ink}`}>{change.text}</p>
            ))}

          {footnote !== undefined && <p className={`mt-1 text-xs ${accent}`}>{footnote}</p>}
        </>
      )}
    </div>
  )
}
