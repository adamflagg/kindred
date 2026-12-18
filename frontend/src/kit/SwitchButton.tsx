import { CheckCircle, type LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react'

/**
 * A switch: a choice that filters or re-modes the same content, one button of a group. Captured (C1) from
 * nineteen hand-written looks; each look draws exactly the classes its call sites drew, so none is a design
 * choice yet (C2 merges them). Always a `<button>`: it adds no attribute the call site did not pass.
 */
export type SwitchLook =
  | 'well'
  | 'well-icon'
  | 'well-small'
  | 'outline'
  | 'joined'
  | 'loose'
  | 'compact'
  | 'tint-left'
  | 'tint-right'
  | 'grid'
  | 'count'
  | 'icon-count'
  | 'mini'
  | 'tone-amber'
  | 'tone-forest'
  | 'raised-lead'
  | 'stone'
  | 'check'
  | 'check-caps'

interface DataAttrs {
  [key: `data-${string}`]: string | boolean | undefined
}

export interface SwitchButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'>, DataAttrs {
  look: SwitchLook
  on: boolean
  children?: ReactNode
  /** looks well-icon, tint-left, tint-right, tone-amber, tone-forest */
  icon?: LucideIcon | undefined
  /** looks count, stone */
  count?: number | undefined
  /** look raised-lead: the bold name drawn first */
  lead?: ReactNode
}

interface LookClasses {
  on: string
  off: string
}

const WELL = 'rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200'
const WELL_ICON =
  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200'
const WELL_SMALL = 'rounded-lg px-2.5 py-1 text-xs font-medium transition-all duration-200'
const WELL_ON = 'bg-primary text-primary-foreground shadow-lodge-sm'
const WELL_OFF = 'text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80'
const OUTLINE = 'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors'
const JOINED = 'px-3 py-1.5 text-xs font-medium transition-colors'
const LOOSE = 'rounded-lg px-3 py-1.5 text-sm font-medium transition-all'
const COMPACT = 'rounded-md px-3 py-1.5 text-xs font-medium transition-colors'
const TINT_LEFT = 'flex items-center gap-1 rounded-l-md px-2 py-1 text-xs transition-colors'
const TINT_RIGHT = 'flex items-center gap-1 rounded-r-md px-2 py-1 text-xs transition-colors'
const TINT_ON = 'bg-forest-100 text-forest-700 dark:bg-forest-800 dark:text-forest-300'
const TINT_OFF = 'text-muted-foreground hover:text-foreground'
const GRID = 'rounded-xl px-3 py-2 text-sm font-medium transition-colors'
const COUNT = 'rounded-lg px-2.5 py-1 text-[13px] font-medium'
const ICON_COUNT =
  'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium tabular-nums transition-colors'
const MINI = 'rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors'
const TONE =
  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-semibold transition-all'
const RAISED_LEAD =
  'inline-flex cursor-pointer items-baseline gap-[7px] whitespace-nowrap rounded-[7px] border px-[11px] py-1 text-[12.5px]'
const CHECK = 'rounded-full border px-3 py-1 text-xs font-medium transition-all'
const CHECK_CAPS = 'rounded-full border px-3 py-1 text-xs font-medium capitalize transition-all'
const CHECK_ON =
  'bg-forest-100 dark:bg-forest-900/50 text-forest-800 dark:text-forest-200 border-forest-300 dark:border-forest-700'
const CHECK_OFF =
  'text-muted-foreground border-border hover:border-forest-300 dark:hover:border-forest-700 hover:text-foreground bg-transparent'

/** A tone look's off-and-disabled state: no value to pick. */
const UNAVAILABLE = 'text-bark-300 dark:text-bark-600 cursor-not-allowed opacity-50'

const LOOK: Readonly<Record<SwitchLook, LookClasses>> = {
  well: { on: `${WELL} ${WELL_ON}`, off: `${WELL} ${WELL_OFF}` },
  'well-icon': { on: `${WELL_ICON} ${WELL_ON}`, off: `${WELL_ICON} ${WELL_OFF}` },
  'well-small': { on: `${WELL_SMALL} ${WELL_ON}`, off: `${WELL_SMALL} ${WELL_OFF}` },
  outline: {
    on: `${OUTLINE} bg-primary text-primary-foreground`,
    off: `${OUTLINE} text-muted-foreground hover:bg-muted hover:text-foreground`,
  },
  joined: {
    on: `${JOINED} bg-primary text-primary-foreground`,
    off: `${JOINED} bg-card text-muted-foreground hover:bg-muted/50`,
  },
  loose: {
    on: `${LOOSE} bg-primary text-primary-foreground`,
    off: `${LOOSE} bg-muted/50 text-muted-foreground hover:bg-muted`,
  },
  compact: {
    on: `${COMPACT} bg-primary text-primary-foreground`,
    off: `${COMPACT} text-muted-foreground hover:text-foreground`,
  },
  'tint-left': { on: `${TINT_LEFT} ${TINT_ON}`, off: `${TINT_LEFT} ${TINT_OFF}` },
  'tint-right': { on: `${TINT_RIGHT} ${TINT_ON}`, off: `${TINT_RIGHT} ${TINT_OFF}` },
  grid: {
    on: `${GRID} bg-primary text-primary-foreground`,
    off: `${GRID} bg-muted/50 text-foreground hover:bg-muted`,
  },
  count: {
    on: `${COUNT} bg-primary text-primary-foreground`,
    off: `${COUNT} text-muted-foreground`,
  },
  'icon-count': {
    on: `${ICON_COUNT} bg-primary text-primary-foreground shadow-lodge-sm`,
    off: `${ICON_COUNT} text-muted-foreground hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent`,
  },
  mini: {
    on: `${MINI} bg-card text-foreground shadow-lodge-sm`,
    off: `${MINI} text-muted-foreground hover:text-foreground`,
  },
  'tone-amber': {
    on: `${TONE} bg-amber-100 text-amber-700 shadow-sm dark:bg-amber-900/60 dark:text-amber-400`,
    off: `${TONE} text-bark-500 dark:text-bark-400 hover:text-amber-600 dark:hover:text-amber-400`,
  },
  'tone-forest': {
    on: `${TONE} bg-forest-100 text-forest-700 dark:bg-forest-900/60 dark:text-forest-400 shadow-sm`,
    off: `${TONE} text-bark-500 dark:text-bark-400 hover:text-forest-600 dark:hover:text-forest-400`,
  },
  'raised-lead': {
    on: `${RAISED_LEAD} bg-card border-border text-foreground shadow-sm`,
    off: `${RAISED_LEAD} text-muted-foreground border-transparent`,
  },
  // No shared base: today's two strings, whole.
  stone: {
    on: 'rounded-full border border-stone-900 bg-stone-900 px-3 py-0.5 font-sans text-xs font-medium text-white',
    off: 'rounded-full border border-stone-300 bg-white px-3 py-0.5 font-sans text-xs font-medium text-stone-700 hover:bg-stone-50',
  },
  check: { on: `${CHECK} ${CHECK_ON}`, off: `${CHECK} ${CHECK_OFF}` },
  'check-caps': { on: `${CHECK_CAPS} ${CHECK_ON}`, off: `${CHECK_CAPS} ${CHECK_OFF}` },
}

/** Icon size per look; looks absent here never draw an icon. */
const ICON_SIZE: Partial<Record<SwitchLook, string>> = {
  'well-icon': 'h-3.5 w-3.5 flex-shrink-0',
  'tint-left': 'h-3.5 w-3.5',
  'tint-right': 'h-3.5 w-3.5',
  'tone-amber': 'h-3 w-3',
  'tone-forest': 'h-3 w-3',
}

export type SwitchWellLook =
  | 'well'
  | 'well-wrap'
  | 'outline'
  | 'joined'
  | 'inset'
  | 'well-55'
  | 'tint'
  | 'grid'
  | 'count'
  | 'mini'
  | 'bark'
  | 'raised'

/** The element around a group of switches, one string per look a call site drew. */
// eslint-disable-next-line react-refresh/only-export-components -- class map for the wells around the switches, kept beside the button it frames
export const SWITCH_WELL: Readonly<Record<SwitchWellLook, string>> = {
  well: 'bg-muted/50 dark:bg-muted/30 border-border/50 flex items-center gap-1 rounded-xl border p-1',
  'well-wrap':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex flex-wrap items-center gap-1 rounded-xl border p-1',
  outline:
    'border-border bg-background hidden shrink-0 items-center gap-0.5 rounded-xl border p-0.5 sm:flex',
  joined: 'border-border flex overflow-hidden rounded-lg border',
  inset: 'bg-background flex rounded-lg p-0.5',
  'well-55':
    'bg-muted/55 dark:bg-muted/30 border-border flex flex-wrap gap-0.5 rounded-xl border p-1',
  tint: 'flex items-center gap-0.5 rounded-md border border-stone-200 dark:border-stone-700',
  grid: 'grid grid-cols-2 gap-2',
  count: 'bg-muted/50 border-border/50 flex gap-1 rounded-xl border p-1',
  mini: 'bg-muted ml-auto inline-flex flex-shrink-0 rounded-lg p-0.5',
  bark: 'bg-bark-100 dark:bg-bark-800 inline-flex rounded-lg p-0.5',
  raised: 'bg-muted/55 border-border inline-flex flex-wrap gap-1 rounded-[10px] border p-1',
}

export function SwitchButton({
  look,
  on,
  children,
  icon: Icon,
  count,
  lead,
  ...rest
}: SwitchButtonProps): ReactElement {
  const classes = LOOK[look]
  const unavailable =
    (look === 'tone-amber' || look === 'tone-forest') && !on && rest.disabled === true
  const className = on ? classes.on : unavailable ? `${TONE} ${UNAVAILABLE}` : classes.off
  const size = ICON_SIZE[look]
  return (
    <button {...rest} className={className}>
      {Icon && size ? <Icon className={size} /> : null}
      {look === 'raised-lead' && (
        <b
          className={
            on
              ? 'text-forest-800 dark:text-forest-200 font-semibold'
              : 'text-foreground font-semibold'
          }
        >
          {lead}
        </b>
      )}
      {(look === 'check' || look === 'check-caps') && on && (
        <CheckCircle className="mr-1 inline h-3 w-3" />
      )}
      {children}
      {look === 'count' && count !== undefined && (
        <>
          {' '}
          <span className="tabular-nums opacity-75">{count}</span>
        </>
      )}
      {look === 'stone' && count !== undefined && (
        <span className="ml-1.5 tabular-nums opacity-65">{count}</span>
      )}
    </button>
  )
}
