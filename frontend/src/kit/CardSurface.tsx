import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
} from 'lucide-react'
import type { ComponentType, CSSProperties, ReactNode, Ref } from 'react'

import { KIT_CARD_HEADING, KIT_PAPER, KIT_SMALL } from './tokens'

/**
 * Card surfaces (C1 capture, provisional): the box a panel or section sits in, copied class for
 * class from the call sites. `className` carries layout only; padding is `pad`, background tint
 * is `tint`. The two Camperships surfaces carry their own padding and text size, as the
 * constants they replace did, so their call sites use pad `none`.
 */

export type CardSurface =
  | 'lodge'
  | 'flat'
  | 'flat-bare'
  | 'kit'
  | 'paper'
  | 'panel'
  | 'panel-white'
  | 'stone'
  | 'stone-xl'
  | 'household'
  | 'sandbox'
export type CardPad = 'none' | '2' | '3' | '3-4' | '4' | '4-5' | '4-6' | '5-6' | '6' | '8-10'
export type CardTint = 'parchment' | 'parchment-strong' | 'rose'

const SURFACE: Record<CardSurface, string> = {
  lodge: 'card-lodge',
  flat: 'border-border bg-card rounded-xl border',
  'flat-bare': 'bg-card rounded-xl border',
  kit: 'bg-card border-border shadow-lodge-sm rounded-xl border',
  /** Off-white, for a bounded box that sits on a white card and holds white cards of its own. */
  paper: `${KIT_PAPER} border-border shadow-lodge-sm rounded-xl border`,
  panel: 'bg-card border-border rounded-2xl border shadow-sm',
  'panel-white': 'dark:bg-card border-border rounded-2xl border bg-white shadow-sm',
  stone: 'dark:bg-card dark:border-border rounded-2xl border border-stone-200 bg-white shadow-sm',
  'stone-xl':
    'dark:bg-card rounded-xl border border-stone-200 bg-white shadow-sm dark:border-stone-700',
  household: 'bg-card border-border rounded-xl border px-3 py-2.5 text-[13px] leading-normal',
  sandbox:
    'bg-card border-border shadow-lodge-sm rounded-[10px] border px-3 pt-[7px] pb-2.5 text-[13.5px] leading-normal',
}

const PAD: Record<CardPad, string> = {
  none: '',
  '2': 'p-2',
  '3': 'p-3',
  '3-4': 'p-3 sm:p-4',
  '4': 'p-4',
  '4-5': 'p-4 sm:p-5',
  '4-6': 'p-4 sm:p-6',
  '5-6': 'p-5 lg:p-6',
  '6': 'p-6',
  '8-10': 'p-8 sm:p-10',
}

const TINT: Record<CardTint, string> = {
  parchment: 'bg-parchment-100/30 dark:bg-bark-900/20',
  'parchment-strong': 'bg-parchment-100/50 dark:bg-bark-900/30',
  rose: '!border-rose-200 bg-rose-50 dark:!border-rose-800 dark:bg-rose-950/30',
}

export function Card({
  as: Tag = 'div',
  surface = 'lodge',
  pad = 'none',
  tint,
  glow = false,
  className,
  style,
  ref,
  testId,
  tour,
  data,
  children,
}: {
  readonly as?: 'div' | 'section' | 'article'
  readonly surface?: CardSurface
  readonly pad?: CardPad
  readonly tint?: CardTint
  /** Adds `glow-card` and `data-glow-card=""` (the landing program tile). */
  readonly glow?: boolean
  /** Layout only: flex, grid, gap, overflow, margins, rings, a module's own colour map. */
  readonly className?: string
  readonly style?: CSSProperties
  readonly ref?: Ref<HTMLElement>
  /** Becomes `data-testid`. */
  readonly testId?: string
  /** Becomes `data-tour`. */
  readonly tour?: string
  /** Spread verbatim (`data-household`, `data-card`). */
  readonly data?: Readonly<Record<`data-${string}`, string>>
  readonly children: ReactNode
}) {
  const classes = [
    SURFACE[surface],
    PAD[pad],
    tint !== undefined ? TINT[tint] : '',
    glow ? 'glow-card' : '',
    className ?? '',
  ]
    .filter((c) => c !== '')
    .join(' ')
  return (
    <Tag
      ref={ref as Ref<HTMLDivElement>}
      className={classes}
      style={style}
      {...(testId !== undefined && { 'data-testid': testId })}
      {...(tour !== undefined && { 'data-tour': tour })}
      {...(glow && { 'data-glow-card': '' })}
      {...data}
    >
      {children}
    </Tag>
  )
}

type HeadIcon = ComponentType<{ readonly className?: string }>

/** The Today card head: heading, a small note, and a right slot (C1 capture, provisional). */
export function CardHead({
  title,
  meta,
  right,
}: {
  readonly title: ReactNode
  readonly meta?: ReactNode
  readonly right?: ReactNode
}) {
  return (
    <div className="flex items-baseline gap-2 px-3.5 pt-[9px]">
      <h2 className={KIT_CARD_HEADING}>{title}</h2>
      {meta !== undefined && <span className={KIT_SMALL}>{meta}</span>}
      {right}
    </div>
  )
}

/**
 * The admin config fold section (C1 capture, provisional). The button carries no `type` and no
 * `aria-expanded`, as today's markup has none.
 */
export function FoldSection({
  title,
  description,
  count,
  open,
  onToggle,
  children,
}: {
  readonly title: string
  readonly description?: string | undefined
  readonly count: ReactNode
  readonly open: boolean
  readonly onToggle: () => void
  readonly children: ReactNode
}) {
  return (
    <Card surface="flat" className="overflow-hidden">
      <button
        className="bg-muted/30 dark:bg-muted/50 hover:bg-muted/50 dark:hover:bg-muted/70 flex w-full items-center justify-between px-5 py-4 transition-colors"
        onClick={onToggle}
      >
        <div className="text-left">
          <h3 className="text-foreground text-base font-semibold">{title}</h3>
          {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-muted-foreground text-sm font-medium">{count}</span>
          {open ? (
            <ChevronDown className="text-muted-foreground h-5 w-5" />
          ) : (
            <ChevronRight className="text-muted-foreground h-5 w-5" />
          )}
        </div>
      </button>
      {open && <div className="divide-border divide-y">{children}</div>}
    </Card>
  )
}

const BAND_TONE = {
  forest: 'from-forest-600 to-forest-700 bg-gradient-to-r px-5 py-4',
  pink: 'bg-gradient-to-r from-pink-500 to-rose-500 px-5 py-4',
} as const

/** A panel's gradient head band; the body stays the caller's (C1 capture, provisional). */
export function PanelBand({
  tone,
  icon,
  title,
  titleTestId,
  children,
}: {
  readonly tone: 'forest' | 'pink'
  readonly icon: ReactNode
  readonly title: ReactNode
  readonly titleTestId?: string
  readonly children?: ReactNode
}) {
  return (
    <div className={BAND_TONE[tone]}>
      <h2
        {...(titleTestId !== undefined && { 'data-testid': titleTestId })}
        className="font-display flex items-center gap-2 text-lg font-bold text-white"
      >
        {icon}
        {title}
      </h2>
      {children}
    </div>
  )
}

const FOLD_BUTTON = {
  muted:
    'bg-muted/30 hover:bg-muted/50 flex w-full items-center justify-between px-6 py-4 transition-colors',
  bark: 'bg-bark-50 dark:bg-bark-900/60 hover:bg-bark-100 dark:hover:bg-bark-900/80 flex w-full items-center justify-between px-6 py-4 transition-colors',
} as const

const FOLD_CHIP = {
  sky: 'rounded-lg bg-sky-100 p-2 dark:bg-sky-900/30',
  purple: 'rounded-lg bg-purple-100 p-2 dark:bg-purple-900/30',
  bark: 'bg-bark-100 dark:bg-bark-800 rounded-lg p-2',
} as const

const FOLD_ICON = {
  sky: 'h-5 w-5 text-sky-600 dark:text-sky-400',
  purple: 'h-5 w-5 text-purple-600 dark:text-purple-400',
  bark: 'text-bark-600 dark:text-bark-300 h-5 w-5',
} as const

/** A camper panel's fold head: icon chip, title, optional sub line (C1 capture, provisional). */
export function PanelFold({
  tone,
  chip,
  title,
  sub,
  open,
  onToggle,
}: {
  readonly tone: 'muted' | 'bark'
  readonly chip: { readonly tint: 'sky' | 'purple' | 'bark'; readonly icon: HeadIcon }
  readonly title: string
  readonly sub?: ReactNode
  readonly open: boolean
  readonly onToggle: () => void
}) {
  const Icon = chip.icon
  const heading = <h2 className="font-display text-foreground text-lg font-bold">{title}</h2>
  return (
    <button onClick={onToggle} className={FOLD_BUTTON[tone]}>
      <div className="flex items-center gap-3">
        <div className={FOLD_CHIP[chip.tint]}>
          <Icon className={FOLD_ICON[chip.tint]} />
        </div>
        {sub !== undefined ? (
          <div className="text-left">
            {heading}
            <p className="text-muted-foreground text-xs">{sub}</p>
          </div>
        ) : (
          heading
        )}
      </div>
      {open ? (
        <ChevronDown className="text-muted-foreground h-5 w-5" />
      ) : (
        <ChevronRight className="text-muted-foreground h-5 w-5" />
      )}
    </button>
  )
}

const ALERT_TONE = {
  red: {
    root: 'overflow-hidden rounded-xl border border-red-500/20',
    head: 'flex w-full cursor-pointer items-center gap-2 bg-red-500/8 px-3 py-2.5 text-left transition-colors',
    headRow: 'flex w-full items-center gap-2 bg-red-500/8 px-3 py-2.5 text-left transition-colors',
    icon: 'h-4 w-4 text-red-500',
    count:
      'rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300',
    body: 'divide-border/30 max-h-64 divide-y overflow-y-auto border-t border-red-500/20 bg-red-500/8',
  },
  amber: {
    root: 'overflow-hidden rounded-xl border border-amber-500/20',
    head: 'flex w-full cursor-pointer items-center gap-2 bg-amber-500/8 px-3 py-2.5 text-left transition-colors',
    headRow:
      'flex w-full items-center gap-2 bg-amber-500/8 px-3 py-2.5 text-left transition-colors',
    icon: 'h-4 w-4 text-amber-500',
    count:
      'rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
    body: 'divide-border/30 max-h-64 divide-y overflow-y-auto border-t border-amber-500/20 bg-amber-500/8',
  },
  plain: {
    root: 'border-border overflow-hidden rounded-xl border',
    head: 'bg-muted/40 flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left transition-colors',
    headRow: 'bg-muted/40 flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors',
    icon: 'text-muted-foreground h-4 w-4',
    count: 'bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs font-medium',
    body: 'divide-border/60 border-border max-h-96 divide-y overflow-y-auto border-t',
  },
} as const

/**
 * The geo admin gap fold (C1 capture, provisional). Without `action` the head is one button;
 * with it the head is a row: title button, the action, then a hidden chevron button. `plain` is the same fold for a
 * list beside them that asks for nothing.
 */
export function AlertFold({
  tone,
  icon: Icon,
  title,
  count,
  open,
  onToggle,
  action,
  testId,
  children,
}: {
  readonly tone: keyof typeof ALERT_TONE
  readonly icon: HeadIcon
  readonly title: string
  readonly count: ReactNode
  readonly open: boolean
  readonly onToggle: () => void
  readonly action?: ReactNode
  readonly testId?: string
  readonly children: ReactNode
}) {
  const t = ALERT_TONE[tone]
  const chevron = open ? (
    <ChevronUp className="text-muted-foreground h-4 w-4" />
  ) : (
    <ChevronDown className="text-muted-foreground h-4 w-4" />
  )
  const label = (
    <>
      <Icon className={t.icon} />
      <span className="text-foreground text-sm font-semibold">{title}</span>
      <span className={t.count}>{count}</span>
    </>
  )
  return (
    <div {...(testId !== undefined && { 'data-testid': testId })} className={t.root}>
      {action === undefined ? (
        <button onClick={onToggle} aria-expanded={open} className={t.head}>
          {label}
          <span className="ml-auto">{chevron}</span>
        </button>
      ) : (
        <div className={t.headRow}>
          <button
            onClick={onToggle}
            aria-expanded={open}
            className="flex flex-1 cursor-pointer items-center gap-2 text-left"
          >
            {label}
          </button>
          {action}
          <button onClick={onToggle} aria-hidden="true" tabIndex={-1} className="cursor-pointer">
            {chevron}
          </button>
        </div>
      )}
      {open && <div className={t.body}>{children}</div>}
    </div>
  )
}

/** The emerald "all done" box that stands in for an empty gap fold (C1 capture, provisional). */
export function AlertFoldDone({
  testId,
  children,
}: {
  readonly testId?: string
  readonly children: ReactNode
}) {
  return (
    <div
      {...(testId !== undefined && { 'data-testid': testId })}
      className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950/30"
    >
      <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
      <span className="text-sm font-medium text-emerald-700 dark:text-emerald-300">{children}</span>
    </div>
  )
}

export type MoveTone = 'unchanged' | 'moved-in' | 'moved-out'

const MOVE_PILL = 'relative flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-all'

const MOVE_TONE: Record<MoveTone, string> = {
  unchanged: 'bg-muted/50',
  'moved-in': 'bg-forest-100 dark:bg-forest-900/30 ring-forest-300 dark:ring-forest-700 ring-1',
  'moved-out': 'bg-red-50 opacity-75 ring-1 ring-red-200 dark:bg-red-900/20 dark:ring-red-800',
}

/**
 * A camper's row in a bunk compare column (ScenarioComparisonPage `CamperPill`), captured as-is:
 * muted when unchanged, forest-ringed when moved in (origin after a left arrow), red and dimmed
 * with the name struck when moved out (destination after a right arrow). The module decides the
 * tone and the words, and owns the hover; `mark` (the friend-group dot) leads, `children` trail.
 */
export function MovePill({
  tone,
  name,
  grade,
  direction,
  mark,
  ref,
  testId,
  onMouseEnter,
  onMouseLeave,
  children,
}: {
  readonly tone: MoveTone
  readonly name: ReactNode
  readonly grade: ReactNode
  /** Where the camper came from (moved-in) or went (moved-out); unchanged shows none. */
  readonly direction?: ReactNode
  readonly mark?: ReactNode
  readonly ref?: Ref<HTMLDivElement>
  /** Becomes `data-testid`. */
  readonly testId?: string
  readonly onMouseEnter?: () => void
  readonly onMouseLeave?: () => void
  readonly children?: ReactNode
}) {
  const showDirection = Boolean(direction)
  return (
    <div
      ref={ref}
      {...(testId !== undefined && { 'data-testid': testId })}
      className={`${MOVE_PILL} ${MOVE_TONE[tone]}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {mark}
      <span className={tone === 'moved-out' ? 'font-medium line-through' : 'font-medium'}>
        {name}
      </span>
      <span className="text-muted-foreground text-xs">{grade}</span>
      {showDirection && tone === 'moved-in' && (
        <span className="text-forest-600 dark:text-forest-400 ml-auto flex items-center gap-1 text-xs">
          <ArrowLeft className="h-3 w-3" />
          <span className="opacity-80">{direction}</span>
        </span>
      )}
      {showDirection && tone === 'moved-out' && (
        <span className="ml-auto flex items-center gap-1 text-xs text-red-600 dark:text-red-400">
          <ArrowRight className="h-3 w-3" />
          <span className="opacity-80">{direction}</span>
        </span>
      )}
      {children}
    </div>
  )
}
