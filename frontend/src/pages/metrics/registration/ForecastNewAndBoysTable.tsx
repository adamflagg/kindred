/** Forecast's new campers and boys, At Camp and Quests against last year at the same date (owner, 2026-12-22). */
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { csvFilename } from '../../../components/metrics/exportFilename'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import type { ForecastNewAndBoys } from '../../../types/forecast'
import type { ForecastSection } from '../../../utils/forecastUtils'
import { formatCount } from '../../../utils/numberFormat'
import { deltaColor, fmt, fmtSigned, vsPriorLabel } from './forecastFormat'
import {
  ForecastFrame,
  ForecastHeading,
  ForecastNotes,
  PendingChange,
  PriorityMark,
  Term,
  type ForecastRead,
} from './forecastParts'

const LOOK = TABLE_LOOK.forecast

const change = (now: number, prior: number | null | undefined) =>
  prior == null ? null : now - prior

function CountCells({
  now,
  prior,
  read,
}: {
  now: number
  prior: number | null | undefined
  read: ForecastRead
}) {
  const delta = change(now, prior)
  return (
    <>
      <td className={LOOK.tdStrong}>{formatCount(now)}</td>
      {read.showPrior && (
        <>
          <td className={LOOK.tdNum}>{fmt(prior)}</td>
          <td className={`${LOOK.tdNum} ${delta === null ? '' : deltaColor(delta)}`}>
            {read.deltaPending && delta !== null ? <PendingChange /> : fmtSigned(delta)}
          </td>
        </>
      )}
    </>
  )
}

export function ForecastNewAndBoysTable({
  sections,
  counts,
  read,
}: {
  sections: ReadonlyArray<Pick<ForecastSection, 'key' | 'label'>>
  counts: Readonly<Record<string, ForecastNewAndBoys>>
  read: ForecastRead
}) {
  const rows = sections.flatMap(({ key, label }) => {
    const row = counts[key]
    return row ? [{ label, ...row }] : []
  })
  if (rows.length === 0) return null

  const heads = (label: string) => [
    label,
    ...(read.showPrior ? ['Prior Yr', vsPriorLabel(read.priorBasis)] : []),
  ]
  const csvHeads = (label: string) => heads(label).map((h) => (h === label ? h : `${label} ${h}`))
  const values = (now: number, prior: number | null | undefined) => [
    now,
    ...(read.showPrior ? [prior, read.deltaPending ? null : change(now, prior)] : []),
  ]
  return (
    <div>
      <ForecastHeading
        right={
          <TableExportButtons
            filename={csvFilename(read.year, 'Forecast new campers and boys')}
            headers={['Section', ...csvHeads('New campers'), ...csvHeads('Boys')]}
            rows={rows.map((r) => [
              r.label,
              ...values(r.new, r.prior_new),
              ...values(r.boys, r.prior_boys),
            ])}
          />
        }
      >
        New campers and boys
      </ForecastHeading>
      <ForecastFrame>
        <thead>
          <tr className={LOOK.headRow}>
            <th className={LOOK.th} />
            {['New campers', 'Boys'].flatMap((label) =>
              heads(label).map((head) => (
                <th key={`${label} ${head}`} className={LOOK.th}>
                  {head}
                  {head === 'Prior Yr' && read.priorityDay && <PriorityMark />}
                </th>
              ))
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className={LOOK.row}>
              <td className={`${LOOK.td} font-medium`}>{r.label}</td>
              <CountCells now={r.new} prior={r.prior_new} read={read} />
              <CountCells now={r.boys} prior={r.prior_boys} read={read} />
            </tr>
          ))}
        </tbody>
      </ForecastFrame>
      <ForecastNotes
        testId="forecast-new-boys-notes"
        notes={[
          {
            key: 'new',
            text: (
              <>
                <Term>New campers</Term> were never enrolled in a summer session before that season,
                Quests and teen programs included.
              </>
            ),
          },
          {
            key: 'places',
            text: 'A camper in two sessions counts in each, as in Enrolled.',
          },
        ]}
      />
    </div>
  )
}
