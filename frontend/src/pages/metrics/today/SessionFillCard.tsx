/**
 * Analytics › Today › Session fill (#3207 PR 8). This year's sessions in session order (ruling 1, B), never a
 * session last year ran that this year does not (#14). Each compares with its own match last year, and the
 * total adds only matched sessions (#15). "Fill: Bunk plan | Budget goal" (board B), Bunk plan by default,
 * kept in the URL (`?fill=`).
 *
 * A split (several sessions this year continue one of last year's) keeps a row per part, for its beds, but
 * compares once: one part's row carries the figure and names the others, and each other row says where it counts.
 *
 * With a session LENGTH picked (`length`), the total compares the whole length and no row has a last-year figure: a
 * line under the total names the sessions last year's figure counted, or says that a season ran none.
 */
import { Fragment } from 'react'
import { Link, useLocation } from 'react-router'
import { FillMeter } from '../../../kit/charts/Bars'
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
import { formatCount } from '../../../utils/numberFormat'
import type { ApiTodaySessions } from '../../../types/api-types'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { foldedLine } from '../../../components/metrics/foldedLine'
import { Change } from './todayParts'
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
import { keepSeason } from '../../../utils/programUrls'

const LOOK = TABLE_LOOK.reportMid

/** The kit meter (Meter's track): forest to the fill, amber stripes past 100% on the bunk plan. */
function Meter({ enrolled, of, basis }: { enrolled: number; of: number | null; basis: FillBasis }) {
  const filled = of ? (enrolled / of) * 100 : null
  return (
    <FillMeter
      pct={filled}
      over={filled !== null && basis === 'plan' && filled > 100 ? filled - 100 : 0}
      testId="fill-meter"
    />
  )
}

/** The words a split adds under or in place of a comparison: the number cell never wraps, these do. */
const SPLIT_LINE = `${KIT_SMALL} block font-normal whitespace-normal`

/** The picked session when the table is its cabin groups; null when it lists sessions (a picked split's parts). */
const cabinsOf = (data: ApiTodaySessions, oneSession: string | null) =>
  data.rows.length > 1 ? null : oneSession

const pct = (enrolled: number, of: number | null) =>
  of ? `${String(Math.round((enrolled / of) * 100))}%` : '—'

interface Props {
  data: ApiTodaySessions
  oneSession: string | null
  basis: FillBasis
  onBasis: (basis: FillBasis) => void
  pending: boolean
  notes: { same?: number | undefined; sessions?: number | undefined; fill?: number | undefined }
}

export function SessionFillHead({
  data,
  oneSession: picked,
  basis,
  onBasis,
  notes,
}: Omit<Props, 'pending'>) {
  const location = useLocation()
  const oneSession = cabinsOf(data, picked)
  const rows = scopeRows(data.rows, oneSession !== null)
  const plan = basis === 'plan'
  const bedsKnown = rows.some((r) => r.beds != null)
  const goalsKnown =
    rows.some((r) => r.goal != null) || (oneSession !== null && data.rows[0]?.goal != null)
  const types = new Set(data.rows.map((r) => r.session_type))
  const noBeds = [...types].every((t) => t === 'scit' || t === 'tli')
    ? 'places not set yet'
    : types.has('quest') || types.has('scit') || types.has('tli')
      ? 'beds and places not set yet'
      : 'beds not planned yet'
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
        {plan && !bedsKnown && ` · ${noBeds}`}
        {!plan &&
          !goalsKnown &&
          ` · ${data.rows.length === 1 && data.rows[0] ? goalGap(data.rows[0]) : 'goal not set yet'}`}
      </span>
      <span className="ml-auto flex flex-none items-center gap-3">
        <span data-app-chrome className="flex items-center gap-1.5">
          <span className={KIT_SMALL}>Fill</span>
          <Segmented
            label="Fill"
            value={basis}
            onChange={onBasis}
            options={[
              { value: 'plan', label: 'Bunk plan' },
              { value: 'goal', label: 'Budget goal' },
            ]}
          />
        </span>
        {plan ? (
          <Link
            data-app-chrome
            className={`${KIT_LINK_SM} whitespace-nowrap`}
            to={keepSeason('/analytics/registration/availability', location.search)}
          >
            Availability ›
          </Link>
        ) : (
          <Link
            data-app-chrome
            className={`${KIT_LINK_SM} whitespace-nowrap`}
            to={keepSeason('/analytics/registration/forecast', location.search)}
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
  pending,
  notes,
  noProgram = null,
}: Omit<Props, 'onBasis'> & {
  /** With a length picked that a season did not run: "No 2.5-week program in 2026". */
  noProgram?: string | null
}) {
  const oneSession = cabinsOf(data, picked)
  const rows = scopeRows(data.rows, oneSession !== null)
  const length = data.length ?? null
  const total = fillTotal(rows, length)
  const plan = basis === 'plan'
  const showBeds = plan && rows.some((r) => r.beds != null)
  const sessionGoal = oneSession !== null ? (data.rows[0]?.goal ?? null) : null
  const showGoal = !plan && (rows.some((r) => r.goal != null) || sessionGoal != null)
  const hasPills = showBeds && rows.some((r) => openPlaces(r, data.limited_threshold).length > 0)
  const basisCols = showBeds ? 3 : showGoal ? 3 : 0
  const compared = noProgram !== null ? 'none' : priorBasisOf(data)
  const same = basisWords(compared, data.prior_year)
  const colCount = 1 + 1 + basisCols + (hasPills ? 1 : 0) + 1 + 1

  // A row whose basis can't be read says why across the basis columns, with no hover needed.
  const basisGap = (r: FillRow): string | null => {
    if (showBeds && r.beds == null) return 'no beds or places set'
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
    <>
      <Change now={now} prior={prior} pending={pending} />
      {prior != null && !pending && (
        <span className="text-muted-foreground font-normal">
          {' · '}
          <FoldedFigure parts={priorParts} year={data.year} priorYear={data.prior_year}>
            {formatCount(prior)}
          </FoldedFigure>
        </span>
      )}
      {isNew && <span className="text-muted-foreground text-xs font-normal"> new this year</span>}
      {line && <span className={SPLIT_LINE}>{line}</span>}
    </>
  )

  const row = (r: FillRow) => {
    const gap = basisGap(r)
    const pills = hasPills ? openPlaces(r, data.limited_threshold) : []
    return (
      <tr key={r.key}>
        <td className={`${TD_LABEL} whitespace-nowrap`}>
          <span className="text-foreground block min-w-0 truncate font-medium" title={r.name}>
            {r.name}
          </span>
        </td>
        <td className={TD_NUMBER}>{formatCount(r.enrolled)}</td>
        {basisCols > 0 &&
          (gap ? (
            <td colSpan={basisCols} className={LOOK.tdMuted}>
              {gap}
            </td>
          ) : (
            <>
              <td className={TD_NUMBER}>{formatCount(showBeds ? r.beds : r.goal)}</td>
              <td className={LOOK.td}>
                <Meter enrolled={r.enrolled} of={showBeds ? r.beds : r.goal} basis={basis} />
              </td>
              <td className={TD_NUMBER}>{pct(r.enrolled, showBeds ? r.beds : r.goal)}</td>
            </>
          ))}
        {hasPills && (
          <td className={LOOK.td}>
            <span className="flex flex-wrap gap-1">
              {pills.map((p) => (
                <StatusPill key={p.words} tone={p.full ? 'amber' : 'muted'} className="flex-none">
                  {p.words}
                </StatusPill>
              ))}
            </span>
          </td>
        )}
        <td className={`${TD_NUMBER} text-muted-foreground`}>{formatCount(r.waitlisted)}</td>
        <td className={TD_NUMBER}>
          {length ? null : r.prior == null && r.splitWith ? (
            <span className={SPLIT_LINE}>counted with {r.splitWith.join(', ')}</span>
          ) : (
            sameCell(
              r.compared,
              r.prior,
              compared === 'same_point' && r.prior == null,
              r.priorParts,
              r.splitWith && `${formatCount(r.compared)} together with ${r.splitWith.join(' and ')}`
            )
          )}
        </td>
      </tr>
    )
  }

  const groups = fillGroups(rows)
  const totalBasis = showBeds ? total.beds : showGoal ? (sessionGoal ?? total.goal) : null
  const totalEnrolled = showBeds
    ? total.bedsEnrolled
    : showGoal && sessionGoal != null
      ? total.enrolled
      : total.goalEnrolled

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
          {hasPills && <col style={{ width: 184 }} />}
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
                  {showBeds ? 'Beds' : 'Goal'}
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
          ])}
          <tr className={ROW_TOTAL}>
            <td className={`${TD_LABEL} whitespace-nowrap`}>
              {oneSession ?? `${String(rows.length)} ${rows.length === 1 ? 'session' : 'sessions'}`}
            </td>
            <td className={TD_NUMBER}>{formatCount(total.enrolled)}</td>
            {basisCols > 0 &&
              (totalBasis == null ? (
                <td colSpan={basisCols} className={LOOK.tdMuted}>
                  {showBeds ? 'no beds or places set' : 'goal not set yet'}
                </td>
              ) : (
                <>
                  <td className={TD_NUMBER}>{formatCount(totalBasis)}</td>
                  <td className={LOOK.td}>
                    <Meter enrolled={totalEnrolled} of={totalBasis} basis={basis} />
                  </td>
                  <td className={TD_NUMBER}>{pct(totalEnrolled, totalBasis)}</td>
                </>
              ))}
            {hasPills && <td className={LOOK.td} />}
            <td className={TD_NUMBER}>{formatCount(total.waitlisted)}</td>
            <td className={TD_NUMBER}>
              {noProgram === null &&
                sameCell(
                  total.matchedEnrolled,
                  total.prior,
                  false,
                  total.priorParts,
                  total.comparedNote == null ? null : `${formatCount(total.comparedNote)} compared`
                )}
            </td>
          </tr>
          {length && !pending && (
            <tr>
              <td colSpan={colCount} className={LOOK.tdMuted} data-testid="length-line">
                {noProgram ?? (
                  <>
                    {String(data.prior_year)} counted:{' '}
                    {foldedLine(length.counted).map(([name, n], i) => (
                      <Fragment key={`${name}-${String(i)}`}>
                        {i > 0 && ' · '}
                        {name}{' '}
                        <span className="text-foreground tabular-nums">{formatCount(n)}</span>
                      </Fragment>
                    ))}
                  </>
                )}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
