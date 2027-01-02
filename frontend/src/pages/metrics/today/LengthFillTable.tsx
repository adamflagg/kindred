/**
 * Analytics › Today › By program length (owner, 2026-12-22): Session fill's camp sessions again, grouped by how long
 * they run. A session counts under its own length in its own season, so a length compares with every session of it
 * last year, whatever each session's own match is. They add up to Session fill's total; when a length only one season
 * ran shows no change of its own, one muted line says how. A picked length is its row alone, with no total. Not shown
 * with a session picked; Quests and teen programs have no length.
 */
import { lengthsInWords } from '../../../utils/noProgramIn'
import { REPORT_NOTE } from '../../../kit/reportStyles'
import { ReportTable } from '../../../kit/ReportTable'
import {
  countValue,
  type ReportColumn,
  type ReportRow,
  type ReportValue,
} from '../../../kit/report'
import type { ApiTodaySessions } from '../../../types/api-types'
import { formatCount } from '../../../utils/numberFormat'
import { FillBar, SameDay, SPLIT_LINE } from './fillCells'
import {
  basisWords,
  fillPct,
  lengthFill,
  priorBasisOf,
  type FillBasis,
  type LengthFillRow,
} from './todayModel'

const BLANK: ReportValue = { kind: 'text', value: '' }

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
  const { rows, total, note, campOnly, picked } = fill
  const showMax = basis === 'max' && total.max != null
  const showGoal = basis === 'goal' && total.goal != null
  const hasBasis = showMax || showGoal
  const compared = priorBasisOf(data) === 'same_point'

  /** Max or Goal, the bar and the percent; the bar's column says why when there is none. */
  const basisCells = (enrolled: number, of: number | null, gap: string): ReportValue[] =>
    of === null
      ? [
          BLANK,
          {
            kind: 'text',
            value: gap,
            display: <span className={`${REPORT_NOTE} whitespace-normal`}>{gap}</span>,
          },
          BLANK,
        ]
      : [
          countValue(of),
          {
            kind: 'text',
            value: '',
            display: (
              <div className="py-[5px]">
                <FillBar enrolled={enrolled} of={of} basis={basis} />
              </div>
            ),
          },
          { kind: 'text', value: fillPct(enrolled, of) },
        ]

  const against = (r: LengthFillRow) => {
    const names =
      [r.priorSessions, r.cancelled && `${r.cancelled} cancelled`].filter(Boolean).join(' · ') ||
      `no ${r.length} program`
    const line = <span className={SPLIT_LINE}>{`${String(data.prior_year)}: ${names}`}</span>
    // With every session of it cancelled last year there is nothing beside it, which is not "no match"
    const onlyCancelled = r.cancelled !== '' && r.prior === null && r.apart === r.enrolled
    if (r.ran && (r.prior !== null || onlyCancelled))
      return (
        <SameDay now={r.compared} prior={r.prior} parts={r.priorParts} data={data}>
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

  const columns: ReportColumn[] = [
    { key: 'length', header: 'Length', ...(hasBasis ? { width: 148 } : {}) },
    { key: 'enrolled', header: 'Enrolled', width: 66 },
    ...(hasBasis
      ? ([
          { key: 'of', header: showMax ? 'Max' : 'Goal', note: notes.fill, width: 52 },
          { key: 'fill', header: 'Fill', align: 'left', apart: true },
          { key: 'pct', header: '%', width: 48 },
        ] as const)
      : []),
    {
      key: 'same',
      header: compared ? basisWords('same_point', data.prior_year) : '',
      note: compared ? notes.same : undefined,
      width: 212,
      apart: true,
    },
  ]
  const totalRow: ReportRow = {
    key: 'total',
    kind: 'total',
    cells: [
      { kind: 'text', value: picked.length > 0 ? 'Total' : 'At Camp' },
      countValue(total.enrolled),
      ...(hasBasis
        ? basisCells(
            showMax ? total.maxEnrolled : total.goalEnrolled,
            showMax ? total.max : total.goal,
            ''
          )
        : []),
      compared
        ? {
            kind: 'text',
            value: '',
            display: <SameDay now={total.compared} prior={total.prior} parts={null} data={data} />,
          }
        : BLANK,
    ],
  }
  const tableRows: ReportRow[] = [
    ...rows.map((r): ReportRow => ({
      key: r.length,
      kind: 'body',
      note: r.sessions || `no ${r.length} program`,
      cells: [
        {
          kind: 'text',
          value: r.name,
          display: <span className="text-foreground font-medium">{r.name}</span>,
        },
        countValue(r.ran ? r.enrolled : null),
        ...(hasBasis
          ? basisCells(
              r.enrolled,
              showMax ? r.max : r.goal,
              r.ran ? (showMax ? r.maxGap : r.goalGap) : ''
            )
          : []),
        compared ? { kind: 'text', value: '', display: against(r) } : BLANK,
      ],
    })),
    ...(picked.length === 1 ? [] : [totalRow]),
  ]

  return (
    <div data-testid="today-lengths" className="mt-2">
      <ReportTable
        fixed
        noLines
        tools={false}
        heading={{
          title: 'By program length',
          season: data.year,
          figuresOn: '',
          live: true,
          basis: null,
        }}
        description={
          picked.length > 0
            ? `every ${lengthsInWords(picked)} session in ${String(data.year)}${compared ? ` beside every one in ${String(data.prior_year)}` : ''}`
            : `${String(rows.length)} ${rows.length === 1 ? 'length' : 'lengths'} · ${
                campOnly ? 'camp sessions only' : 'the same sessions'
              }, grouped by how long they run`
        }
        columns={columns}
        rows={tableRows}
        csvFilename=""
        link=""
        footnote={
          compared && note ? (
            <p data-testid="length-sum">
              <span className="text-foreground font-medium">
                {picked.length > 0 ? 'Total' : 'At Camp'}
              </span>
              : {note}
            </p>
          ) : undefined
        }
      />
    </div>
  )
}
