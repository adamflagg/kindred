/**
 * Retention by Gender (#2898): the base season's campers by gender identity label, every label in the fixed order,
 * how many returned and the rate, with ruling 58's Gender field count and #82's Read with care line under it.
 */

import type { RetentionMetrics } from '../../types/metrics'
import { formatCount, formatRate } from '../../utils/numberFormat'
import {
  genderDisplayName,
  genderIdentityColor,
  sortByIdentityOrder,
} from '../../kit/genderIdentity'
import { GenderFallbackLine, ReadWithCareLine } from './genderIdentityNotes'
import { needsReadWithCare } from './genderNotes'
import { priorOverallRate, type RetentionCompareView } from '../../utils/retentionCompare'
import { RetentionChange } from './RetentionChange'
import { DefRef } from '../../kit/DefinitionNotes'
import { TABLE_LOOK, inCard } from '../../kit/tableLooks'
import { Card } from '../../kit/CardSurface'

/** No lines between its columns (owner, 2027-01-01). */
const LOOK = inCard(TABLE_LOOK.figures)

export function RetentionGenderTable({
  data,
  baseYear,
  compareYear,
  noteN,
  prior,
  compare,
}: {
  data: RetentionMetrics
  baseYear: number
  compareYear: number
  /** The page-foot Gender note's number; undefined when no camper was counted by the Gender field. */
  noteN: number | undefined
  /**
   * Last year's retention and how it was read (#3207 PR 11). The gender change lives here, not on
   * the pie (whose segments are shares of the returners, not rates); the table shows each row's
   * base, so the change cell never restates it (#91).
   */
  prior?: RetentionMetrics | undefined
  compare?: RetentionCompareView | undefined
}) {
  const rows = sortByIdentityOrder(data.by_gender, (g) => g.gender)
  const fallback = data.gender_fallback_count ?? 0
  const hasNotes =
    (noteN !== undefined && fallback > 0) || needsReadWithCare(fallback, data.base_year_total)
  const priorRate = new Map((prior?.by_gender ?? []).map((g) => [g.gender, g.retention_rate]))
  return (
    <Card className="overflow-hidden">
      <div className={LOOK.titleBar}>
        <h3 className="text-foreground text-base font-semibold">Retention by Gender</h3>
      </div>
      <div className="overflow-x-auto">
        <table className={LOOK.table}>
          <thead>
            <tr>
              <th className={LOOK.th}>Gender</th>
              <th className={LOOK.thNum}>{baseYear} campers</th>
              <th className={LOOK.thNum}>Returned {compareYear}</th>
              <th className={LOOK.thNum}>Retention</th>
              {compare && (
                <th className={LOOK.thNum}>
                  Change
                  <DefRef n={compare.noteN} />
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.gender} className={LOOK.rowMid}>
                <td className={`${LOOK.tdWrap} font-medium`}>
                  <span
                    className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-[-1px]"
                    style={{ backgroundColor: genderIdentityColor(g.gender) }}
                  />
                  {genderDisplayName(g.gender)}
                </td>
                <td className={LOOK.tdNum}>{formatCount(g.base_count)}</td>
                <td className={LOOK.tdNum}>{formatCount(g.returned_count)}</td>
                <td className={LOOK.tdNum}>{formatRate(g.retention_rate)}</td>
                {compare && (
                  <td className={LOOK.tdNum}>
                    <RetentionChange
                      rate={g.retention_rate}
                      priorRate={priorRate.get(g.gender) ?? null}
                      baseCount={g.base_count}
                    />
                  </td>
                )}
              </tr>
            ))}
            <tr>
              <td className={LOOK.totalCell}>All</td>
              <td className={LOOK.totalNum}>{formatCount(data.base_year_total)}</td>
              <td className={LOOK.totalNum}>{formatCount(data.returned_count)}</td>
              <td className={LOOK.totalNum}>{formatRate(data.overall_retention_rate)}</td>
              {compare && prior && (
                <td className={LOOK.totalNum}>
                  <RetentionChange
                    rate={data.overall_retention_rate}
                    priorRate={priorOverallRate(prior)}
                    baseCount={data.base_year_total}
                  />
                </td>
              )}
            </tr>
          </tbody>
        </table>
      </div>
      {hasNotes && (
        <div className={LOOK.notes}>
          {noteN !== undefined && (
            <GenderFallbackLine n={noteN} count={fallback} season={`${baseYear} campers`} />
          )}
          <ReadWithCareLine
            season={baseYear}
            base={data.base_year_total}
            returned={data.returned_count}
            fallback={fallback}
            fallbackReturned={data.gender_fallback_returned_count ?? 0}
          />
        </div>
      )}
    </Card>
  )
}
