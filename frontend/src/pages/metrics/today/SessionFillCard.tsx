/**
 * Analytics › Today › Session fill (#3207 PR 8). This year's sessions in session order (ruling 1, B), each against its
 * own match last year (#15). The total counts every session in both years, as Forecast's does, and a grey row says what
 * no session's row counts (owner, 2026-12-23). "Fill: Capacity | Budget goal" (board B), the budget goal by default
 * (owner, 2026-12-23) unless the season has none entered; a choice is kept in the URL (`?fill=`).
 *
 * A split (several sessions this year continue one of last year's) keeps a row per part, for its Max, but
 * compares once: one part's row carries the figure and names the others, and each other row says where it counts.
 *
 * A session LENGTH picked is a plain filter (owner, 2026-12-23): its sessions, each with the figures it has with none
 * picked, and a total of their own once there are two. By program length, below, compares the length whole.
 */
import { Link, useLocation } from 'react-router'
import { Segmented } from '../../../kit/Segmented'
import { DefRef } from '../../../kit/DefinitionNotes'
import { KIT_CARD_HEADING, KIT_LINK_SM, KIT_SMALL } from '../../../kit/tokens'
import { StatusPill } from '../../../kit/Pills'
import { TABLE, TABLE_CARD } from '../../../kit/kitStyles'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import {
  ROW_HEADING,
  ROW_TOTAL,
  TD_LABEL,
  TD_NUMBER,
  TH_LABEL,
  TH_NUMBER,
} from '../../../kit/reportStyles'
import { countedWith } from '../../../utils/countedWith'
import { noProgramIn } from '../../../utils/noProgramIn'
import { formatCount } from '../../../utils/numberFormat'
import type { ApiTodaySessions } from '../../../types/api-types'
import { maxGap, maxWaits } from '../../../utils/sessionMax'
import { listedSessionName } from '../../../utils/sessionName'
import { outsideLabel } from '../registration/forecastRows'
import { BasisCells, SameDay, SPLIT_LINE } from './fillCells'
import {
  basisWords,
  priorBasisOf,
  fillGroups,
  fillTotal,
  goalGap,
  openPlaces,
  scopeRows,
  type FillBasis,
  type FillRow,
} from './todayModel'
import { keepPick } from '../../../utils/analyticsPick'

const LOOK = TABLE_LOOK.reportMid

/** The picked session when the table is its cabin groups; null when it lists sessions (a picked split's parts). */
const cabinsOf = (data: ApiTodaySessions, oneSession: string | null) =>
  data.rows.length > 1 ? null : oneSession

interface Props {
  data: ApiTodaySessions
  oneSession: string | null
  basis: FillBasis
  onBasis: (basis: FillBasis) => void
  notes: { same?: number | undefined; sessions?: number | undefined; fill?: number | undefined }
}

export function SessionFillHead({ data, oneSession: picked, basis, onBasis, notes }: Props) {
  const location = useLocation()
  const oneSession = cabinsOf(data, picked)
  const rows = scopeRows(
    data.rows,
    oneSession !== null,
    data.session_types ?? {},
    data.year,
    data.not_compared
  )
  const byMax = basis === 'max'
  const maxKnown = data.rows.some((r) => r.max != null)
  const goalsKnown =
    rows.some((r) => r.goal != null) || (oneSession !== null && data.rows[0]?.goal != null)
  const unit =
    oneSession !== null
      ? `${oneSession} by cabin group`
      : `${String(rows.length)} ${rows.length === 1 ? 'session' : 'sessions'}`
  return (
    <div className="flex items-center gap-2.5">
      <h2 className={KIT_CARD_HEADING}>Session fill</h2>
      <span className={`${KIT_SMALL} min-w-0 truncate`}>
        {unit} · counted in camper-sessions
        {notes.sessions !== undefined && <DefRef n={notes.sessions} />}
        {byMax &&
          !maxKnown &&
          ` · ${maxGap(data.rows.length === 1 && data.rows[0] ? maxWaits(data.rows[0], data.year) : [])}`}
        {!byMax &&
          !goalsKnown &&
          ` · ${data.rows.length === 1 && data.rows[0] ? goalGap(data.rows[0], data.session_types ?? {}, data.year) : 'goal not set yet'}`}
        {(data.durations ?? []).length > 0 &&
          data.rows.length > 0 &&
          priorBasisOf(data) === 'same_point' &&
          ` · each beside its own match in ${String(data.prior_year)}`}
      </span>
      <span className="ml-auto flex flex-none items-center gap-3">
        <span data-app-chrome className="flex items-center gap-1.5">
          <span className={KIT_SMALL}>Fill</span>
          <Segmented
            label="Fill"
            value={basis}
            onChange={onBasis}
            options={[
              { value: 'max', label: 'Capacity' },
              { value: 'goal', label: 'Budget goal' },
            ]}
          />
        </span>
        {byMax ? (
          <Link
            data-app-chrome
            className={`${KIT_LINK_SM} whitespace-nowrap`}
            to={keepPick('/analytics/registration/availability', location.search)}
          >
            Availability ›
          </Link>
        ) : (
          <Link
            data-app-chrome
            className={`${KIT_LINK_SM} whitespace-nowrap`}
            to={keepPick('/analytics/registration/forecast', location.search)}
          >
            Forecast ›
          </Link>
        )}
      </span>
    </div>
  )
}

export function SessionFillTable({
  data,
  oneSession: picked,
  basis,
  notes,
}: Omit<Props, 'onBasis'>) {
  const oneSession = cabinsOf(data, picked)
  const rows = scopeRows(
    data.rows,
    oneSession !== null,
    data.session_types ?? {},
    data.year,
    data.not_compared
  )
  const total = fillTotal(rows, data.total)
  const groups = fillGroups(rows, data.total?.outside_rows)
  const withTotal =
    (data.durations ?? []).length === 0 || groups.some((g) => g.rows.length + g.outside.length > 1)
  const byMax = basis === 'max'
  const sessionMax = oneSession !== null ? (data.rows[0]?.max ?? null) : null
  const showMax = byMax && (rows.some((r) => r.max != null) || sessionMax != null)
  const sessionGoal = oneSession !== null ? (data.rows[0]?.goal ?? null) : null
  const showGoal = !byMax && (rows.some((r) => r.goal != null) || sessionGoal != null)
  const pillOf = (r: { enrolled: number; max: number | null }) => {
    const place = showMax ? openPlaces(r, data.limited_threshold) : null
    return (
      place && (
        <StatusPill tone={place.full ? 'amber' : 'muted'} className="flex-none">
          {place.words}
        </StatusPill>
      )
    )
  }
  /** One session's cabin groups have no Max of their own, so its one pill is on its total. */
  const totalPill =
    sessionMax !== null ? pillOf({ enrolled: total.enrolled, max: sessionMax }) : null
  const hasPills = totalPill !== null || rows.some((r) => pillOf(r) !== null)
  const basisCols = showMax ? 3 : showGoal ? 3 : 0
  const compared = priorBasisOf(data)
  const same = basisWords(compared, data.prior_year)
  const colCount = 1 + 1 + basisCols + (hasPills ? 1 : 0) + 1 + 1

  // A row whose basis can't be read says why across the basis columns, with no hover needed.
  const basisGap = (r: FillRow): string | null => {
    if (showMax && r.max == null) return r.maxGap
    if (showGoal && r.goal == null) return r.goalGap
    return null
  }

  const sameCell = (
    now: number,
    prior: number | null,
    isNew: boolean,
    priorParts: FillRow['priorParts'],
    line: string | null
  ) => (
    <SameDay now={now} prior={prior} parts={priorParts} data={data} line={line}>
      {isNew && <span className="text-muted-foreground text-xs font-normal"> new this year</span>}
    </SameDay>
  )

  const row = (r: FillRow) => {
    const gap = basisGap(r)
    return (
      <tr key={r.key}>
        <td className={`${TD_LABEL} whitespace-nowrap`}>
          <span className="text-foreground block min-w-0 truncate font-medium" title={r.name}>
            {r.name}
          </span>
        </td>
        <td className={TD_NUMBER}>{formatCount(r.enrolled)}</td>
        {basisCols > 0 && (
          <BasisCells enrolled={r.enrolled} of={showMax ? r.max : r.goal} basis={basis} gap={gap} />
        )}
        {hasPills && <td className={LOOK.td}>{pillOf(r)}</td>}
        <td className={`${TD_NUMBER} text-muted-foreground`}>{formatCount(r.waitlisted)}</td>
        <td className={TD_NUMBER}>
          {r.prior == null && r.splitWith ? (
            <span className={SPLIT_LINE}>
              {countedWith(r.splitWith, r.splitLength, data.durations)}
            </span>
          ) : (
            sameCell(
              r.compared,
              r.prior,
              compared === 'same_point' && r.prior == null && !r.apart,
              r.priorParts,
              r.splitWith && `${formatCount(r.compared)} together with ${r.splitWith.join(' and ')}`
            )
          )}
        </td>
      </tr>
    )
  }

  const ofSession = showMax ? sessionMax : showGoal ? sessionGoal : null
  const totalBasis = ofSession ?? (showMax ? total.max : showGoal ? total.goal : null)
  const totalEnrolled =
    ofSession !== null ? total.enrolled : showMax ? total.maxEnrolled : total.goalEnrolled

  return (
    <div className={TABLE_CARD}>
      <table className={TABLE}>
        <colgroup>
          <col style={basisCols > 0 ? { width: 148 } : undefined} />
          <col style={{ width: 66 }} />
          {basisCols > 0 && (
            <>
              <col style={{ width: 52 }} />
              <col />
              <col style={{ width: 48 }} />
            </>
          )}
          {hasPills && <col style={{ width: 112 }} />}
          <col style={{ width: 62 }} />
          <col style={{ width: 150 }} />
        </colgroup>
        <thead>
          <tr>
            <th className={TH_LABEL}>{oneSession !== null ? 'Cabins' : 'Session'}</th>
            <th className={TH_NUMBER}>Enrolled</th>
            {basisCols > 0 && (
              <>
                <th className={TH_NUMBER}>
                  {showMax ? 'Max' : 'Goal'}
                  {notes.fill !== undefined && <DefRef n={notes.fill} />}
                </th>
                <th className={TH_LABEL}>Fill</th>
                <th className={TH_NUMBER}>%</th>
              </>
            )}
            {hasPills && <th className={TH_LABEL}>Open places</th>}
            <th className={TH_NUMBER}>Waitlist</th>
            {/* With no same day the column's header is hidden (owner call 2026-10-26) */}
            <th className={TH_NUMBER}>
              {compared === 'same_point' && same}
              {compared === 'same_point' && notes.same !== undefined && <DefRef n={notes.same} />}
            </th>
          </tr>
        </thead>
        <tbody>
          {groups.flatMap((g) => [
            ...(g.label
              ? [
                  <tr key={`group-${g.label}`}>
                    <td colSpan={colCount} className={ROW_HEADING}>
                      {g.label}
                      <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                        {g.rows.length} {g.rows.length === 1 ? 'session' : 'sessions'}
                      </span>
                    </td>
                  </tr>,
                ]
              : []),
            ...g.rows.map(row),
            ...(withTotal ? g.outside : []).map((r) => (
              <tr key={`${r.kind}-${g.label ?? ''}`}>
                <td colSpan={colCount - 1} className={LOOK.tdMuted}>
                  {[
                    outsideLabel(r.kind, data.year),
                    ...(r.prior_parts ?? []).map((p) =>
                      listedSessionName(p.name, data.session_types ?? {}, data.prior_year)
                    ),
                  ].join(' · ')}
                </td>
                <td className={TD_NUMBER}>
                  <SameDay
                    now={r.enrolled ?? 0}
                    prior={r.prior_year_count ?? 0}
                    parts={r.prior_parts ?? null}
                    data={data}
                    kind="neutral"
                  />
                </td>
              </tr>
            )),
          ])}
          {withTotal && (
            <tr className={ROW_TOTAL}>
              <td className={`${TD_LABEL} whitespace-nowrap`}>
                {oneSession ??
                  `${String(rows.length)} ${rows.length === 1 ? 'session' : 'sessions'}`}
              </td>
              <td className={TD_NUMBER}>{formatCount(total.enrolled)}</td>
              {basisCols > 0 && (
                <BasisCells
                  enrolled={totalEnrolled}
                  of={totalBasis}
                  basis={basis}
                  gap={totalBasis == null ? (showMax ? 'Max not set' : 'goal not set yet') : null}
                />
              )}
              {hasPills && <td className={LOOK.td}>{totalPill}</td>}
              <td className={TD_NUMBER}>{formatCount(total.waitlisted)}</td>
              <td className={TD_NUMBER}>
                {sameCell(
                  total.compared,
                  total.prior,
                  false,
                  total.priorParts,
                  total.prior === null || total.compared === total.enrolled
                    ? null
                    : `${formatCount(total.compared)} compared`
                )}
              </td>
            </tr>
          )}
          {rows.length === 0 && (data.durations ?? []).length > 0 && (
            <tr>
              <td colSpan={colCount} className={LOOK.tdMuted}>
                {noProgramIn(data.durations ?? [], data.year, data.length_teens_only)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
