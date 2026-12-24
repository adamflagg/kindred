/**
 * Analytics › Today › Pace (#3207 PR 8): Velocity's Enrolled line, this season to today, from Velocity's own read: the
 * camper-sessions enrolled on each day, so its last point is Session fill's total. The kit's burn-up grammar (BurnUp)
 * for counts: forest line over a light forest area, with the dark-mode ink the shared chart now carries. PM-9 = A (owner, 2026-12-08): numbers only, no second mark, so last year is not
 * drawn; it reads as "{year}: N" beside today's count and "{year} final N" under the chart, both from Velocity's
 * season before, the same rule on the same registration day (2026-12-22). The today marker is a thin solid rule.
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
import { KIT_LINK_SM } from '../../../kit/tokens'
import { formatCount } from '../../../utils/numberFormat'
import type { VelocityResponse } from '../../../types/velocity'
import { keepSeason } from '../../../utils/programUrls'
import { CardHead } from '../../../kit/CardSurface'
import { EmptyPanel } from '../../../kit/States'

/** A finished season's last chart day (the server's SEASON_WEEKS, 41), for a length last year has no line for. */
const SEASON_LAST_DAY = 41 * 7 - 1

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
  noProgram,
}: {
  data: VelocityResponse
  year: number
  priorYear: number
  noProgram: string | null
}) {
  const current = [...data.combined.daily].sort((a, b) => a.day_offset - b.day_offset)
  const priorSeason = data.prior_years.find((p) => p.year === priorYear)
  const prior = [...(priorSeason?.daily ?? [])].sort((a, b) => a.day_offset - b.day_offset)
  const last = current.at(-1)
  if (!last) return <EmptyPanel frame={false} title="No sign-ups to draw yet." />

  const nowDay = data.current_day_offset ?? last.day_offset
  const now = atDay(current, nowDay)?.enrolled ?? 0
  // A length last year did not run has no figure there: the words say why
  const priorNow = noProgram === null ? (priorSeason?.at_current_point ?? null) : null
  const priorFinal = noProgram === null ? (prior.at(-1)?.enrolled ?? null) : null

  // The axis still runs to last year's last day, so today sits where it falls in the season.
  const x0 = Math.min(0, current[0]?.day_offset ?? 0)
  const x1 = Math.max(
    prior.at(-1)?.day_offset ?? (noProgram === null ? 0 : SEASON_LAST_DAY),
    nowDay + 28
  )
  const top = niceTop(
    Math.max(...current.filter((p) => p.day_offset <= nowDay).map((p) => p.enrolled), now)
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
  const dy = y(now)
  const left = dx < W / 2
  const lx = left ? dx + 8 : dx - 8
  const anchor = left ? 'start' : 'end'
  const ly = Math.min(dy + 16, y(0) - 18)
  const priorY = ly + 12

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
        <circle cx={dx} cy={dy} r={3.5} className={POSTED_FILL} />
        <text x={lx} y={ly} textAnchor={anchor} fontSize={FONT} fontWeight={700} fill={STRONG}>
          {formatCount(now)} today
        </text>
        {priorNow != null && (
          <text x={lx} y={priorY} textAnchor={anchor} fontSize={FONT} fill={INK}>
            {String(priorYear)}: {formatCount(priorNow)}
          </text>
        )}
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
                  label: `${String(priorYear)} same day: ${formatCount(priorNow)}`,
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
  noProgram = null,
}: {
  data: VelocityResponse
  year: number
  /** With a length picked that a season did not run: the words that stand in for last year's figures. */
  noProgram?: string | null
}) {
  return <PaceChart data={data} year={year} priorYear={year - 1} noProgram={noProgram} />
}

export function PaceHead({ note }: { note: number | undefined }) {
  const location = useLocation()
  return (
    <CardHead
      title="Pace"
      meta={
        <>
          enrolled, counted in camper-sessions
          {note !== undefined && <DefRef n={note} />} · by registration day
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
