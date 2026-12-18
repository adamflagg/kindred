import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { HERO_KEY_TONE } from './charts/chartLook'
import { GENDER_HATCH_IMAGE } from './genderIdentity'

interface LegendItem {
  label: string
  color: string
  /** Hatched swatch, matching a hatched segment (#2898's Another identity). */
  hatch?: boolean
}

interface ChartLegendProps {
  items: LegendItem[]
  className?: string
}

export function ChartLegend({ items, className = '' }: ChartLegendProps) {
  const compact = items.length > 6

  return (
    <div
      className={`flex flex-wrap justify-center ${compact ? 'gap-x-6 gap-y-1' : 'gap-4'} ${className}`}
    >
      {items.map((item) => (
        <div key={item.label} className="flex items-center gap-1.5">
          <div
            className="h-3 w-3 flex-shrink-0 rounded-sm"
            style={{
              backgroundColor: item.color,
              ...(item.hatch ? { backgroundImage: GENDER_HATCH_IMAGE } : {}),
            }}
          />
          <span className={`text-muted-foreground ${compact ? 'text-xs' : 'text-sm'}`}>
            {item.label}
          </span>
        </div>
      ))}
    </div>
  )
}

export type KeyRowVariant = 'heat' | 'availability' | 'phase' | 'icons' | 'pace' | 'freshness'

export interface KeyItem {
  readonly key: string
  readonly swatch?: ReactNode
  readonly label: ReactNode
}

const KEY_ROW: Record<
  KeyRowVariant,
  {
    readonly row: string
    readonly item: string
    readonly rowTag: 'div' | 'span'
    readonly itemTag: 'div' | 'span'
  }
> = {
  heat: {
    row: 'mt-4 flex items-center gap-3 text-xs',
    item: 'flex items-center gap-1',
    rowTag: 'div',
    itemTag: 'span',
  },
  availability: {
    row: 'mt-4 flex flex-wrap items-center gap-3 text-xs',
    item: 'flex items-center gap-1',
    rowTag: 'div',
    itemTag: 'span',
  },
  phase: {
    row: 'mb-4 flex flex-wrap gap-4 text-xs',
    item: 'flex items-center gap-1.5',
    rowTag: 'div',
    itemTag: 'div',
  },
  icons: {
    row: 'text-muted-foreground inline-flex items-center gap-4 text-[10px] sm:gap-6 sm:text-xs',
    item: 'flex items-center gap-1.5 sm:gap-2',
    rowTag: 'div',
    itemTag: 'div',
  },
  pace: {
    row: 'text-muted-foreground mt-0.5 flex flex-wrap gap-x-3.5 text-[12px] leading-4',
    item: 'whitespace-nowrap',
    rowTag: 'div',
    itemTag: 'span',
  },
  freshness: {
    row: 'text-muted-foreground ml-auto flex items-center gap-3 text-xs',
    item: 'flex items-center gap-1',
    rowTag: 'span',
    itemTag: 'span',
  },
}

/** A row of swatch + label keys under a chart. The row-level guards (empty, permission) stay with the caller. */
export function KeyRow({
  variant,
  items,
  lead,
  tour,
}: {
  readonly variant: KeyRowVariant
  readonly items: readonly KeyItem[]
  readonly lead?: ReactNode
  readonly tour?: string
}) {
  const look = KEY_ROW[variant]
  const RowTag = look.rowTag
  const ItemTag = look.itemTag
  const row = (
    <RowTag className={look.row} data-tour={tour}>
      {lead !== undefined ? <span className="text-muted-foreground">{lead}</span> : null}
      {items.map((item) => (
        <ItemTag key={item.key} className={look.item}>
          {item.swatch}
          {variant === 'freshness' ? ' ' : null}
          {variant === 'phase' ? (
            <span className="text-muted-foreground">{item.label}</span>
          ) : variant === 'icons' ? (
            <span>{item.label}</span>
          ) : (
            item.label
          )}
        </ItemTag>
      ))}
    </RowTag>
  )
  return variant === 'icons' ? <div className="flex justify-center px-4">{row}</div> : row
}

export type KeySwatchShape =
  'heat' | 'box' | 'band' | 'line' | 'dot' | 'pip' | 'key' | 'dash' | 'icon'

export function KeySwatch({
  shape,
  tone,
  color,
  icon: Icon,
}: {
  readonly shape: KeySwatchShape
  readonly tone?: string
  readonly color?: string
  readonly icon?: LucideIcon
}) {
  switch (shape) {
    case 'heat':
      return <span className={`inline-block h-3 w-3 rounded ${tone}`} />
    case 'box':
      return <span className={`border-border/50 h-5 w-5 rounded border ${tone}`} />
    case 'band':
      return (
        <span
          className="inline-block h-3 w-5 rounded-sm"
          style={{ backgroundColor: color, opacity: 0.25 }}
        />
      )
    case 'line':
      return <span className="inline-block w-5 border-t" style={{ borderColor: color }} />
    case 'dot':
      return <span className={`h-2 w-2 shrink-0 rounded-full ${tone}`} />
    case 'pip':
      // No shrink-0: an accidental difference from `dot`, kept as captured.
      return <span className={`h-2 w-2 rounded-full ${tone}`} />
    case 'key':
      return <i className={`mr-1.5 inline-block size-[9px] rounded-[2px] ${tone}`} />
    case 'dash':
      return <i className={`${tone} mr-1 inline-block h-[3px] w-3.5 rounded-sm align-middle`} />
    case 'icon':
      return Icon ? <Icon className={`${tone} h-3 w-3 sm:h-3.5 sm:w-3.5`} /> : null
  }
}

export function HeroKeyRow({ children }: { readonly children: ReactNode }) {
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] leading-[18px]">
      {children}
    </div>
  )
}

export function HeroKeyButton({
  tone,
  label,
  figure,
  onClick,
}: {
  readonly tone: keyof typeof HERO_KEY_TONE
  readonly label: ReactNode
  readonly figure: ReactNode
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      className="text-foreground cursor-pointer whitespace-nowrap hover:underline"
      onClick={onClick}
    >
      <KeySwatch shape="key" tone={HERO_KEY_TONE[tone]} />
      {label} <b className="tabular-nums">{figure}</b>
    </button>
  )
}
