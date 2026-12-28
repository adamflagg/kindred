/**
 * The seasons beside a season chart: its key, its season picker, the figures and the hover card in one (owner's pick A,
 * 2026-12-26). The page says which day the rows are for; pointing at the chart changes them in place.
 */
import type { ReactNode } from 'react'
import { Checkbox } from '../Checkbox'
import { KIT_SMALL } from '../tokens'

export interface SeasonTableRow {
  readonly id: string
  readonly name: string
  /** Under the name: that season's own date for the day shown. */
  readonly date?: string
  /** The line's colour; null for a row the chart does not draw. */
  readonly color: string | null
  readonly dashed?: boolean
  /** The season on screen, or a total. */
  readonly strong?: boolean
  readonly cells: readonly ReactNode[]
  /** The row's tick box, which takes the season off. */
  readonly pick?: { readonly label: string; readonly onRemove: () => void }
}

export interface SeasonTableAdd {
  readonly options: ReadonlyArray<{ readonly label: string; readonly disabled?: boolean }>
  readonly onAdd: (label: string) => void
  readonly hint?: string
}

const HEAD = 'py-1 font-semibold'
const FIGURE = 'pl-2.5 text-right whitespace-nowrap tabular-nums'

function Key({ row: { color, dashed, strong } }: { readonly row: SeasonTableRow }) {
  if (!color) return null
  return (
    <i
      data-season-key
      className="inline-block w-3.5 flex-none rounded"
      style={
        dashed
          ? {
              height: 3,
              background: `repeating-linear-gradient(90deg, ${color} 0 5px, transparent 5px 7px)`,
            }
          : { height: strong ? 4 : 3, background: color }
      }
    />
  )
}

function SeasonRowLine({ row }: { readonly row: SeasonTableRow }) {
  const { pick } = row
  return (
    <tr className={`border-border/60 border-b ${row.strong ? 'font-semibold' : ''}`}>
      <td className="py-1.5">
        <label
          className={`flex items-center gap-1.5 whitespace-nowrap ${pick ? 'cursor-pointer' : ''}`}
        >
          <span className="flex w-4 flex-none" data-app-chrome>
            {pick && (
              <Checkbox look="accentMd" checked onChange={pick.onRemove} aria-label={pick.label} />
            )}
          </span>
          <span className="flex w-3.5 flex-none">
            <Key row={row} />
          </span>
          <span className="flex flex-col leading-tight">
            <span>{row.name}</span>
            {row.date && (
              <small className="text-muted-foreground text-[11px] font-normal">{row.date}</small>
            )}
          </span>
        </label>
      </td>
      {row.cells.map((cell, i) => (
        <td key={i} className={FIGURE}>
          {cell}
        </td>
      ))}
    </tr>
  )
}

export function SeasonTable({
  title,
  caption,
  columns,
  rows,
  add,
}: {
  readonly title: ReactNode
  readonly caption?: ReactNode
  /** The figures' headings; "Season" is the table's own first. */
  readonly columns: readonly ReactNode[]
  readonly rows: readonly SeasonTableRow[]
  readonly add?: SeasonTableAdd
}) {
  return (
    <div className="break-inside-avoid">
      <p className="text-foreground text-[13.5px] font-semibold">{title}</p>
      {caption && <p className={KIT_SMALL}>{caption}</p>}
      <table className="mt-2 w-full text-[13px]">
        <thead>
          <tr className="text-table-head border-border border-b text-[11.5px]">
            <th className={`${HEAD} text-left`}>Season</th>
            {columns.map((column, i) => (
              <th key={i} className={`${HEAD} ${FIGURE}`}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <SeasonRowLine key={row.id} row={row} />
          ))}
        </tbody>
      </table>
      {add && (add.options.length > 0 || add.hint) && (
        <div className="text-muted-foreground pt-2 text-[12.5px]" data-app-chrome>
          {add.options.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              Add
              {add.options.map(({ label, disabled = false }) => (
                <label
                  key={label}
                  className={`flex items-center gap-1.5 ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                >
                  <Checkbox
                    look="accentMd"
                    checked={false}
                    disabled={disabled}
                    onChange={() => add.onAdd(label)}
                    aria-label={label}
                  />
                  {label}
                </label>
              ))}
            </span>
          )}
          {add.hint && <p className={KIT_SMALL}>{add.hint}</p>}
        </div>
      )}
    </div>
  )
}
