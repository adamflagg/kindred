/** Programs and costs' shared pieces: the columns' flow box, a row's name and figure, the lines about the groups. */
import type { ReactNode } from 'react'

import { Cut } from '../../../../kit/Cut'
import { KIT_META, KIT_PILL, KIT_SMALL, KIT_WARN_INK, KIT_WARN_LINE } from '../../../../kit/tokens'
import { aidSessionName } from '../../sessions/sessionShort'
import { columnCount } from './programsCostsFlow'
import type { FlowItem } from './programsCostsLayout'
import { cardNames, priceWords, weekendDates, type CardRow } from './programsCostsModel'
import { useFlowColumns } from './useFlowColumns'

export function Flow({
  items,
  width,
  minColumn,
  columnHead,
}: {
  items: readonly FlowItem[]
  width: number
  minColumn: number
  /** The editor's column names, atop every column. One height each, so the cut is the same with or without it. */
  columnHead?: ReactNode
}) {
  const count = columnCount(width, minColumn)
  const { ref, cut } = useFlowColumns(count)
  const heads = new Set(items.flatMap((item, i) => (item.head ? [i] : [])))
  const columns = cut(
    items.map(() => 1),
    heads
  )
  return (
    <div
      ref={ref}
      className="mt-0.5 grid gap-x-7"
      style={{ gridTemplateColumns: `repeat(${String(count)}, minmax(0, 1fr))` }}
    >
      {columns.map((column, c) => (
        <div key={c} className="min-w-0">
          {columnHead}
          {column.map((cell) => {
            const item = items[cell.index]
            if (item === undefined) return null
            return (
              <div
                key={`${item.key}${cell.continued ? ':again' : ''}`}
                data-flow-item={cell.index}
                data-flow-continued={cell.continued ? '' : undefined}
              >
                {cell.continued ? (item.repeat ?? item.node) : item.node}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/**
 * What the fees mean, once under a group with weekends (spec §5.2 E). Infants are under 2 on the session's first day, a
 * fixed fact (owner 2026-10-08; `bunking/financial_aid/headcount.py` INFANT_UNDER_MONTHS), not a season setting.
 */
export function FormulaLine({ adultReg }: { adultReg: boolean }) {
  return (
    <p className={KIT_SMALL}>
      Everyone but infants pays the fee. Infants are under 2 on the first day.
      {adultReg && " Adult Reg always pays its own weekend's fee."}
    </p>
  )
}

/** A fee as the season record holds it: shown, never typed (#3048). Set on Manage › Registration. */
export function Fig({
  value,
  amber = false,
  pending = false,
  off = false,
  testId,
}: {
  value: string | null
  amber?: boolean
  /** The season's prices are still loading: no figure, and never "No fee yet". */
  pending?: boolean
  /** The row is switched off: its figures read muted. */
  off?: boolean
  testId?: string
}) {
  const box = 'text-right font-medium whitespace-nowrap tabular-nums'
  const muted = 'text-muted-foreground text-xs font-normal'
  if (pending) return <span className={`${box} ${muted}`}>…</span>
  if (value === null)
    return (
      <span
        data-testid={testId}
        className={`${box} ${amber ? 'text-xs font-semibold text-amber-700 dark:text-amber-300' : muted}`}
      >
        No fee yet
      </span>
    )
  return (
    <span data-testid={testId} className={`${box} ${off ? 'text-muted-foreground' : ''}`}>
      {priceWords(value)}
    </span>
  )
}

/** Why an Adult Reg session has a row of its own, when most ride on their weekend's. */
export function AdultRegPill({ row, className = '' }: { row: CardRow; className?: string }) {
  if (row.noWeekend)
    return <span className={`${KIT_PILL.amber} ${className}`}>matches no weekend</span>
  if (!row.apart) return null
  return (
    <span
      className={`${KIT_PILL.amber} ${className}`}
      title="Its weekend is in another group, or only one of the two is off. Give them the same group and Off, and they share a row."
    >
      apart from its weekend
    </span>
  )
}

/** The row's name, with its muted tags: the program (where it adds something), minimum only, the lodging board's word. */
export function RowName({
  row,
  minimum = true,
  off = false,
  tag = true,
}: {
  row: CardRow
  /** The editor leaves "minimum only" to the read view. */
  minimum?: boolean
  /** A row switched Off reads muted and struck through. */
  off?: boolean
  /** The weekend table leaves these out: its rows are all weekends, and the Adult Reg pill has its own cell there. */
  tag?: boolean
}) {
  const { name, full } = cardNames(row)
  const struck = off ? 'text-muted-foreground line-through' : ''
  return (
    <span className="min-w-0">
      {row.also === undefined ? (
        <span title={name === full ? undefined : full} className={struck}>
          {name}
        </span>
      ) : (
        // a shared row (SCIT): the Camperships short name, every full CampMinder name on hover
        <>
          <span
            title={[row.session, ...row.also].map((s) => s.name).join(' + ')}
            className={struck}
          >
            {aidSessionName(row.session.name, row.session.type, row.session.year)}
          </span>
          <span className={`${KIT_META} ml-1.5`}>
            {row.also.length === 1 ? 'both sessions' : `${String(row.also.length + 1)} sessions`}
          </span>
        </>
      )}
      {tag && row.tag !== null && <span className={`${KIT_META} ml-1.5`}>{row.tag}</span>}
      {tag && <AdultRegPill row={row} className="ml-1.5" />}
      {minimum && row.minimumOnly && (
        <span className={`${KIT_PILL.muted} ml-1.5`}>minimum only</span>
      )}
      {row.cancelledOnBoard && (
        <span className={`${KIT_META} ml-1.5`}>cancelled on the lodging board</span>
      )}
    </span>
  )
}

/**
 * The sessions nobody has filed (owner 2026-12-21, option A): asked about above the groups, never drawn as Not open to
 * aid. `controls` files one (the editor); without it the line only says so. Approve waits either way (validation.py),
 * except for one that is not running, which says so.
 */
export function NoGroupYet({
  rows,
  controls,
}: {
  rows: readonly CardRow[]
  controls?: (row: CardRow) => ReactNode
}) {
  if (rows.length === 0) return null
  return (
    <div
      data-testid="pc-unfiled"
      className={`${KIT_WARN_LINE} mt-2 flex items-baseline gap-x-2.5 px-2.5 py-1.5 text-[13px]`}
    >
      <b className={`${KIT_WARN_INK} flex-none`}>
        {rows.length === 1
          ? '1 session has no group yet'
          : `${String(rows.length)} sessions have no group yet`}
      </b>
      <div className="min-w-0 flex-1 space-y-1">
        {rows.map((row) => (
          <div
            key={row.session.cmId}
            data-testid={`pc-unfiled-${String(row.session.cmId)}`}
            className="flex min-w-0 items-center gap-x-2.5"
          >
            <Cut text={cardNames(row).name} title={cardNames(row).full} className="font-medium" />
            <span className={`${KIT_META} flex-none`}>{weekendDates(row.session)}</span>
            <AdultRegPill row={row} />
            {row.notRunning && <span className={`${KIT_META} flex-none`}>not running</span>}
            {controls !== undefined && (
              <span className="ml-auto flex flex-none items-center gap-2">{controls(row)}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
