import type { LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react'

/**
 * The switches `Segmented` does not draw. A switch that picks one thing is the 26px grey strip with the
 * green pick (`Segmented`; owner, 2026-12-23). What stays here, unchanged and still provisional: the
 * filters where several can be ticked (`well-icon` on the weekend Roster tab). New code uses `Segmented`. Always a `<button>`: it adds no
 * attribute the call site did not pass.
 */
export type SwitchLook = 'well-icon'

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

const LOOK: Readonly<Record<SwitchLook, LookClasses>> = {
  'well-icon': {
    on: `${WELL_ICON} bg-primary text-primary-foreground shadow-lodge-sm`,
    off: `${WELL_ICON} text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80`,
  },
}

export type SwitchWellLook = 'well-wrap'

/** The element around a group of these switches. */
// eslint-disable-next-line react-refresh/only-export-components -- class map for the wells around the switches, kept beside the button it frames
export const SWITCH_WELL: Readonly<Record<SwitchWellLook, string>> = {
  'well-wrap':
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex flex-wrap items-center gap-1 rounded-xl border p-1',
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
      {Icon && <Icon className="h-3.5 w-3.5 flex-shrink-0" />}
      {children}
    </button>
  )
}
