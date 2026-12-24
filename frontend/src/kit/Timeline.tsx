import { Fragment, type ReactNode } from 'react'
import { Home } from 'lucide-react'

import { Chip } from './Chip'
import type { ChipTone } from './chipLooks'
import { KIT_SMALL } from './tokens'
import { Tooltip } from './Tooltip'

/**
 * Timeline. PROVISIONAL (kit capture 13): captured as-is from camper/JourneyRows.tsx. The row model
 * stays in the module (camper/journeyRowModel.ts); the kit takes plain rows.
 */

export interface TimelineRowStatus {
  readonly letter: string
  readonly tone: ChipTone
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
  /** What to say where there is no `cabin` ("No cabin on file"): quiet words, no house icon. */
  readonly noCabin?: string | undefined
  /** The name wraps rather than ending in an ellipsis: a lodging name says the room last. */
  readonly wrapCabin?: boolean
  readonly cabinRecorded: string | undefined
  readonly status: TimelineRowStatus | undefined
  readonly showNow: boolean
  /**
   * A control for the row, drawn on its own line under the cabin and in line
   * with the cabin's name. The cabin takes the badge column too and wraps, so
   * give it only to a row with no badge.
   */
  readonly action?: ReactNode
  /** A control at the end of the row's own line, in the badge column. A row has this, `action` or neither. */
  readonly endAction?: ReactNode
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
    // Past the cabin's icon and its gap, to where the name starts.
    action: 'pl-[1.125rem]',
    statusShape: 'r-1x0.5-10-b+leading-none',
    nowShape: 'r-1.5x0.5-10-b',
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
    action: 'pl-4',
    statusShape: 'r-1x0.5-9-b+leading-none',
    nowShape: 'r-1.5x0.5-9-b',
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
  col,
}: {
  readonly tone: TimelineDotTone
  /**
   * The journey grid's past-row dim. Given (true or false), it takes a slot after
   * `rounded-full`, as JourneyRows wrote it; omitted, there is no slot.
   */
  readonly dimmed?: boolean
  /** Rendered as `data-col` (a test query handle). */
  readonly col?: string
}) {
  const dim = dimmed === undefined ? '' : `${dimmed ? 'opacity-75' : ''} `
  return (
    <div
      {...(col !== undefined ? { 'data-col': col } : {})}
      className={`relative z-10 h-3 w-3 rounded-full ${dim}${DOT_TONE[tone]}`}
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
          // A row with an action wraps its cabin: an ellipsis would lose its suffix.
          const wrap =
            row.action === undefined && row.wrapCabin !== true ? 'truncate' : 'break-words'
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
              <div
                data-col="cabin"
                data-testid="journey-cabin-cell"
                className={
                  row.action === undefined ? `min-w-0 ${dim}` : `col-span-2 min-w-0 ${dim}`
                }
              >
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
                        <span className={`block ${wrap}`}>{row.cabin}</span>
                      </Tooltip>
                    ) : (
                      <span className={`min-w-0 ${wrap}`}>{row.cabin}</span>
                    )}
                  </span>
                )}
                {row.cabin === undefined && row.noCabin !== undefined && (
                  <span className={`text-muted-foreground block min-w-0 italic ${sz.cabin}`}>
                    {row.noCabin}
                  </span>
                )}
              </div>

              {row.action === undefined ? (
                <div data-col="badge" className={dim}>
                  {row.endAction !== undefined ? (
                    row.endAction
                  ) : row.status ? (
                    <Chip shape={sz.statusShape} tone={row.status.tone} title={row.status.title}>
                      {row.status.letter}
                    </Chip>
                  ) : (
                    row.showNow && (
                      <Chip shape={sz.nowShape} tone="forest-600.white.nodark">
                        Now
                      </Chip>
                    )
                  )}
                </div>
              ) : (
                <div className={`col-span-2 col-start-4 -mt-1 flex ${sz.action} ${dim}`}>
                  {row.action}
                </div>
              )}
            </Fragment>
          )
        })}
      </div>
    </TimelineRail>
  )
}

export interface SeasonTimelineItem {
  readonly id: string
  readonly name: string
  /** The small grey line after the name ("Jun 1, 3 weeks"). */
  readonly detail: string
  /** The flags under the name (kit chips). */
  readonly chips: ReactNode
  /** The right-hand badge ("Now", "To link"); a kit chip. */
  readonly badge?: ReactNode
  readonly tone: TimelineDotTone
}

export interface SeasonTimelineRow {
  readonly season: number
  readonly items: readonly SeasonTimelineItem[]
}

/**
 * A session's years as a rail (design-language: Season timeline): one row per item, the year on its
 * first item, the open item boxed, every season but `currentSeason` dimmed. A season with nothing reads "Not in <year>"
 * on a dashed dot. Rows come in the order the page wants them (newest first).
 */
export function SeasonTimeline({
  rows,
  currentId,
  currentSeason,
  onOpen,
}: {
  readonly rows: readonly SeasonTimelineRow[]
  /** The open item. */
  readonly currentId: string
  /** The season it is now: its row is green, the others dimmed. Without it no row says it is current. */
  readonly currentSeason?: number
  readonly onOpen: (id: string) => void
}) {
  return (
    <TimelineRail line="gradient">
      <div className={`grid items-start ${VARIANTS.full.grid}`}>
        {rows.map((row) => {
          const current = row.season === currentSeason
          const dim = current ? '' : 'opacity-75'
          const yearClass = current ? VARIANTS.full.currentYear : VARIANTS.full.pastYear
          if (row.items.length === 0) {
            return (
              <Fragment key={`gap-${row.season}`}>
                <svg
                  data-testid="gap-dot"
                  viewBox="0 0 12 12"
                  className="bg-card text-muted-foreground/70 relative z-10 mt-1 h-3 w-3 rounded-full"
                >
                  {/* Six dashes round r=5: a dashed border this small leaves uneven scraps. */}
                  <circle
                    cx="6"
                    cy="6"
                    r="5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeDasharray="3.1 2.136"
                  />
                </svg>
                <div className={`${yearClass} ${dim}`}>{row.season}</div>
                <div className={`text-muted-foreground text-sm italic ${dim}`}>
                  Not in {row.season}
                </div>
                <span />
                <span />
              </Fragment>
            )
          }
          return row.items.map((item, i) => {
            const open = item.id === currentId
            return (
              <Fragment key={item.id}>
                <div className="mt-1">
                  {/* Never dimmed: the rail would show through it. */}
                  <TimelineDot tone={item.tone} />
                </div>
                <div className={`${yearClass} ${dim}`}>{i === 0 ? row.season : ''}</div>
                <button
                  type="button"
                  aria-current={open ? 'true' : undefined}
                  onClick={() => onOpen(item.id)}
                  className={`hover:bg-forest-50 dark:hover:bg-forest-900/40 col-span-2 -ml-2 flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-lg px-2 py-1 text-left ${
                    open
                      ? 'bg-forest-50 ring-forest-300 dark:bg-forest-900/40 dark:ring-forest-700 ring-[1.5px]'
                      : dim
                  }`}
                >
                  <span className={`text-foreground text-sm ${open ? 'font-bold' : 'font-medium'}`}>
                    {item.name}{' '}
                    <span className={`${KIT_SMALL} font-normal`}>
                      {item.detail.split(/(?<=,) /).map((part, n) => (
                        // A line breaks between the parts, never inside one.
                        <Fragment key={`${String(n)}:${part}`}>
                          {n > 0 && ' '}
                          <span className="inline-block">{part}</span>
                        </Fragment>
                      ))}
                    </span>
                  </span>
                  {item.chips !== null && item.chips !== undefined && (
                    <span className={`${KIT_SMALL} flex flex-wrap gap-1`}>{item.chips}</span>
                  )}
                </button>
                <div className={`mt-1.5 ${dim}`}>{item.badge}</div>
              </Fragment>
            )
          })
        })}
      </div>
    </TimelineRail>
  )
}
