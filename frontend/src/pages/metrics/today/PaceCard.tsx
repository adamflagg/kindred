/**
 * Analytics › Today › Pace (#3207 PR 8): this season's enrolled camper-sessions by registration day against
 * last year's, from Velocity's own read (its numbers and their meaning are Velocity's). The kit's burn-up
 * grammar (BurnUp) for counts: forest line over a light forest area, with the dark-mode ink the shared
 * chart now carries. PM-9 = A (owner, 2026-12-08): numbers only, no second mark, so last year is not drawn;
 * it reads as "{year}: N" beside today's count and "{year} final N" under the chart. PM-10 = B: only the
 * live "still moving" bit is dashed; the today marker is a thin solid rule.
 *
 * PR 8b: last year's figures ("{year}: N" and the legend) compare what Session fill's total compares (matched sessions plus the embedded
 * sessions folded into them, #15), not Velocity's whole scope, so "{year}: N" reads the total's own figure
 * and, when anything folded in, opens the same breakdown. If Session fill failed to load, Pace shows an error
 * (TodayPage, ti:P-36) rather than a comparison Session fill does not make.
 */
import { Link, useLocation } from 'react-router'
import { DefRef } from '../../../kit/DefinitionNotes'
import {
  AREA_FILL,
  DAY_MS,
  FONT,
  H,
  INK,
  MONTHS,
  PAD,
  POSTED_FILL,
  POSTED_STROKE,
  RULE,
  STRONG,
  W,
  niceTop,
} from '../../../kit/BurnUp'
import { FOREST_FILL } from '../../../kit/charts/chartLook'
import { KeyRow, KeySwatch } from '../../../kit/Legend'
import { KIT_EMPTY, KIT_LINK_SM } from '../../../kit/tokens'
import { formatCount } from '../../../utils/numberFormat'
import type { VelocityResponse } from '../../../types/velocity'
import { LiveDots, LiveLabelText } from '../../../kit/charts/LiveMark'
import {
  liveLabelLines,
  storedCountAsOf,
  type LivePoint,
} from '../../../components/velocity/velocityLive'
import type { PacePrior } from './todayModel'
import { keepSeason } from '../../../utils/programUrls'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { CardHead } from '../../../kit/CardSurface'

const LABEL_W = 110

interface Point {
  day_offset: number
  enrolled: number
}

/** The last point at or before `day`, or null. */
function atDay(points: readonly Point[], day: number): Point | null {
  let hit: Point | null = null
  for (const p of points) if (p.day_offset <= day) hit = p
  return hit
}

function PaceChart({
  data,
  year,
  priorYear,
  fold,
  live,
  storedDate,
  noProgram,
}: {
  data: VelocityResponse
  year: number
  priorYear: number
  fold: PacePrior | null
  noProgram: string | null
  live: LivePoint | null
  storedDate: string | null
}) {
  const current = [...data.combined.daily].sort((a, b) => a.day_offset - b.day_offset)
  const priorSource = fold
    ? fold.now == null
      ? []
      : fold.curve
    : (data.prior_years.find((p) => p.year === priorYear)?.daily ?? [])
  const prior = [...priorSource].sort((a, b) => a.day_offset - b.day_offset)
  const last = current.at(-1)
  if (!last) return <div className={KIT_EMPTY}>No sign-ups to draw yet.</div>

  const nowDay = data.current_day_offset ?? last.day_offset
  const stored = atDay(current, nowDay)?.enrolled ?? 0
  // PR 5b (#107): "N today" reads the live count when it is drawn, the 3 a.m. count otherwise (#111)
  const now = live?.enrolled ?? stored
  const liveLines = live
    ? liveLabelLines(live).map((line, i) => (i === 0 ? { ...line, weight: 400 as const } : line))
    : []
  const priorDay = data.prior_day_offset ?? nowDay
  const priorNow = fold ? fold.now : (atDay(prior, priorDay)?.enrolled ?? null)
  const priorFinal = prior.at(-1)?.enrolled ?? null

  // The axis still runs to last year's last day, so today sits where it falls in the season.
  const x0 = Math.min(0, current[0]?.day_offset ?? 0)
  // With no figures last year (`noProgram`) that day comes from Velocity's own curve for the year, all zeros.
  const lastDay = noProgram === null ? prior : (data.prior_years[0]?.daily ?? [])
  const x1 = Math.max(lastDay.at(-1)?.day_offset ?? 0, nowDay + 28)
  // Every drawn value: this year's line to today (the stored count with it) and the live point. Sized from
  // the live count alone, a count that fell after 3 a.m. clipped the stored point and the line at the top
  // (MR-PAR-09 finding 1).
  const top = niceTop(
    Math.max(...current.filter((p) => p.day_offset <= nowDay).map((p) => p.enrolled), stored, now)
  )
  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const x = (d: number) => PAD.left + ((d - x0) / (x1 - x0 || 1)) * plotW
  const y = (v: number) => PAD.top + plotH - (Math.min(v, top) / top) * plotH
  const path = (pts: readonly Point[]) =>
    pts
      .filter((p) => p.day_offset >= x0)
      .map(
        (p, i) => `${i === 0 ? 'M' : 'L'}${x(p.day_offset).toFixed(1)},${y(p.enrolled).toFixed(1)}`
      )
      .join(' ')
  const shown = current.filter((p) => p.day_offset <= nowDay)
  const line = path(shown)
  const area = `${line} L${x(nowDay).toFixed(1)},${y(0).toFixed(1)} L${x(shown[0]?.day_offset ?? x0).toFixed(1)},${y(0).toFixed(1)} Z`

  // A month label at the first of every other month along the season
  const start = Date.parse(`${data.season_start.slice(0, 10)}T12:00:00Z`)
  const months: Array<{ at: number; label: string }> = []
  if (!Number.isNaN(start)) {
    const first = new Date(start + x0 * DAY_MS)
    for (let m = 1; m < 14; m += 2) {
      const d = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + m, 1)
      const day = Math.round((d - start) / DAY_MS)
      if (day > x1 - 10) break
      months.push({ at: day, label: MONTHS[new Date(d).getUTCMonth()] ?? '' })
    }
  }

  const ticks = [0, top / 3, (2 * top) / 3, top]
  const dx = x(nowDay)
  const dy = y(stored)
  // The "N today" label sits by the point it reads: the live dot when drawn, else the stored one (finding 2)
  const labelX = live ? x(live.x) : dx
  const labelY = live ? y(live.enrolled) : dy
  const left = labelX < W / 2
  const lx = left ? labelX + 8 : labelX - 8
  const anchor = left ? 'start' : 'end'
  const lineH = FONT + 3
  const ly = Math.min(labelY + 16, y(0) - 18 - liveLines.length * lineH)
  const priorY = ly + 12 + liveLines.length * lineH

  return (
    <>
      <svg viewBox={`0 0 ${String(W)} ${String(H)}`} className="block w-full">
        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(v)}
              y2={y(v)}
              stroke={RULE}
              strokeOpacity={0.5}
              strokeWidth={1}
            />
            <text x={PAD.left - 5} y={y(v) + 3.5} textAnchor="end" fontSize={FONT} fill={INK}>
              {formatCount(Math.round(v))}
            </text>
          </g>
        ))}
        {months.map((m) => (
          <text key={m.at} x={x(m.at)} y={H - 4} fontSize={FONT} fill={INK}>
            {m.label}
          </text>
        ))}
        <path d={area} className={AREA_FILL} fillOpacity={0.3} />
        <path
          d={line}
          data-line="current"
          fill="none"
          className={POSTED_STROKE}
          strokeWidth={2.5}
        />
        <line
          x1={dx}
          x2={dx}
          y1={PAD.top}
          y2={y(0)}
          stroke={STRONG}
          strokeOpacity={0.35}
          strokeWidth={1}
        />
        {live ? (
          <>
            {/* PR 5b (#105, #108): dashed from the 3 a.m. point (solid) to the live point (hollow) */}
            <line
              data-line="live"
              x1={dx}
              y1={dy}
              x2={x(live.x)}
              y2={y(live.enrolled)}
              className={POSTED_STROKE}
              strokeWidth={2.5}
              strokeDasharray="4 3"
            />
            <LiveDots
              stored={{ x: dx, y: dy }}
              live={{ x: x(live.x), y: y(live.enrolled) }}
              r={3.5}
              fillClass={POSTED_FILL}
              strokeClass={POSTED_STROKE}
            />
          </>
        ) : (
          <circle cx={dx} cy={dy} r={3.5} className={POSTED_FILL} />
        )}
        <text x={lx} y={ly} textAnchor={anchor} fontSize={FONT} fontWeight={700} fill={STRONG}>
          {/* After a missed nightly the stored count is not today's: name its date (OD-48) */}
          {!live && storedDate
            ? `${formatCount(now)} · ${storedCountAsOf(storedDate)}`
            : `${formatCount(now)} today`}
        </text>
        <LiveLabelText x={lx} y={ly + lineH} anchor={anchor} fontSize={FONT} lines={liveLines} />
        {priorNow != null &&
          (fold?.parts ? (
            // The tooltip trigger is a button, which SVG cannot hold: a foreignObject on the label's line
            <foreignObject
              x={anchor === 'start' ? lx : lx - LABEL_W}
              y={priorY - FONT}
              width={LABEL_W}
              height={FONT + 4}
              overflow="visible"
            >
              <div
                style={{
                  fontSize: FONT,
                  lineHeight: `${String(FONT + 2)}px`,
                  color: INK,
                  textAlign: anchor === 'start' ? 'left' : 'right',
                }}
              >
                <FoldedFigure parts={fold.parts} year={year} priorYear={priorYear}>
                  {String(priorYear)}: {formatCount(priorNow)}
                </FoldedFigure>
              </div>
            </foreignObject>
          ) : (
            <text x={lx} y={priorY} textAnchor={anchor} fontSize={FONT} fill={INK}>
              {String(priorYear)}: {formatCount(priorNow)}
            </text>
          ))}
      </svg>
      {/* owner, 2026-12-08 (#3455 call 6): the legend names what the "{year}: N" by today's count is */}
      <KeyRow
        variant="pace"
        items={[
          {
            key: 'year',
            swatch: <KeySwatch shape="dash" tone={FOREST_FILL} />,
            label: String(year),
          },
          ...(priorNow != null
            ? [
                {
                  key: 'prior-now',
                  label: `${String(priorYear)} same day (these sessions): ${formatCount(priorNow)}`,
                },
              ]
            : []),
          ...(noProgram !== null ? [{ key: 'no-program', label: noProgram }] : []),
          ...(priorFinal != null
            ? [
                {
                  key: 'prior-final',
                  label: `${String(priorYear)} final ${formatCount(priorFinal)}`,
                },
              ]
            : []),
        ]}
      />
    </>
  )
}

export function PaceCard({
  data,
  year,
  fold,
  live = null,
  storedDate = null,
  noProgram = null,
}: {
  data: VelocityResponse
  year: number
  fold: PacePrior | null
  /** PR 5b: the live point (velocityLive.livePoint), or null to end at the 3 a.m. count. */
  live?: LivePoint | null
  /** The stored count's date after a missed nightly (velocityLive.staleStoredDate), else null. */
  storedDate?: string | null
  /** With a length picked that a season did not run: the words that stand in for last year's figures. */
  noProgram?: string | null
}) {
  return (
    <PaceChart
      data={data}
      year={year}
      priorYear={year - 1}
      fold={fold}
      live={live}
      storedDate={storedDate}
      noProgram={noProgram}
    />
  )
}

export function PaceHead({ sessionsNote }: { sessionsNote: number | undefined }) {
  const location = useLocation()
  return (
    <CardHead
      title="Pace"
      meta={
        <>
          camper-sessions
          {sessionsNote !== undefined && <DefRef n={sessionsNote} />} · by registration day
        </>
      }
      right={
        <Link
          data-app-chrome
          className={`${KIT_LINK_SM} ml-auto whitespace-nowrap`}
          to={keepSeason('/analytics/trends/velocity', location.search)}
        >
          Velocity ›
        </Link>
      }
    />
  )
}
