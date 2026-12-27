import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import type { AidAsOf } from '../view/asOf'
import { PageBand } from '../../../kit/PageBand'
import { campToday, formatLongDate, formatShortDate } from '../../../kit/dates'
import { Chip } from '../../../kit/Chip'

interface AidPageBandProps {
  icon: LucideIcon
  title: string
  /** A line of its own above the subtitle (the household page's adults). */
  lead?: ReactNode | undefined
  subtitle?: ReactNode | undefined
  /** Money pages pass it (D20: the as-of shows once, here). Pages of counts (Today) leave it out. */
  asOf?: AidAsOf | undefined
  /** The pill's native title: what this page says about the date (which tabs show today), not a sentence row. */
  asOfTitle?: string | undefined
  stats?: ReactNode | undefined
  /** Under it all, the band's whole width. */
  foot?: ReactNode | undefined
  /** CLOSED-SEASONS-DONE (CSD-2): the season is closed (the read's `season_done`), so the subtitle says it is history
   *  in place of the live as-of: "Season 2025 · closed, shown as history". */
  closed?: boolean | undefined
  /** A line under the subtitle, for a mark about the page's record (the household page's `RetiredNote`, OD-08). */
  note?: ReactNode | undefined
}

const CLOSED_SEASON_WORDS = 'closed, shown as history'

function AsOfPill({ asOf, title }: { asOf: AidAsOf; title?: string | undefined }) {
  if (asOf.kind === 'live') return null
  const text =
    asOf.kind === 'past'
      ? `As of ${formatLongDate(asOf.date)}${asOf.axis === 'recorded' ? ' · as recorded' : ''}`
      : `Not a past date: ${asOf.raw} · showing live`
  return (
    <Chip shape="pill" tone="amber" title={title}>
      {text}
    </Chip>
  )
}

/**
 * Kindred's compact band (spec §4.1; D30), as on Users and SessionList: an icon tile, a Fraunces
 * title, a subtitle, optional stats on the right. The as-of sits here once: plain when live, an
 * amber pill for a past day (D20; the pill covers the Remaining line too, D48). No full-width
 * banner, no hero.
 */
export function AidPageBand({
  icon,
  title,
  lead,
  subtitle,
  asOf,
  asOfTitle,
  stats,
  foot,
  closed = false,
  note,
}: AidPageBandProps) {
  const live = closed
    ? CLOSED_SEASON_WORDS
    : asOf?.kind === 'live'
      ? `as of ${formatShortDate(campToday())} (live)`
      : null
  const subtitleNode =
    lead !== undefined || subtitle !== undefined || live !== null ? (
      <>
        {lead !== undefined && <span className="block">{lead}</span>}
        {subtitle}
        {subtitle !== undefined && live !== null ? ' · ' : null}
        {live}
      </>
    ) : undefined
  return (
    <PageBand
      variant="aid"
      icon={icon}
      title={title}
      titleAside={asOf !== undefined ? <AsOfPill asOf={asOf} title={asOfTitle} /> : undefined}
      subtitle={subtitleNode}
      note={note}
      stats={stats}
      foot={foot}
    />
  )
}
