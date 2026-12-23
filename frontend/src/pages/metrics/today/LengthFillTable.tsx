/**
 * Analytics › Today › By program length (owner, 2026-12-22): Session fill's camp sessions again, grouped by how long
 * they run. A session counts under its own length in its own season, so a length compares with every session of it
 * last year, whatever each session's own match is. The total is Session fill's, and one muted line makes the changes
 * add up to it. Shown with no session or length picked; Quests and teen programs have no length.
 */
import { DefRef } from '../../../kit/DefinitionNotes'
import { ROW_TOTAL, TD_LABEL, TD_NUMBER, TH_LABEL, TH_NUMBER } from '../../../kit/reportStyles'
import { TABLE, TABLE_CARD } from '../../../kit/kitStyles'
import { KIT_CARD_HEADING, KIT_SMALL } from '../../../kit/tokens'
import type { ApiTodaySessions } from '../../../types/api-types'
import { formatCount } from '../../../utils/numberFormat'
import { BasisCells, SameDay, SPLIT_LINE } from './fillCells'
import {
  basisWords,
  lengthFill,
  priorBasisOf,
  type FillBasis,
  type LengthFillRow,
} from './todayModel'

export function LengthFillTable({
  data,
  basis,
  notes,
}: {
  data: ApiTodaySessions
  basis: FillBasis
  notes: { same?: number | undefined; fill?: number | undefined }
}) {
  const fill = lengthFill(data)
  if (!fill) return null
  const { rows, total, note } = fill
  const plan = basis === 'plan'
  const showBeds = plan && total.beds != null
  const showGoal = !plan && total.goal != null
  const hasBasis = showBeds || showGoal
  const compared = priorBasisOf(data) === 'same_point'
  const campOnly = total.enrolled !== data.rows.reduce((n, r) => n + r.enrolled, 0)
  const lastYear = String(data.prior_year)

  const against = (r: LengthFillRow) => {
    const names = r.priorSessions || `no ${r.length} program`
    const line = <span className={SPLIT_LINE}>{`${lastYear}: ${names}`}</span>
    if (r.ran && r.prior !== null)
      return (
        <SameDay now={r.enrolled} prior={r.prior} parts={r.priorParts} data={data}>
          {line}
        </SameDay>
      )
    return (
      <>
        <span className="text-muted-foreground font-normal">
          {r.ran ? 'no match' : `not run · ${formatCount(r.prior)}`}
        </span>
        {line}
      </>
    )
  }

  return (
    <div data-testid="today-lengths" className="mt-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-2.5">
        <h2 className={KIT_CARD_HEADING}>By program length</h2>
        <span className={`${KIT_SMALL} min-w-0 truncate`}>
          {`${String(rows.length)} ${rows.length === 1 ? 'length' : 'lengths'} · ${
            campOnly ? 'camp sessions only' : 'the same sessions'
          }, grouped by how long they run`}
        </span>
      </div>
      <div className={TABLE_CARD}>
        <table className={TABLE}>
          <colgroup>
            <col style={hasBasis ? { width: 148 } : undefined} />
            <col style={{ width: 66 }} />
            {hasBasis && (
              <>
                <col style={{ width: 52 }} />
                <col />
                <col style={{ width: 48 }} />
              </>
            )}
            <col style={{ width: 212 }} />
          </colgroup>
          <thead>
            <tr>
              <th className={TH_LABEL}>Length</th>
              <th className={TH_NUMBER}>Enrolled</th>
              {hasBasis && (
                <>
                  <th className={TH_NUMBER}>
                    {showBeds ? 'Beds' : 'Goal'}
                    {notes.fill !== undefined && <DefRef n={notes.fill} />}
                  </th>
                  <th className={TH_LABEL}>Fill</th>
                  <th className={TH_NUMBER}>%</th>
                </>
              )}
              <th className={TH_NUMBER}>
                {compared && basisWords('same_point', data.prior_year)}
                {compared && notes.same !== undefined && <DefRef n={notes.same} />}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const of = showBeds ? r.beds : r.goal
              return (
                <tr key={r.length}>
                  <td className={TD_LABEL}>
                    <span className="text-foreground block font-medium">{r.name}</span>
                    <span className={SPLIT_LINE}>{r.sessions || `no ${r.length} program`}</span>
                  </td>
                  <td className={TD_NUMBER}>{r.ran ? formatCount(r.enrolled) : '—'}</td>
                  {hasBasis && (
                    <BasisCells
                      enrolled={r.enrolled}
                      of={of}
                      basis={basis}
                      gap={!r.ran ? '' : of !== null ? null : showBeds ? r.bedsGap : r.goalGap}
                    />
                  )}
                  <td className={TD_NUMBER}>{compared && against(r)}</td>
                </tr>
              )
            })}
            <tr className={ROW_TOTAL}>
              <td className={`${TD_LABEL} whitespace-nowrap`}>At Camp</td>
              <td className={TD_NUMBER}>{formatCount(total.enrolled)}</td>
              {hasBasis && (
                <BasisCells
                  enrolled={showBeds ? total.bedsEnrolled : total.goalEnrolled}
                  of={showBeds ? total.beds : total.goal}
                  basis={basis}
                  gap={null}
                />
              )}
              <td className={TD_NUMBER}>
                {compared && (
                  <SameDay
                    now={total.matchedEnrolled}
                    prior={total.prior}
                    parts={null}
                    data={data}
                    line={
                      total.comparedNote === null
                        ? null
                        : `${formatCount(total.comparedNote)} compared`
                    }
                  />
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {compared && note.length > 0 && (
        <p data-testid="length-sum" className={KIT_SMALL}>
          <span className="text-foreground font-medium">At Camp</span>: {note.join(' ')}
        </p>
      )}
    </div>
  )
}
