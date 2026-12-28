/**
 * Seasons laid over each other from their first day of registration (owner's pick A, 2026-12-26): `SeasonTotalChart`
 * is the running total by day, or how far one season is ahead of another (`gap`); `SeasonWeekChart` is each week on
 * its own. There is no hover card: the chart says which day the pointer is on (`onDay`, `onWeek`) and the
 * `SeasonTable` beside it reads that day. A drag across the chart picks what it shows (`onRange`). Colours come from
 * `seasonLook.ts`. Neither knows what it counts: that is the page's.
 */
import { memo, useMemo, useRef, useState } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  ZIndexLayer,
  usePlotArea,
  useXAxisScale,
  useYAxisScale,
} from 'recharts'
import type { BarShapeProps, MouseHandlerDataParam, PlotArea } from 'recharts'
import { formatShortDate } from '../dates'
import { formatCount, formatSignedCount } from '../../utils/numberFormat'
import {
  CHART_BORDER,
  CHART_CARD,
  CHART_FOREGROUND,
  CHART_INK,
  CHART_MUTED,
  CHART_PRIMARY,
} from './chartLook'
import { nearestOf, placeWords } from './placeWords'
import type { Point } from './placeWords'
import { SeasonRing } from './SeasonRing'
import { SEASON_AHEAD, SEASON_BEHIND } from './seasonLook'
import type {
  ChartMark,
  ChartRange,
  ChartRing,
  SeasonChartRow,
  SeasonLine,
} from './seasonChartTypes'

const DAY_MS = 86_400_000
/** Room above the plot for the flags, on up to three rows. */
const FLAG_ROOM = 59
const AXIS_WIDTH = 46
/** Weeks between two dates on the axis: the fewest that leave room for a dozen at most. */
const WEEK_STEPS = [1, 2, 3, 4, 8] as const
const MOST_DATES = 11
const AXIS_TEXT = { fill: CHART_INK, fontSize: 11.5 }
const NO_RINGS: readonly ChartRing[] = []
const NO_LINES: readonly SeasonLine[] = []

const stepFor = (weeks: number) => WEEK_STEPS.find((step) => weeks / step <= MOST_DATES) ?? 8
const dateAt = (start: string, offset: number) =>
  formatShortDate(
    new Date(Date.parse(`${start.slice(0, 10)}T00:00:00Z`) + offset * DAY_MS).toISOString()
  )
const numberOf = (row: SeasonChartRow, key: string): number | null => {
  const value = row[key]
  return typeof value === 'number' ? value : null
}

// ── What is drawn over the lines, with Recharts' own scales ──

/** A letter's width at 11px, near enough to keep two labels apart. */
const LETTER = 6.3
const FLAG_ROW = 15
/** The card's own colour behind words that cross a line. */
const HALO = { paintOrder: 'stroke', stroke: CHART_CARD, strokeWidth: 3 } as const

/** Sorted labels put on rows, so none runs into another. */
function onRows<T extends { x: number; text: string }>(labels: readonly T[]) {
  const ends: number[] = []
  return [...labels]
    .sort((a, b) => a.x - b.x)
    .map((label) => {
      let row = 0
      while ((ends[row] ?? -Infinity) > label.x) row += 1
      ends[row] = label.x + label.text.length * LETTER + 18
      return { ...label, row }
    })
}

/** The openings and today, above the plot; `through` carries each line down to the axis. */
function Flags({
  marks,
  through,
}: {
  readonly marks: readonly ChartMark[]
  readonly through: boolean
}) {
  const xOf = useXAxisScale()
  const plot = usePlotArea()
  if (!xOf || !plot) return null
  const placed = onRows(
    marks.flatMap((mark) => {
      const x = xOf(mark.at, { position: 'middle' })
      const shown = x !== undefined && x >= plot.x - 1 && x <= plot.x + plot.width + 1
      return shown ? [{ ...mark, x }] : []
    })
  )
  return (
    <g pointerEvents="none">
      {placed.map((mark) => {
        const y = 10 + mark.row * FLAG_ROW
        return (
          <g key={mark.text} data-mark={mark.text}>
            <line
              x1={mark.x}
              x2={mark.x}
              y1={y + 2}
              y2={through ? plot.y + plot.height : plot.y - 6}
              stroke={mark.color}
              strokeWidth={mark.today ? 1.25 : 1}
              opacity={mark.today ? 0.9 : 0.75}
            />
            {!mark.today && <circle cx={mark.x} cy={y - 1} r={3} fill={mark.color} />}
            <text
              x={mark.x + (mark.today ? 4 : 7)}
              y={y + 3}
              fontSize={11}
              fill={mark.today ? CHART_FOREGROUND : CHART_INK}
              fontWeight={mark.today ? 600 : 500}
            >
              {mark.text}
            </text>
          </g>
        )
      })}
    </g>
  )
}

interface LineEnd {
  readonly line: SeasonLine
  readonly at: number
  readonly value: number
}

const LABEL_ROW = 14
const WORDS_HEIGHT = 13
/** From a line's end to its name, past the dash in the line's colour. */
const NAME_AT = 21

type Scale = (value: number) => number | undefined

/** Each season's name where its line ends. Lines that end together have their names stacked upwards, from the lowest. */
function placeNames(ends: readonly LineEnd[], xOf: Scale, yOf: Scale, plot: PlotArea) {
  const placed = ends
    .flatMap(({ line, at, value }) => {
      const x = xOf(at)
      const y = yOf(value)
      return x === undefined || y === undefined
        ? []
        : [{ line, x: Math.min(x, plot.x + plot.width), y, labelY: y }]
    })
    .sort((a, b) => b.y - a.y)
  const floor = plot.y + plot.height
  const roomOf = ({ x, line }: (typeof placed)[number]) =>
    [x, x + NAME_AT + line.label.length * LETTER] as const
  placed.forEach((end, i) => {
    end.labelY = Math.min(end.y, floor)
    const [left, right] = roomOf(end)
    // Names already set, lowest first: the walk up passes each one only once
    const taken = placed
      .slice(0, i)
      .filter((other) => {
        const [from, to] = roomOf(other)
        return from < right && to > left
      })
      .sort((a, b) => b.labelY - a.labelY)
    for (const other of taken)
      if (Math.abs(other.labelY - end.labelY) < LABEL_ROW) end.labelY = other.labelY - LABEL_ROW
  })
  return placed
}

function EndLabels({ ends }: { readonly ends: readonly LineEnd[] }) {
  const xOf = useXAxisScale()
  const yOf = useYAxisScale()
  const plot = usePlotArea()
  if (!xOf || !yOf || !plot) return null
  const placed = placeNames(ends, xOf, yOf, plot)
  return (
    <g pointerEvents="none">
      {placed.map(({ line, x, y, labelY: at }) => {
        return (
          <g key={line.key}>
            {line.now && (
              <circle cx={x} cy={y} r={4.5} fill={line.color} stroke={CHART_CARD} strokeWidth={2} />
            )}
            {Math.abs(at - y) > 3 && (
              <line
                x1={x + 5}
                x2={x + 10}
                y1={y}
                y2={at}
                stroke={line.color}
                strokeWidth={1}
                opacity={0.7}
              />
            )}
            <rect x={x + 11} y={at - 1.5} width={7} height={3} rx={1.5} fill={line.color} />
            <text
              x={x + NAME_AT}
              y={at + 4}
              fontSize={11.5}
              fill={line.now ? CHART_FOREGROUND : CHART_INK}
              fontWeight={line.now ? 700 : 500}
              style={HALO}
            >
              {line.label}
            </text>
          </g>
        )
      })}
    </g>
  )
}

/** A mark on a line. One with words has them beside it, off every line, flag and name; with no room, the ring alone. */
function Rings({
  rings,
  rows,
  lines,
  marks,
  ends,
}: {
  readonly rings: readonly ChartRing[]
  /** The days shown. */
  readonly rows: readonly SeasonChartRow[]
  readonly lines: readonly SeasonLine[]
  readonly marks: readonly ChartMark[]
  readonly ends: readonly LineEnd[]
}) {
  const xOf = useXAxisScale()
  const yOf = useYAxisScale()
  const plot = usePlotArea()
  if (!xOf || !yOf || !plot || rings.length === 0) return null
  const [right, bottom] = [plot.x + plot.width, plot.y + plot.height]
  const drawn = rings.flatMap((ring) => {
    const x = xOf(ring.at)
    const y = yOf(ring.y)
    const shown = x !== undefined && y !== undefined && x >= plot.x && x <= right
    return shown ? [{ ...ring, x, y }] : []
  })
  const pointAt = (day: number | null, value: number | null): Point[] => {
    const x = day === null ? undefined : xOf(day)
    const y = value === null ? undefined : yOf(value)
    return x === undefined || y === undefined ? [] : [{ x, y }]
  }
  const paths = [
    ...lines.map((line) =>
      rows.flatMap((row) => pointAt(numberOf(row, 'day_offset'), numberOf(row, line.key)))
    ),
    ...marks.map(({ at }) =>
      [plot.y, bottom].flatMap((y) => {
        const x = xOf(at)
        return x === undefined ? [] : [{ x, y }]
      })
    ),
  ]
  const taken = [
    ...placeNames(ends, xOf, yOf, plot).map(({ line, x, labelY }) => ({
      left: x,
      top: labelY - LABEL_ROW / 2,
      right: x + NAME_AT + line.label.length * LETTER,
      bottom: labelY + LABEL_ROW / 2,
    })),
    ...drawn.map(({ x, y }) => ({ left: x - 6, top: y - 6, right: x + 6, bottom: y + 6 })),
  ]
  return (
    <g pointerEvents="none">
      {/* The first season's on top, as its line is */}
      {[...drawn].reverse().map((ring) => {
        const box =
          ring.text === undefined
            ? null
            : placeWords({
                at: ring,
                width: ring.text.length * LETTER,
                height: WORDS_HEIGHT,
                within: { left: plot.x, top: plot.y, right, bottom },
                lines: paths,
                boxes: taken,
              })
        const end = box && nearestOf(ring, box)
        return (
          <g key={`${ring.color}-${String(ring.at)}`} data-ring={ring.at}>
            {end && (
              <line
                x1={ring.x}
                y1={ring.y}
                x2={end.x}
                y2={end.y}
                stroke={CHART_INK}
                strokeWidth={0.75}
              />
            )}
            <SeasonRing cx={ring.x} cy={ring.y} color={ring.color} />
            {box && (
              <text x={box.left} y={box.bottom - 3} fontSize={11} fill={CHART_INK} style={HALO}>
                {ring.text}
              </text>
            )}
          </g>
        )
      })}
    </g>
  )
}

/** The widest a week's column gets, and a tick with it. */
const MAX_COLUMN = 46

/**
 * Week by week, a compared season is a tick over the same week, so nothing is drawn between two weeks. By gender the
 * lines take a slot each, over their own column.
 */
function WeekTicks({
  rows,
  lines,
  slots,
  sign = 1,
}: {
  readonly rows: readonly SeasonChartRow[]
  readonly lines: readonly SeasonLine[]
  readonly slots: number
  readonly sign?: 1 | -1
}) {
  const xOf = useXAxisScale()
  const yOf = useYAxisScale()
  const plot = usePlotArea()
  if (!xOf || !yOf || !plot) return null
  const width = Math.min(MAX_COLUMN * slots, (plot.width / Math.max(rows.length, 1)) * 0.78) / slots
  return (
    <g pointerEvents="none">
      {lines.flatMap((line, i) =>
        rows.map((row) => {
          const value = row[line.key]
          const week = row['week_number']
          if (typeof value !== 'number' || value === 0 || typeof week !== 'number') return null
          const middle = xOf(week, { position: 'middle' })
          const y = yOf(value * sign)
          if (middle === undefined || y === undefined) return null
          const x = slots > 1 ? middle + (i - (slots - 1) / 2) * width : middle
          const place = { x1: x - width / 2, x2: x + width / 2, y1: y, y2: y }
          return (
            <g key={`${line.key}-${String(week)}`} data-week-tick={line.key}>
              <line {...place} stroke={CHART_CARD} strokeWidth={5} />
              <line {...place} stroke={line.color} strokeWidth={2.5} />
            </g>
          )
        })
      )}
    </g>
  )
}

/** A tick of the time axis: the date, with its week under it. */
function WeekTick({
  x = 0,
  y = 0,
  payload,
  words,
}: {
  readonly x?: number | string
  readonly y?: number | string
  readonly payload?: { readonly value: number }
  readonly words: (at: number) => readonly [string, string]
}) {
  if (!payload) return null
  const [date, week] = words(payload.value)
  return (
    <g transform={`translate(${String(x)},${String(y)})`}>
      <text textAnchor="middle" y={11} fontSize={11.5} fill={CHART_FOREGROUND}>
        {date}
      </text>
      <text textAnchor="middle" y={25} fontSize={10.5} fill={CHART_INK}>
        {week}
      </text>
    </g>
  )
}

// ── The charts ──

/** The pointer: where it is, and the stretch it drags over. */
function useDrag(
  least: number,
  onAt: ((at: number | null) => void) | undefined,
  onRange: ((range: ChartRange) => void) | undefined
) {
  const [drawn, setDrawn] = useState<ChartRange | null>(null)
  const from = useRef<number | null>(null)
  const to = useRef<number | null>(null)
  const at = (state: MouseHandlerDataParam) =>
    state.activeLabel === undefined ? null : Number(state.activeLabel)
  const end = () => {
    const [a, b] = [from.current, to.current]
    from.current = null
    to.current = null
    setDrawn(null)
    if (a !== null && b !== null && Math.abs(b - a) >= least)
      onRange?.([Math.min(a, b), Math.max(a, b)])
  }
  return {
    drawn,
    handlers: {
      onMouseDown: (state: MouseHandlerDataParam) => {
        if (onRange) from.current = at(state)
      },
      onMouseMove: (state: MouseHandlerDataParam) => {
        const now = at(state)
        if (now === null) {
          // Beside the days, on the dates or a name. A drag that strays there goes on.
          if (from.current === null) onAt?.(null)
          return
        }
        onAt?.(now)
        if (from.current === null) return
        to.current = now
        setDrawn(now === from.current ? null : [from.current, now])
      },
      onMouseUp: end,
      onMouseLeave: () => {
        onAt?.(null)
        end()
      },
    },
  }
}

const dragArea = (drawn: ChartRange) => (
  <ReferenceArea
    x1={Math.min(...drawn)}
    x2={Math.max(...drawn)}
    fill={CHART_PRIMARY}
    fillOpacity={0.12}
  />
)

const CHART_BOX = { userSelect: 'none', cursor: 'crosshair' } as const

function GapBar({
  x,
  width,
  y,
  height,
  payload,
  upIsBad = false,
}: BarShapeProps & { readonly upIsBad?: boolean }) {
  const row = payload as SeasonChartRow
  const gap = numberOf(row, 'gap')
  if (gap === null) return null
  return (
    <rect
      data-gap-bar
      x={x}
      width={Math.max(width, 1)}
      y={Math.min(y, y + height)}
      height={Math.max(Math.abs(height), 1)}
      fill={gap >= 0 !== upIsBad ? SEASON_AHEAD : SEASON_BEHIND}
      opacity={0.85}
    />
  )
}

export interface SeasonTotalChartProps {
  /** One a day, keyed `day_offset`; with `gap`, each day's difference in `gap`. */
  readonly rows: readonly SeasonChartRow[]
  readonly lines: readonly SeasonLine[]
  /** The first day of registration of the season on screen: every date on the axis is its. */
  readonly start: string
  readonly range: ChartRange
  readonly marks: readonly ChartMark[]
  readonly rings?: readonly ChartRing[]
  /** Draws bars from a line at 0, in the compared season's colour, in place of the seasons' lines. */
  readonly gap?: { readonly color: string; readonly upIsBad?: boolean }
  /** Days drawn on a grey ground. */
  readonly shade?: readonly [number, number] | null
  /** The axis starts near the figures, not at 0: a zoom somebody made. */
  readonly fit?: boolean
  readonly height?: number
  /** Room for the names at the lines' ends. */
  readonly endRoom?: number
  readonly onDay?: (day: number | null) => void
  readonly onRange?: (range: ChartRange) => void
}

export const SeasonTotalChart = memo(function SeasonTotalChart({
  rows,
  lines,
  start,
  range,
  marks,
  rings = NO_RINGS,
  gap,
  shade = null,
  fit = false,
  height = 430,
  endRoom = 60,
  onDay,
  onRange,
}: SeasonTotalChartProps) {
  const { drawn, handlers } = useDrag(3, onDay, onRange)
  const [first, last] = range
  const shown = useMemo(
    () =>
      rows.filter((row) => {
        const day = numberOf(row, 'day_offset') ?? NaN
        return day >= first && day <= last
      }),
    [rows, first, last]
  )
  const step = stepFor(Math.ceil((last - first) / 7))
  const ticks: number[] = []
  for (let day = Math.ceil(first / 7) * 7; day <= last; day += 7)
    if ((day / 7) % step === 0) ticks.push(day)
  // A zoom inside one week holds no week's start: every day has its date
  if (ticks.length === 0) for (let day = first; day <= last; day += 1) ticks.push(day)
  const ends = lines.flatMap((line): LineEnd[] => {
    const row = shown.findLast((r) => numberOf(r, line.key) !== null)
    return row ? [{ line, at: Number(row['day_offset']), value: numberOf(row, line.key) ?? 0 }] : []
  })
  return (
    <div style={CHART_BOX}>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart
          accessibilityLayer={false}
          data={shown}
          margin={{ top: FLAG_ROOM, right: endRoom, left: 0, bottom: 14 }}
          {...handlers}
        >
          <CartesianGrid vertical={false} stroke={CHART_BORDER} />
          <XAxis
            dataKey="day_offset"
            type="number"
            domain={[first, last]}
            allowDataOverflow
            ticks={ticks}
            interval={0}
            tickLine={false}
            axisLine={{ stroke: CHART_BORDER }}
            height={34}
            tick={
              <WeekTick
                words={(day) => [dateAt(start, day), `Wk ${formatCount(Math.floor(day / 7) + 1)}`]}
              />
            }
          />
          <YAxis
            width={AXIS_WIDTH}
            allowDecimals={false}
            domain={gap || fit ? ['auto', 'auto'] : [0, 'auto']}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TEXT}
            tickFormatter={(value: number) => (gap ? formatSignedCount(value) : formatCount(value))}
          />
          <Tooltip
            content={() => null}
            cursor={{ stroke: CHART_FOREGROUND, strokeWidth: 1, opacity: 0.55 }}
            isAnimationActive={false}
          />
          {shade && (
            <ReferenceArea
              x1={shade[0]}
              x2={shade[1]}
              fill={CHART_INK}
              fillOpacity={0.13}
              strokeOpacity={0}
              ifOverflow="hidden"
            />
          )}
          {gap && (
            <Bar
              dataKey="gap"
              isAnimationActive={false}
              shape={(bar: BarShapeProps) => <GapBar {...bar} upIsBad={gap.upIsBad === true} />}
            />
          )}
          {gap && (
            <ReferenceLine y={0} ifOverflow="extendDomain" stroke={gap.color} strokeWidth={2} />
          )}
          <Flags marks={marks} through />
          {[...lines].reverse().map((line) => (
            <Line
              key={line.key}
              dataKey={line.key}
              type="linear"
              stroke={line.color}
              strokeWidth={line.now ? 3 : line.lead ? 2 : 1.5}
              strokeLinejoin="round"
              {...(line.dash !== undefined && { strokeDasharray: line.dash })}
              dot={false}
              activeDot={{ r: line.now ? 4.5 : 3.5, stroke: CHART_CARD, strokeWidth: 2 }}
              isAnimationActive={false}
              connectNulls={false}
            />
          ))}
          <ZIndexLayer zIndex={600}>
            <EndLabels ends={ends} />
            <Rings rings={rings} rows={shown} lines={lines} marks={marks} ends={ends} />
          </ZIndexLayer>
          {drawn && dragArea(drawn)}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
})

/** Round steps from 0 up to the tallest column and, where something hangs under the line, down to the longest. */
function weekAxis(top: number, low: number): number[] {
  const longest = Math.max(top, low)
  const power = 10 ** Math.floor(Math.log10(longest / 4))
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((k) => k * power).find((k) => longest / k <= 5) ?? power
  )
  const ticks: number[] = []
  for (let value = low > 0 ? -step * Math.ceil(low / step) : 0; value < top; value += step)
    ticks.push(value)
  return [...ticks, (ticks.at(-1) ?? 0) + step]
}

function WeekColumn({ x, y, width, height, fill, payload }: BarShapeProps) {
  if (!height) return null
  const running = (payload as SeasonChartRow)['is_partial'] === true
  const side = String(Math.max(height - 3, 0))
  return (
    <path
      data-week-column
      d={`M${String(x)},${String(y + height)}v-${side}q0,-3 3,-3h${String(Math.max(width - 6, 0))}q3,0 3,3v${side}z`}
      fill={fill}
      opacity={running ? 0.55 : 1}
      stroke={running ? fill : 'none'}
      strokeDasharray="3 2"
    />
  )
}

const hanging = (key: string) => `${key}__under`

export interface SeasonWeekChartProps {
  /** One a week, keyed `week_number`; `is_partial` marks the one still running. */
  readonly rows: readonly SeasonChartRow[]
  /** The season on screen, as columns. */
  readonly now: readonly SeasonLine[]
  /** The seasons compared, as a tick over the same week. */
  readonly priors: readonly SeasonLine[]
  /** What comes off, drawn under the line: columns and ticks again. */
  readonly nowCancelled?: readonly SeasonLine[]
  readonly priorsCancelled?: readonly SeasonLine[]
  readonly start: string
  readonly range: ChartRange
  readonly marks: readonly ChartMark[]
  readonly height?: number
  readonly onWeek?: (week: number | null) => void
  readonly onRange?: (range: ChartRange) => void
}

export const SeasonWeekChart = memo(function SeasonWeekChart({
  rows,
  now,
  priors,
  nowCancelled = NO_LINES,
  priorsCancelled = NO_LINES,
  start,
  range,
  marks,
  height = 430,
  onWeek,
  onRange,
}: SeasonWeekChartProps) {
  const { drawn, handlers } = useDrag(1, onWeek, onRange)
  const [first, last] = range
  const shown = useMemo(
    () =>
      rows
        .filter((row) => {
          const week = numberOf(row, 'week_number') ?? NaN
          return week >= first && week <= last
        })
        .map((row): SeasonChartRow => {
          const under = nowCancelled.map((line) => {
            const value = numberOf(row, line.key)
            return [hanging(line.key), value === null ? null : -value] as const
          })
          return { ...row, ...Object.fromEntries(under) }
        }),
    [rows, first, last, nowCancelled]
  )
  const most = (lines: readonly SeasonLine[], least: number) =>
    Math.max(least, ...shown.flatMap((row) => lines.map((line) => numberOf(row, line.key) ?? 0)))
  const scale = weekAxis(
    most([...now, ...priors], 4),
    most([...nowCancelled, ...priorsCancelled], 0)
  )
  const step = stepFor(shown.length)
  const slots = Math.max(now.length, 1)
  return (
    <div style={CHART_BOX}>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart
          accessibilityLayer={false}
          data={shown}
          margin={{ top: FLAG_ROOM, right: 16, left: 0, bottom: 14 }}
          barCategoryGap="22%"
          barGap={1}
          stackOffset="sign"
          {...handlers}
        >
          <CartesianGrid vertical={false} stroke={CHART_BORDER} />
          <XAxis
            dataKey="week_number"
            type="category"
            ticks={shown
              .map((row) => numberOf(row, 'week_number') ?? 0)
              .filter((week) => (week - 1) % step === 0)}
            interval={0}
            tickLine={false}
            axisLine={{ stroke: CHART_BORDER }}
            height={34}
            tick={
              <WeekTick
                words={(week) => [dateAt(start, (week - 1) * 7), `Wk ${formatCount(week)}`]}
              />
            }
          />
          <YAxis
            width={AXIS_WIDTH}
            domain={[scale[0] ?? 0, scale.at(-1) ?? 0]}
            ticks={scale}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TEXT}
            tickFormatter={(value: number) => formatCount(Math.abs(value))}
          />
          <Tooltip
            content={() => null}
            cursor={{ fill: CHART_MUTED, opacity: 0.6 }}
            isAnimationActive={false}
          />
          <ReferenceLine y={0} stroke={CHART_INK} strokeWidth={1} />
          {now.map((line) => (
            <Bar
              key={line.key}
              dataKey={line.key}
              stackId={line.label}
              fill={line.color}
              maxBarSize={MAX_COLUMN}
              isAnimationActive={false}
              shape={WeekColumn}
            />
          ))}
          {nowCancelled.map((line) => (
            <Bar
              key={line.key}
              dataKey={hanging(line.key)}
              stackId={line.label}
              fill={line.color}
              maxBarSize={MAX_COLUMN}
              isAnimationActive={false}
            />
          ))}
          <Flags marks={marks} through={false} />
          <ZIndexLayer zIndex={600}>
            <WeekTicks rows={shown} lines={priors} slots={slots} />
            <WeekTicks rows={shown} lines={priorsCancelled} slots={slots} sign={-1} />
          </ZIndexLayer>
          {drawn && dragArea(drawn)}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
})
