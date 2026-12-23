/**
 * Analytics › Today › By program length (owner, 2026-12-22): Session fill's camp sessions again, grouped by how long
 * they run. A session counts under its own length in its own season, so a length compares with every session of it
 * last year, whatever each session's own match is. The total is Session fill's, and one muted line makes the changes
 * add up to it. A picked length is its row alone, with no total. Not shown with a session picked; Quests and teen
 * programs have no length.
 */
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
  const showBeds = basis === 'plan' && total.beds != null
  const showGoal = basis === 'goal' && total.goal != null
  const hasBasis = showBeds || showGoal
  const compared = priorBasisOf(data) === 'same_point'

  /** Beds or Goal, the bar and the percent; the bar's column says why when there is none. */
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
    const names = r.priorSessions || `no ${r.length} program`
    const line = <span className={SPLIT_LINE}>{`${String(data.prior_year)}: ${names}`}</span>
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

  const columns: ReportColumn[] = [
    { key: 'length', header: 'Length', ...(hasBasis ? { width: 148 } : {}) },
    { key: 'enrolled', header: 'Enrolled', width: 66 },
    ...(hasBasis
      ? ([
          { key: 'of', header: showBeds ? 'Beds' : 'Goal', note: notes.fill, width: 52 },
          { key: 'fill', header: 'Fill', align: 'left' },
          { key: 'pct', header: '%', width: 48 },
        ] as const)
      : []),
    {
      key: 'same',
      header: compared ? basisWords('same_point', data.prior_year) : '',
      note: compared ? notes.same : undefined,
      width: 212,
    },
  ]
  const totalRow: ReportRow = {
    key: 'total',
    kind: 'total',
    cells: [
      { kind: 'text', value: 'At Camp' },
      countValue(total.enrolled),
      ...(hasBasis
        ? basisCells(
            showBeds ? total.bedsEnrolled : total.goalEnrolled,
            showBeds ? total.beds : total.goal,
            ''
          )
        : []),
      compared
        ? {
            kind: 'text',
            value: '',
            display: (
              <SameDay
                now={total.matchedEnrolled}
                prior={total.prior}
                parts={null}
                data={data}
                line={
                  total.comparedNote === null ? null : `${formatCount(total.comparedNote)} compared`
                }
              />
            ),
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
              showBeds ? r.beds : r.goal,
              r.ran ? (showBeds ? r.bedsGap : r.goalGap) : ''
            )
          : []),
        compared ? { kind: 'text', value: '', display: against(r) } : BLANK,
      ],
    })),
    ...(picked ? [] : [totalRow]),
  ]

  return (
    <div data-testid="today-lengths" className="mt-2">
      <ReportTable
        fixed
        tools={false}
        heading={{
          title: 'By program length',
          season: data.year,
          figuresOn: '',
          live: true,
          basis: null,
        }}
        description={
          picked
            ? `every ${picked} session in ${String(data.year)}${compared ? ` beside every one in ${String(data.prior_year)}` : ''}`
            : `${String(rows.length)} ${rows.length === 1 ? 'length' : 'lengths'} · ${
                campOnly ? 'camp sessions only' : 'the same sessions'
              }, grouped by how long they run`
        }
        columns={columns}
        rows={tableRows}
        csvFilename=""
        link=""
        footnote={
          compared && note.length > 0 ? (
            <p data-testid="length-sum">
              <span className="text-foreground font-medium">At Camp</span>: {note.join(' ')}
            </p>
          ) : undefined
        }
      />
    </div>
  )
}
