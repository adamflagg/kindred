/**
 * The top of Trends > Velocity and Trends > Cancellations (owner's pick A, 2026-12-26): what the page says first, one
 * chart, and the seasons beside it in a table that is the chart's key, its season picker, the figures and the hover card
 * in one. Pointing at the chart moves the table to that day; it rests on today, or on the season's last day. The view it
 * reads is `seasonView.ts`; what differs on Cancellations is in `PAGE`.
 */
import type { OneOrMore } from '../../utils/analyticsPick'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { ChartFrame } from '../../kit/ChartFrame'
import { Checkbox } from '../../kit/Checkbox'
import { DefinitionNotes, DefRef } from '../../kit/DefinitionNotes'
import type { DefinitionNote } from '../../kit/DefinitionNotes'
import { Segmented } from '../../kit/Segmented'
import { EmptyPanel } from '../../kit/States'
import { SeasonTotalChart, SeasonWeekChart } from '../../kit/charts/SeasonCharts'
import { SeasonRingKey } from '../../kit/charts/SeasonRing'
import { SeasonTable } from '../../kit/charts/SeasonTable'
import type { SeasonTableRow } from '../../kit/charts/SeasonTable'
import type { SeasonChartRow, SeasonLine } from '../../kit/charts/seasonChartTypes'
import { seasonColor } from '../../kit/charts/seasonLook'
import { KIT_LINK_SM, KIT_SMALL, KIT_TOOLBAR_PAGE } from '../../kit/tokens'
import { deltaInk } from '../../utils/deltaTokens'
import { formatCount, formatSignedCount } from '../../utils/numberFormat'
import type { GenderBasis } from '../../types/velocity'
import { NotComparedLine } from '../metrics/NotComparedLine'
import { GenderBasisPicker } from './GenderBasisPicker'
import {
  canCompare,
  differentCalendarsLine,
  gapDays,
  headline,
  newKeyOf,
  notComparedNotes,
  nothingToCompare,
  openingMarks,
  openingRings,
  restDay,
  restWeek,
  ringNote,
  runningRows,
  seasonLines,
  totalKeyOf,
  unlikeDays,
  weeklyRows,
} from './seasonView'
import type { SeasonRow, SeasonView } from './seasonView'
import { useChartRange } from './useChartRange'
import type { SeasonCount, VelocityCount } from './velocityCompare'

export type VelocityChart = 'total' | 'gap' | 'weekly'

const COUNTS = [
  { value: 'applications', label: 'Applications', tour: 'velocity-count-applications' },
  { value: 'enrolled', label: 'Enrolled', tour: 'velocity-count-enrolled' },
] as const satisfies ReadonlyArray<{ value: VelocityCount; label: string; tour: string }>

/** The words and the colours of a page. `tour` starts the names of its tour stops. */
const PAGE = {
  velocity: {
    tour: 'velocity',
    gap: 'Ahead or behind',
    up: (year: number) => `Up: ${String(year)} is ahead.`,
    change: 'up-good',
  },
  cancellations: {
    tour: 'cancel-velocity',
    gap: 'More or fewer',
    up: (year: number) => `Up: more have cancelled in ${String(year)}.`,
    change: 'up-bad',
  },
} as const
type Change = (typeof PAGE)[keyof typeof PAGE]['change']

const MOST_SEASONS = 5
const NO_LINES: readonly SeasonLine[] = []

/** What the page's `useVelocityControls` gives this part. */
export interface VelocitySeasonControls {
  priorYearOptions: readonly number[]
  selectedPriorYears: readonly number[]
  splitByGender: boolean
  togglePriorYear: (year: number) => void
  handleGenderToggle: (enabled: boolean) => void
  genderBasis: GenderBasis
  setGenderBasis: (basis: GenderBasis) => void
}

function captionOf(count: SeasonCount, weekly: boolean): string {
  if (count === 'cancelled') {
    return weekly
      ? 'Camper-sessions cancelled in that week of each season'
      : 'Camper-sessions cancelled by that day of each season'
  }
  if (count === 'enrolled') {
    return weekly
      ? 'Camper-sessions enrolled and cancelled in that week of each season'
      : 'Camper-sessions enrolled on that day of each season'
  }
  return weekly
    ? 'Campers who first applied in that week of each season'
    : 'Campers who had applied by that day of each season. Cancelled is camper-sessions.'
}

function ChangeText({ change, look }: { change: number | null | undefined; look: Change }) {
  if (change === undefined) return null
  return (
    <span className={`font-semibold ${deltaInk(change ?? 0, look)}`}>
      {change === null ? '—' : formatSignedCount(change)}
    </span>
  )
}

const cell = (figure: number | null | undefined) =>
  figure === undefined ? '' : formatCount(figure)

export function VelocitySeasons({
  view,
  controls,
  onCount,
  duration,
  drawnKey,
  notes,
  headlineNotes,
  cancelledNoteN,
  lead,
  genderNotes,
  addedIn,
}: {
  view: SeasonView
  controls: VelocitySeasonControls
  /** Velocity's choice of what to count; a page with one count gives none. */
  onCount?: (count: VelocityCount) => void
  /** The session length the answer is for: a compared season that ran none of it has nothing to be ahead of. */
  duration?: OneOrMore<string> | undefined
  /** Names what the chart draws: a zoom clears when it changes. */
  drawnKey: string
  notes: readonly DefinitionNote[]
  /** The numbers of the notes the line on top points at. */
  headlineNotes: readonly number[]
  cancelledNoteN?: number
  /** Under that line, over the chart. */
  lead?: ReactNode
  genderNotes: ReactNode
  /** Under the table: with one session picked, what last year's figures add in. */
  addedIn: ReactNode
}) {
  const { data, count, comparisonYear, split } = view
  const [picked, setPicked] = useState<VelocityChart>('total')
  const page = PAGE[count === 'cancelled' ? 'cancellations' : 'velocity']
  const compares = canCompare(view)
  const nothing = nothingToCompare(view, duration)
  const charts = [
    { value: 'total', label: 'Running total', tour: `${page.tour}-chart-total` },
    ...(compares
      ? [
          {
            value: 'gap',
            label: page.gap,
            // The tour tells of the line: with none to draw it passes the view over
            ...(nothing === null && { tour: `${page.tour}-chart-gap` }),
          } as const,
        ]
      : []),
    { value: 'weekly', label: 'Week by week', tour: `${page.tour}-chart-weekly` },
  ] as const satisfies ReadonlyArray<{ value: VelocityChart; label: string; tour?: string }>
  const chart = picked === 'gap' && !compares ? 'total' : picked
  const weekly = chart === 'weekly'
  const empty = chart === 'gap' ? nothing : null
  const [pointed, setPointed] = useState<number | null>(null)
  const onPoint = useCallback((at: number | null) => setPointed(at), [])

  const rows = weekly ? view.weekly : view.daily
  const place = (row: SeasonChartRow | undefined) =>
    Number(row?.[weekly ? 'week_number' : 'day_offset'] ?? 0)
  const range = useChartRange({
    weekly,
    first: place(rows[0]),
    last: place(rows.at(-1)),
    today: data.today_day_offset ?? null,
    start: data.season_start,
    resetKey: `${drawnKey}:${count}`,
  })

  // The charts are memoised, so pointing at one redraws the table and not the lines
  const drawn = useMemo(() => {
    const newKey = newKeyOf(count)
    const of = (key: string, now: boolean) => seasonLines(view, key).filter((l) => l.now === now)
    const cancels = count === 'enrolled'
    return {
      lines: seasonLines(view, totalKeyOf(count)),
      rings: openingRings(view),
      gap:
        comparisonYear === null
          ? null
          : {
              color: seasonColor(data.year - comparisonYear),
              upIsBad: count === 'cancelled',
            },
      gapRows: gapDays(view),
      unlike: unlikeDays(view),
      now: of(newKey, true),
      priors: of(newKey, false),
      nowCancelled: cancels ? of('weekly_cancelled', true) : NO_LINES,
      priorsCancelled: cancels ? of('weekly_cancelled', false) : NO_LINES,
      dayMarks: openingMarks(view, false),
      weekMarks: openingMarks(view, true),
    }
  }, [view, count, comparisonYear, data.year])

  const rest = weekly ? restWeek(view) : restDay(view)
  // A day pointed at on the other chart is no week of this one: the charts say when the pointer leaves
  const at = pointed ?? rest
  const seasonRows = weekly ? weeklyRows(view, at) : runningRows(view, at)
  const cancels = count === 'enrolled' || (count === 'applications' && !weekly)
  const running = weekly
    ? data.combined.weekly.find((w) => w.week_number === at && w.is_partial)
    : undefined
  const title = weekly
    ? `Week ${String(at)}${running ? `, ${String(running.days_in_week)} of 7 days so far` : ''}`
    : at < 0
      ? 'Week 0, before registration opened'
      : `Day ${String(at + 1)}, week ${String(Math.floor(at / 7) + 1)}${at === data.today_day_offset ? ', today' : ''}`

  const tableRow = (row: SeasonRow): SeasonTableRow => ({
    id: row.id,
    name: row.name,
    date: row.date,
    color: row.color,
    dashed: row.dashed,
    strong: split ? row.color === null : row.now,
    cells: [
      formatCount(row.value),
      ...(weekly ? [] : [<ChangeText key="change" change={row.change} look={page.change} />]),
      ...(cancels ? [cell(row.cancelled)] : []),
      ...(weekly
        ? []
        : [
            <span key="final" className="text-muted-foreground font-normal">
              {cell(row.final)}
            </span>,
          ]),
    ],
    ...(row.picks && {
      pick: { label: String(row.year), onRemove: () => controls.togglePriorYear(row.year) },
    }),
  })
  const others = controls.priorYearOptions
    .slice(0, MOST_SEASONS)
    .filter((year) => !controls.selectedPriorYears.includes(year))
  const oneMost = split && controls.selectedPriorYears.length > 0
  const calendars = weekly || !compares || nothing ? null : differentCalendarsLine(view)
  const notCompared = notComparedNotes(view)
  // The rings are on the running total
  const rings = chart === 'total' ? ringNote(view) : null
  // By gender the names are long: "Another identity 2026"
  const endRoom = split ? 32 + 7 * Math.max(0, ...drawn.lines.map((line) => line.label.length)) : 60

  return (
    <div className="space-y-3">
      <div className={KIT_TOOLBAR_PAGE} data-tour={`${page.tour}-controls`} data-app-chrome>
        {onCount && count !== 'cancelled' && (
          <Segmented label="Count" value={count} options={COUNTS} onChange={onCount} />
        )}
        <Segmented
          label="Chart"
          value={chart}
          options={charts}
          onChange={(value) => {
            setPicked(value)
            setPointed(null)
          }}
        />
        <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
          <Checkbox
            look="accentMd"
            checked={split}
            onChange={(e) => controls.handleGenderToggle(e.target.checked)}
            aria-label="Split by gender"
          />
          Split by gender
        </label>
        {split && (
          <GenderBasisPicker value={controls.genderBasis} onChange={controls.setGenderBasis} />
        )}
        <span className="ml-auto flex items-center gap-2" data-tour={`${page.tour}-range`}>
          {empty ? null : range.own ? (
            <>
              <span className="text-foreground font-medium whitespace-nowrap">
                {range.own}
                {range.fit && chart === 'total' && ', axis not from 0'}
              </span>
              <button type="button" className={KIT_LINK_SM} onClick={range.undo}>
                Undo zoom
              </button>
            </>
          ) : (
            <span className={`${KIT_SMALL} whitespace-nowrap`}>Drag across to zoom</span>
          )}
          <Segmented
            label="Weeks shown"
            value={range.picked}
            options={range.options}
            onChange={range.pick}
          />
        </span>
      </div>

      <ChartFrame
        body="block"
        head="headline"
        tour={`${page.tour}-chart`}
        title={
          <>
            {headline(view)}
            {headlineNotes.map((n) => (
              <DefRef key={n} n={n} />
            ))}
          </>
        }
      >
        {lead}
        <div className="grid grid-cols-1 gap-4 min-[1000px]:grid-cols-[minmax(0,1fr)_min-content]">
          <div className="min-w-0" key={data.year}>
            {weekly ? (
              <>
                <SeasonWeekChart
                  rows={view.weekly}
                  now={drawn.now}
                  priors={drawn.priors}
                  nowCancelled={drawn.nowCancelled}
                  priorsCancelled={drawn.priorsCancelled}
                  start={data.season_start}
                  range={range.range}
                  marks={drawn.weekMarks}
                  onWeek={onPoint}
                  onRange={range.drag}
                />
                <p className={`${KIT_SMALL} pl-11`}>
                  {`Columns: ${String(data.year)}${count === 'enrolled' ? ', cancelled below the line' : ''}. Short lines: the seasons compared, same week. A pale column is a week still running.`}
                </p>
              </>
            ) : empty ? (
              <EmptyPanel frame={false} title={empty} />
            ) : chart === 'gap' && drawn.gap ? (
              <>
                <p className={`${KIT_SMALL} pl-11`}>
                  {`The line at 0 is ${String(comparisonYear)} on the same registration day. ${page.up(data.year)}${drawn.unlike ? ' Grey: one season was open to all and the other not yet.' : ''}`}
                </p>
                <SeasonTotalChart
                  rows={drawn.gapRows}
                  lines={NO_LINES}
                  gap={drawn.gap}
                  shade={drawn.unlike}
                  start={data.season_start}
                  range={range.range}
                  marks={drawn.dayMarks}
                  onDay={onPoint}
                  onRange={range.drag}
                />
              </>
            ) : (
              <SeasonTotalChart
                rows={view.daily}
                lines={drawn.lines}
                rings={drawn.rings}
                start={data.season_start}
                range={range.range}
                marks={drawn.dayMarks}
                fit={range.fit}
                endRoom={endRoom}
                onDay={onPoint}
                onRange={range.drag}
              />
            )}
          </div>
          <div
            className="border-border pt-1 min-[1000px]:min-w-[350px] min-[1000px]:border-l min-[1000px]:pl-5"
            data-tour={`${page.tour}-seasons`}
          >
            <SeasonTable
              title={title}
              caption={captionOf(count, weekly)}
              columns={[
                weekly ? (count === 'cancelled' ? 'Cancelled' : 'New') : 'That day',
                ...(weekly ? [] : [`${String(data.year)} vs it`]),
                ...(cancels
                  ? [
                      <span key="cancelled">
                        Cancelled
                        {cancelledNoteN !== undefined && <DefRef n={cancelledNoteN} />}
                      </span>,
                    ]
                  : []),
                ...(weekly ? [] : ['Final']),
              ]}
              rows={seasonRows.map(tableRow)}
              add={{
                options: others.map((year) => ({ label: String(year), disabled: oneMost })),
                onAdd: (label) => controls.togglePriorYear(Number(label)),
                ...(split && { hint: 'Limited to 1 prior year when gender split is on' }),
              }}
            />
            {(calendars ?? rings) && (
              <p className={`${KIT_SMALL} border-border mt-4 border-t pt-3`}>
                <b className="text-foreground">Different calendars.</b> {calendars}
                {rings && (
                  <>
                    {' '}
                    <SeasonRingKey /> <span>{rings}</span>
                  </>
                )}
              </p>
            )}
            {notCompared.map((note) => (
              <div key={note.text} className="border-border mt-4 border-t pt-3">
                <NotComparedLine note={note} />
              </div>
            ))}
            {addedIn && <div className="border-border mt-4 border-t pt-3">{addedIn}</div>}
          </div>
        </div>
        {genderNotes}
        {notes.length > 0 && (
          <div className="border-border mt-3 border-t">
            <DefinitionNotes notes={notes} />
          </div>
        )}
      </ChartFrame>
    </div>
  )
}
