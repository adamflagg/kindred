import type { ReactNode } from 'react'

/**
 * Chart frames (C1 capture, provisional): the card a chart sits in and the head above it,
 * copied class for class from the chart call sites. Axes, legends and tooltips stay with the
 * chart; this owns only the frame and the empty body.
 */

export type ChartFrameBody = 'block' | 'column' | 'flat'
export type ChartFrameHead = 'stack' | 'tight' | 'split' | 'baseline' | 'small' | 'headline'

const H3_STACK = 'text-foreground mb-4 text-base font-semibold'
const H3_TIGHT = 'text-foreground mb-2 text-base font-semibold'
const H3_PLAIN = 'text-foreground text-base font-semibold'
/** A finding in words, not a name ("96 campers have applied, 6 more than 2026 …"). On paper it wears the page's letter. */
const H3_HEADLINE =
  'text-foreground mb-1 font-sans text-[19px] leading-snug font-bold tracking-normal print:[font-family:inherit]'
const H3_SMALL = 'text-foreground mb-3 text-sm font-semibold'

function Head({
  head,
  title,
  right,
}: {
  readonly head: ChartFrameHead
  readonly title: ReactNode
  readonly right: ReactNode
}) {
  switch (head) {
    case 'stack':
      return title ? <h3 className={H3_STACK}>{title}</h3> : null
    case 'tight':
      return title ? <h3 className={H3_TIGHT}>{title}</h3> : null
    case 'small':
      return title ? <h3 className={H3_SMALL}>{title}</h3> : null
    case 'headline':
      return title ? <h3 className={H3_HEADLINE}>{title}</h3> : null
    case 'split':
      return title || right ? (
        <div className="mb-2 flex items-center justify-between gap-2">
          {title ? <h3 className={H3_PLAIN}>{title}</h3> : null}
          {right}
        </div>
      ) : null
    case 'baseline':
      if (!title) return null
      return right ? (
        <div className="mb-2 flex items-baseline gap-3">
          <h3 className={H3_PLAIN}>{title}</h3>
          <span className="ml-auto">{right}</span>
        </div>
      ) : (
        <h3 className={H3_TIGHT}>{title}</h3>
      )
  }
}

export function ChartFrame({
  body = 'block',
  head = 'stack',
  title,
  right,
  className = '',
  tour,
  children,
}: {
  readonly body?: ChartFrameBody
  readonly head?: ChartFrameHead
  readonly title?: ReactNode
  readonly right?: ReactNode
  /** Appended to the block and column roots; the flat root takes none. */
  readonly className?: string
  /** Becomes `data-tour`. */
  readonly tour?: string
  readonly children: ReactNode
}) {
  const rootClass =
    body === 'flat'
      ? 'border-border bg-card rounded-lg border p-4'
      : body === 'column'
        ? `card-lodge flex flex-col px-4 pt-4 pb-4 ${className}`
        : `card-lodge p-4 ${className}`
  return (
    <div className={rootClass} {...(tour !== undefined && { 'data-tour': tour })}>
      <Head head={head} title={title} right={right} />
      {children}
    </div>
  )
}

export function ChartEmpty({
  height,
  children,
}: {
  readonly height?: number
  readonly children: ReactNode
}) {
  return height === undefined ? (
    <div className="text-muted-foreground flex h-[200px] items-center justify-center">
      {children}
    </div>
  ) : (
    <div className="text-muted-foreground flex items-center justify-center" style={{ height }}>
      {children}
    </div>
  )
}
