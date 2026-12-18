import { Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  LOADING_BLOCK,
  SPINNER_RING,
  SPINNER_SIZE,
  SPINNER_TONE,
  type LoadingBlockLook,
  type LoadingBlockVariant,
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
  className?: string | undefined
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
  className?: string | undefined
}) {
  return <div className={join(SPINNER_RING[variant], size && SPINNER_SIZE[size], className)} />
}

/**
 * A loading region: one mark plus optional words, one variant per look in use today (kit `state`
 * family). `children` are the words; absent = no words element. `className` is appended to the
 * outer element (placement only); `testId` lands as `data-testid` on it.
 */
export function LoadingBlock({
  variant,
  children,
  className,
  testId,
}: {
  variant: LoadingBlockVariant
  children?: ReactNode
  className?: string | undefined
  testId?: string
}) {
  const look: LoadingBlockLook = LOADING_BLOCK[variant]
  const mark =
    'ring' in look.mark ? (
      <SpinnerRing variant={look.mark.ring} size={look.mark.size} className={look.mark.className} />
    ) : (
      <Spinner size={look.mark.size} tone={look.mark.tone} className={look.mark.className} />
    )
  let words: ReactNode = null
  if (look.words && children !== undefined && children !== null) {
    const W = look.words.tag
    words = W === null ? children : <W className={look.words.className || undefined}>{children}</W>
  }
  const body = (
    <>
      {mark}
      {words}
    </>
  )
  const Outer = look.tag
  return (
    <Outer className={join(look.outer, className)} data-testid={testId}>
      {look.inner ? <div className={look.inner}>{body}</div> : body}
    </Outer>
  )
}
