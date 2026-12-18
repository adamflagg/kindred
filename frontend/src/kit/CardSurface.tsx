import type { CSSProperties, ReactNode, Ref } from 'react'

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
