import { Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  LOADING_BLOCK,
  SPINNER_RING,
  STATE_LINE,
  SPINNER_SIZE,
  SPINNER_TONE,
  type LoadingBlockLook,
  type LoadingBlockVariant,
  type SpinnerRingVariant,
  type SpinnerSize,
  type SpinnerTone,
  type StateLineTone,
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

/**
 * A lone text line that stands in for a region (kit `state` family). The tone (colour, size,
 * italic) is the kit's; the tag and placement (`className`: margin, padding, text-center, flex)
 * are the caller's. `bare` renders no class attribute when there is no `className`.
 */
export function StateLine({
  tone,
  as = 'p',
  className,
  testId,
  children,
}: {
  tone: StateLineTone
  as?: 'p' | 'div' | 'span' | 'li'
  className?: string | undefined
  testId?: string
  children: ReactNode
}) {
  const Tag = as
  return (
    <Tag className={join(STATE_LINE[tone], className) || undefined} data-testid={testId}>
      {children}
    </Tag>
  )
}

// KEPT — deliberately NOT deleted by kindred#2379, despite that issue naming
// this exact line: `role="status"` is not an AT announcement here (no AT
// users, per frontend/CLAUDE.md), it is the query handle `ProtectedRoute`,
// `AdminRoute`, and `RequirePermission`'s tests use for "still loading" — see
// this file's own regression test (kindred#2348) and its comment.
export const FullPageSpinner = () => (
  <div className="flex min-h-screen items-center justify-center" role="status">
    <Spinner size="12" tone="primary" />
  </div>
)

// Loading skeleton component for route transitions
export function PageSkeleton() {
  return (
    <div className="animate-pulse space-y-6 p-6">
      {/* Header skeleton */}
      <div className="card-lodge p-6">
        <div className="flex items-center gap-4">
          <div className="bg-muted h-12 w-12 rounded-xl" />
          <div className="flex-1 space-y-2">
            <div className="bg-muted h-6 w-48 rounded-lg" />
            <div className="bg-muted h-4 w-32 rounded-lg" />
          </div>
        </div>
      </div>
      {/* Content skeleton */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {[...Array(8)].map((_, i) => (
          <div key={i} className="card-lodge space-y-3 p-4">
            <div className="bg-muted h-5 w-3/4 rounded-lg" />
            <div className="bg-muted h-4 w-1/2 rounded-lg" />
            <div className="space-y-2">
              <div className="bg-muted h-3 rounded-lg" />
              <div className="bg-muted h-3 w-5/6 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
