/**
 * Programs and costs' weekends, one row each in straight columns (owner 2026-12-21): the stable name ("Family Camp 4"),
 * this year's beside it, the dates, the fees, and what its Adult Reg pays. The editor adds Off before and Group after.
 */
import type { ReactNode } from 'react'

import { KIT_ROW_RULE, KIT_TH_GREY } from '../../../../kit/tokens'
import { adultRegWords, cardNames, weekendDates, type CardRow } from './programsCostsModel'
import { AdultRegPill, Fig, RowName } from './ProgramsCostsParts'

const COLUMNS = {
  read: 'grid-cols-[minmax(150px,200px)_minmax(0,1fr)_110px_70px_80px_110px]',
  edit: 'grid-cols-[22px_minmax(140px,200px)_minmax(0,1fr)_96px_64px_70px_104px_158px]',
} as const

function AdultRegCell({
  row,
  pins,
  unknown,
}: {
  row: CardRow
  pins: ReadonlySet<number> | undefined
  unknown: boolean
}) {
  const words = adultRegWords(row, pins)
  if (words === null) return <span className="text-muted-foreground">—</span>
  if (unknown) return <span className="text-muted-foreground">…</span>
  return words.differs ? (
    <span
      className="font-medium whitespace-nowrap text-amber-700 dark:text-amber-300"
      title={`Manage › Registration holds another fee, or none, for ${row.adultRegs.map((a) => a.session.name).join(' and ')}. Aid uses this weekend's fee.`}
    >
      {words.text}
    </span>
  ) : (
    <span className="text-muted-foreground whitespace-nowrap">{words.text}</span>
  )
}

export function WeekendTable({
  rows,
  amber = () => false,
  pins,
  pending = false,
  feesUnknown = false,
  editing,
}: {
  rows: readonly CardRow[]
  /** A row whose missing fee is one of several (the read card marks it). */
  amber?: (row: CardRow) => boolean
  /** The sessions a fee warning is about: an Adult Reg among them is named on its weekend's row. */
  pins?: ReadonlySet<number>
  /** The season's fees are still loading. */
  pending?: boolean
  /** They are loading, or could not be read: nothing can be said about an Adult Reg fee. */
  feesUnknown?: boolean
  editing?: {
    readonly off: (row: CardRow) => boolean
    readonly box: (row: CardRow) => ReactNode
    readonly group: (row: CardRow) => ReactNode
  }
}) {
  const grid = `grid items-center gap-x-3 ${editing === undefined ? COLUMNS.read : COLUMNS.edit}`
  return (
    <div>
      <div
        className={`${grid} ${KIT_TH_GREY} border-border border-b text-xs leading-[22px] font-semibold`}
      >
        {editing !== undefined && <span>Off</span>}
        <span>Weekend</span>
        <span>This year&apos;s name</span>
        <span>Dates</span>
        <span className="text-right">Fee</span>
        <span className="text-right">Infant fee</span>
        <span>Adult Reg</span>
        {editing !== undefined && <span>Group</span>}
      </div>
      {rows.map((row) => {
        const off = editing?.off(row) ?? false
        const figure = { amber: amber(row), pending, off }
        return (
          <div
            key={row.session.cmId}
            data-testid={`pc-row-${String(row.session.cmId)}`}
            className={`${grid} ${KIT_ROW_RULE} ${editing === undefined ? 'min-h-6' : 'min-h-[30px]'}`}
          >
            {editing?.box(row)}
            <RowName row={row} minimum={editing === undefined} off={off} tag={false} />
            <span className="text-muted-foreground min-w-0">
              <AdultRegPill row={row} />
              {cardNames(row).yearName}
            </span>
            <span className="text-muted-foreground whitespace-nowrap">
              {weekendDates(row.session)}
            </span>
            {row.kind === 'per_person' ? (
              <>
                <Fig value={row.standard} testId="pc-price-s" {...figure} />
                <Fig value={row.infant} testId="pc-price-i" {...figure} />
              </>
            ) : (
              <>
                {row.kind === 'typed' ? (
                  <span />
                ) : (
                  <Fig value={row.tuition} testId="pc-price-t" {...figure} />
                )}
                <span className="text-right">—</span>
              </>
            )}
            <AdultRegCell row={row} pins={pins} unknown={feesUnknown} />
            {editing !== undefined && <span className="min-w-0">{editing.group(row)}</span>}
          </div>
        )
      })}
    </div>
  )
}
