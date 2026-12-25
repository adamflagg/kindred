import type { ConfirmationOut } from '../../../types/api-generated'
import { formatShortDate } from '../../../kit/dates'
import { CM_PENDING_WORD } from '../requests/views'
import { formatGap } from '../money/formatGap'
import { formatMoney } from '../../../kit/money'
import { FORM_SOURCE_WORDS, ORIGIN_WORDS, type FormSource, type MarkOrigin } from './words'
import { StatusPill } from '../../../kit/Pills'

/**
 * Where a request came from (design-language rule 9): "added" and "match" are outlined (`line`); "check", a request made
 * from registration that is still to be reviewed, is amber. Requests and the household card both draw it here, and both
 * say its reason on a line of their own; the title repeats that line.
 */
export function OriginMark({
  origin,
  title,
  className,
}: {
  origin: MarkOrigin
  title?: string | undefined
  /** Placement only (StatusPill). */
  className?: string | undefined
}) {
  return (
    <StatusPill tone={origin === 'check' ? 'amber' : 'line'} title={title} className={className}>
      {ORIGIN_WORDS[origin]}
    </StatusPill>
  )
}

/**
 * Which aid form a figure or an ask came from (design-language rule 9): one outlined `line` chip, the same mark on
 * Form intake's Form asked and on the household page's answer sets. Form intake marks only the adult aid form (CampMinder
 * rows have always been unmarked); the household page names both. It sits before text that may cut, so it never cuts.
 */
export function FormSourceMark({
  source,
  title,
}: {
  source: FormSource
  title?: string | undefined
}) {
  return (
    <StatusPill tone="line" title={title}>
      {FORM_SOURCE_WORDS[source]}
    </StatusPill>
  )
}

/**
 * The confirmation state beside every Posted figure (D59; posted-words.html E): pending · ✓ confirmed
 * (date) · CampMinder shows $X · short/over $Y · Missing in CM · reversed (date). CampMinder's own
 * figure appears only when it disagrees. The gap is exact to the cent (D74). "pending" and "Missing in
 * CM" are the grid's own words (owner V1: one vocabulary); pending is the CM ✓ chip's constant.
 */
export function ConfirmationState({ confirmation }: { confirmation: ConfirmationOut }) {
  const on = confirmation.on ? ` ${formatShortDate(confirmation.on)}` : ''
  switch (confirmation.status) {
    case 'awaiting_sync':
      return <StatusPill tone="muted">{CM_PENDING_WORD}</StatusPill>
    case 'confirmed':
      return <StatusPill tone="ok">✓ confirmed{on}</StatusPill>
    case 'short':
    case 'over':
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">
            CampMinder shows {formatMoney(confirmation.in_campminder)}
          </span>
          <StatusPill tone="amber">
            {formatGap(confirmation.locked, confirmation.in_campminder)}
          </StatusPill>
        </span>
      )
    case 'not_in_campminder':
      return <StatusPill tone="amber">Missing in CM</StatusPill>
    case 'reversed':
      return <StatusPill tone="stone">reversed{on}</StatusPill>
  }
}
