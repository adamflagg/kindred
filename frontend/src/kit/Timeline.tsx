import { Fragment, type ReactNode } from 'react'
import { Home } from 'lucide-react'

import { Tooltip } from './Tooltip'

/**
 * Timeline. PROVISIONAL (kit capture 13): captured as-is from camper/JourneyRows.tsx (the grid, its
 * rail and dot) and weekend/HouseholdJourneyCard.tsx (the gradient rail and its dot). The row model
 * stays in the module (camper/journeyRowModel.ts); the kit takes plain rows.
 */

export interface TimelineRowStatus {
  readonly letter: string
  readonly colorClass: string
  readonly title: string | undefined
}

export interface TimelineRow {
  readonly key: string
  readonly year: number
  readonly showYear: boolean
  readonly isCurrentYear: boolean
  readonly session: string
  readonly subtitle: string | undefined
  readonly cabin: string | undefined
  readonly cabinRecorded: string | undefined
  readonly status: TimelineRowStatus | undefined
  readonly showNow: boolean
}

export type TimelineGridVariant = 'full' | 'compact'

const VARIANTS = {
  full: {
    showSubtitle: true,
    rail: 'gradient',
    pastDot: 'pastFull',
    grid: 'grid-cols-[0.75rem_3rem_minmax(0,max-content)_minmax(0,1fr)_auto] gap-x-3 gap-y-2',
    currentYear: 'font-display text-forest-700 dark:text-forest-300 text-base font-bold',
    pastYear: 'font-display text-foreground/80 font-bold',
    session: 'text-sm',
    subtitle: 'text-xs',
    cabin: 'text-sm',
    icon: 'h-3.5 w-3.5',
    badge: 'text-[10px]',
  },
  compact: {
    showSubtitle: false,
    rail: 'flat',
    pastDot: 'pastCompact',
    grid: 'grid-cols-[0.75rem_2.75rem_minmax(0,max-content)_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5',
    currentYear: 'text-forest-700 dark:text-forest-300 text-sm font-bold',
    pastYear: 'text-foreground text-sm font-semibold',
    session: 'text-xs',
    subtitle: 'text-[10px]',
    cabin: 'text-xs',
    icon: 'h-3 w-3',
    badge: 'text-[9px]',
  },
} as const

const RAIL_LINE = {
  gradient:
    'from-forest-300 via-forest-400 to-forest-300 dark:from-forest-700 dark:via-forest-600 dark:to-forest-700 bg-gradient-to-b',
  flat: 'bg-forest-200 dark:bg-forest-800',
} as const

export type TimelineDotTone = 'current' | 'flagged' | 'pastFull' | 'pastCompact'

const DOT_TONE: Record<TimelineDotTone, string> = {
  flagged: 'bg-amber-400 ring-2 ring-amber-100 dark:bg-amber-600 dark:ring-amber-900',
  current: 'bg-forest-600 ring-forest-100 dark:ring-forest-900 ring-2',
  pastFull: 'bg-forest-400 dark:bg-forest-600',
  pastCompact: 'bg-forest-300 dark:bg-forest-700',
}

/** The line centred on the dot column (12px wide, line at 5px + 1px half-width). */
export function TimelineRail({
  line,
  children,
}: {
  readonly line: 'gradient' | 'flat'
  readonly children: ReactNode
}) {
  return (
    <div className="relative">
      <div className={`absolute top-1 bottom-1 left-[5px] w-0.5 ${RAIL_LINE[line]}`} />
      {children}
    </div>
  )
}

export function TimelineDot({
  tone,
  dimmed,
  className,
  col,
}: {
  readonly tone: TimelineDotTone
  /**
   * The journey grid's past-row dim. Given (true or false), it takes a slot after
   * `rounded-full`, as JourneyRows wrote it; omitted, there is no slot (the household rail).
   */
  readonly dimmed?: boolean
  /** Placement only (the household rail's `flex-shrink-0`), before `rounded-full`. */
  readonly className?: string
  /** Rendered as `data-col` (a test query handle). */
  readonly col?: string
}) {
  const place = className !== undefined ? `${className} ` : ''
  const dim = dimmed === undefined ? '' : `${dimmed ? 'opacity-75' : ''} `
  return (
    <div
      {...(col !== undefined ? { 'data-col': col } : {})}
      className={`relative z-10 h-3 w-3 ${place}rounded-full ${dim}${DOT_TONE[tone]}`}
    />
  )
}

export function TimelineGrid({
  rows,
  variant = 'full',
}: {
  readonly rows: readonly TimelineRow[]
  readonly variant?: TimelineGridVariant
}) {
  const sz = VARIANTS[variant]
  return (
    <TimelineRail line={sz.rail}>
      <div data-testid="journey-rows" className={`grid items-center ${sz.grid}`}>
        {rows.map((row) => {
          // A past row is dimmed as a whole; with no row wrapper, every cell carries it.
          const dim = row.isCurrentYear ? '' : 'opacity-75'
          return (
            <Fragment key={row.key}>
              <TimelineDot
                col="dot"
                dimmed={!row.isCurrentYear}
                tone={row.isCurrentYear ? (row.status ? 'flagged' : 'current') : sz.pastDot}
              />

              <div
                data-col="year"
                className={`${row.isCurrentYear ? sz.currentYear : sz.pastYear} ${dim}`}
              >
                {row.showYear ? row.year : ''}
              </div>

              <div data-col="session" className={`flex min-w-0 flex-col ${dim}`}>
                <span className={`text-muted-foreground min-w-0 truncate ${sz.session}`}>
                  {row.session}
                </span>
                {sz.showSubtitle && row.subtitle !== undefined && (
                  <span
                    className={`text-muted-foreground/70 min-w-0 truncate leading-tight ${sz.subtitle}`}
                  >
                    {row.subtitle}
                  </span>
                )}
              </div>

              {/* An empty cell when there is no label: every later cell would slide left. */}
              <div data-col="cabin" data-testid="journey-cabin-cell" className={`min-w-0 ${dim}`}>
                {row.cabin !== undefined && (
                  <span
                    className={`flex min-w-0 items-center gap-1 ${sz.cabin} ${
                      row.cabin === 'Unassigned'
                        ? 'text-amber-600 italic dark:text-amber-400'
                        : 'text-foreground font-medium'
                    }`}
                  >
                    <Home className={`${sz.icon} flex-shrink-0 opacity-60`} />
                    {row.cabinRecorded !== undefined ? (
                      <Tooltip
                        content={`Recorded as "${row.cabinRecorded}" that season`}
                        data-testid="camp-journey-cabin-provenance"
                        pinOnClick={false}
                        className="decoration-muted-foreground/60 min-w-0 text-left underline decoration-dotted underline-offset-2"
                      >
                        <span className="block truncate">{row.cabin}</span>
                      </Tooltip>
                    ) : (
                      <span className="min-w-0 truncate">{row.cabin}</span>
                    )}
                  </span>
                )}
              </div>

              <div data-col="badge" className={dim}>
                {row.status ? (
                  <span
                    className={`rounded px-1 py-0.5 leading-none font-bold ${sz.badge} ${row.status.colorClass}`}
                    title={row.status.title}
                  >
                    {row.status.letter}
                  </span>
                ) : (
                  row.showNow && (
                    <span
                      className={`bg-forest-600 rounded px-1.5 py-0.5 font-bold text-white ${sz.badge}`}
                    >
                      Now
                    </span>
                  )
                )}
              </div>
            </Fragment>
          )
        })}
      </div>
    </TimelineRail>
  )
}
