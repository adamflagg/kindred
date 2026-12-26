import { CheckCircle, type LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react'

/**
 * The switches `Segmented` does not draw. A switch that picks one thing is the 26px grey strip with the
 * green pick (`Segmented`; owner, 2026-12-23). What stays here, unchanged and still provisional: the
 * filters where several can be ticked (`check` and `check-caps` on Requests, `well-icon` on the weekend
 * Roster tab) and Velocity's joined pair. New code uses `Segmented`. Always a `<button>`: it adds no
 * attribute the call site did not pass.
 */
export type SwitchLook = 'well-icon' | 'joined' | 'check' | 'check-caps'

interface DataAttrs {
  [key: `data-${string}`]: string | boolean | undefined
}

export interface SwitchButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'>, DataAttrs {
  look: SwitchLook
  on: boolean
  children?: ReactNode
  /** look well-icon */
  icon?: LucideIcon | undefined
}

interface LookClasses {
  on: string
  off: string
}

const WELL_ICON =
  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200'
const JOINED = 'px-3 py-1.5 text-xs font-medium transition-colors'
const CHECK = 'rounded-full border px-3 py-1 text-xs font-medium transition-all'
const CHECK_CAPS = 'rounded-full border px-3 py-1 text-xs font-medium capitalize transition-all'
const CHECK_ON =
  'bg-forest-100 dark:bg-forest-900/50 text-forest-800 dark:text-forest-200 border-forest-300 dark:border-forest-700'
const CHECK_OFF =
  'text-muted-foreground border-border hover:border-forest-300 dark:hover:border-forest-700 hover:text-foreground bg-transparent'

const LOOK: Readonly<Record<SwitchLook, LookClasses>> = {
  'well-icon': {
    on: `${WELL_ICON} bg-primary text-primary-foreground shadow-lodge-sm`,
    off: `${WELL_ICON} text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80`,
  },
  joined: {
    on: `${JOINED} bg-primary text-primary-foreground`,
    off: `${JOINED} bg-card text-muted-foreground hover:bg-muted/50`,
  },
  check: { on: `${CHECK} ${CHECK_ON}`, off: `${CHECK} ${CHECK_OFF}` },
  'check-caps': { on: `${CHECK_CAPS} ${CHECK_ON}`, off: `${CHECK_CAPS} ${CHECK_OFF}` },
}

export type SwitchWellLook = 'well-wrap' | 'joined'

/** The element around a group of these switches. */
// eslint-disable-next-line react-refresh/only-export-components -- class map for the wells around the switches, kept beside the button it frames
export const SWITCH_WELL: Readonly<Record<SwitchWellLook, string>> = {
  'well-wrap':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex flex-wrap items-center gap-1 rounded-xl border p-1',
  joined: 'border-border flex overflow-hidden rounded-lg border',
}

export function SwitchButton({
  look,
  on,
  children,
  icon: Icon,
  ...rest
}: SwitchButtonProps): ReactElement {
  return (
    <button {...rest} className={on ? LOOK[look].on : LOOK[look].off}>
      {Icon && look === 'well-icon' ? <Icon className="h-3.5 w-3.5 flex-shrink-0" /> : null}
      {(look === 'check' || look === 'check-caps') && on && (
        <CheckCircle className="mr-1 inline h-3 w-3" />
      )}
      {children}
    </button>
  )
}
