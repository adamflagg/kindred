/**
 * Programs and costs' weekends, one row each in straight columns (owner 2026-12-21): the stable name ("Family Camp 4"),
 * this year's beside it, the dates, the fees, and what its Adult Reg pays. The editor adds Off before and Group after.
 */
import type { ReactNode } from 'react'

import { KIT_ROW_RULE, KIT_SMALL } from '../../../../kit/tokens'
import { cardNames, weekendDates, type CardRow } from './programsCostsModel'
import { AdultRegPill, Fig, RowName } from './ProgramsCostsParts'

const COLUMNS = {
  read: 'grid-cols-[minmax(150px,200px)_minmax(0,1fr)_110px_70px_80px_110px]',
  edit: 'grid-cols-[22px_minmax(140px,200px)_minmax(0,1fr)_96px_64px_70px_104px_158px]',
} as const

/** An Adult Reg pays its weekend's fee, by the server's rule (`bunking/session_fees.py`; owner 2026-12-23). */
function AdultRegCell({ row, unknown }: { row: CardRow; unknown: boolean }) {
  if (row.adultRegs.length === 0) return <span className="text-muted-foreground">—</span>
  if (unknown) return <span className="text-muted-foreground">…</span>
  return <span className="text-muted-foreground whitespace-nowrap">same fee</span>
}

export function WeekendTable({
  rows,
  amber = () => false,
  pending = false,
  feesUnknown = false,
  editing,
}: {
  rows: readonly CardRow[]
  /** A row whose missing fee is one of several (the read card marks it). */
  amber?: (row: CardRow) => boolean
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
      <div className={`${grid} ${KIT_SMALL} border-border border-b leading-[22px] font-semibold`}>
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
            <AdultRegCell row={row} unknown={feesUnknown} />
            {editing !== undefined && <span className="min-w-0">{editing.group(row)}</span>}
          </div>
        )
      })}
    </div>
  )
}
