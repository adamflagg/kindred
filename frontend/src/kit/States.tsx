import { Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import {
  SPINNER_RING,
  SPINNER_SIZE,
  SPINNER_TONE,
  type SpinnerRingVariant,
  type SpinnerSize,
  type SpinnerTone,
} from './stateStyles'

const SPINNER_ICON = { loader: Loader2, refresh: RefreshCw, rotate: RotateCcw } as const

function join(...parts: Array<string | undefined | false>): string {
  return parts.filter(Boolean).join(' ')
}

/**
 * A spinning lucide mark (kit `state` family). `spinning={false}` drops `animate-spin` for the
 * refresh/rotate icons that turn only while busy. `className` is placement only ('mr-2', 'relative').
 */
export function Spinner({
  size,
  tone = 'inherit',
  icon = 'loader',
  spinning = true,
  className,
}: {
  size: SpinnerSize
  tone?: SpinnerTone
  icon?: keyof typeof SPINNER_ICON
  spinning?: boolean
  className?: string
}) {
  const Icon = SPINNER_ICON[icon]
  return (
    <Icon
      className={join(
        SPINNER_TONE[tone],
        SPINNER_SIZE[size],
        spinning && 'animate-spin',
        className
      )}
    />
  )
}

/** A border-drawn spinning ring (kit `state` family); `lodge` is the `spinner-lodge` CSS class. */
export function SpinnerRing({
  variant,
  size,
  className,
}: {
  variant: SpinnerRingVariant
  size?: SpinnerSize | undefined
  className?: string
}) {
  return <div className={join(SPINNER_RING[variant], size && SPINNER_SIZE[size], className)} />
}
