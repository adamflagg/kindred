import { Fragment, type ReactNode } from 'react'

import { HH_TH, HH_TH_NUM } from './kitStyles'
import { TABLE_LOOK } from './tableLooks'

export interface BandColumn {
  readonly key: string
  readonly head: ReactNode
  readonly title?: string | undefined
  /** The column's share of the table: widths are parts of their sum, not pixels. */
  readonly width: number
  /** Figures: right-aligned, in even digits. */
  readonly num?: boolean | undefined
  /** A line before the column: it starts a group. */
  readonly rule?: boolean | undefined
  /** The heading over this ruled column and those after it, up to the next rule. */
  readonly group?: string | undefined
  readonly groupTitle?: string | undefined
}

export interface BandCell {
  readonly content: ReactNode
  readonly span?: number | undefined
  readonly strong?: boolean | undefined
  readonly muted?: boolean | undefined
  /** Muted words centred where figures would be ("rounds not recorded"). */
  readonly words?: boolean | undefined
  /** A muted sentence about the row above it, which wraps. */
  readonly note?: boolean | undefined
  /** A line that belongs to the one above it (a camper under a season). */
  readonly indent?: boolean | undefined
}

export interface BandRow {
  readonly key: string
  /** Read left to right, each taking `span` columns. */
  readonly cells: readonly BandCell[]
  /** No line under it: it reads as one with the next row. */
  readonly joined?: boolean | undefined
}

export interface BandSection {
  readonly key: string
  readonly band: ReactNode
  readonly rows: readonly BandRow[]
}

const LOOK = TABLE_LOOK.household
const RULE = 'border-l border-l-border'
const unruled = (look: string) => look.replace('border-b ', '')

function cellClass(cell: BandCell, column: BandColumn | undefined, joined: boolean): string {
  const figure = column?.num === true && cell.words !== true && cell.note !== true
  const look = figure ? LOOK.tdNum : LOOK.tdWrap
  return [
    joined ? unruled(look) : look,
    column?.rule === true && RULE,
    cell.strong === true && 'font-semibold',
    (cell.muted === true || cell.words === true || cell.note === true) && 'text-muted-foreground',
    cell.words === true && 'text-center',
    cell.note === true && 'pt-0 text-[12.5px]',
    cell.indent === true && 'pl-5',
  ]
    .filter(Boolean)
    .join(' ')
}

/** Runs of columns, each from one rule to the next, with the heading its first column carries. */
function groupsOf(columns: readonly BandColumn[]) {
  const groups: Array<{ first: BandColumn; span: number }> = []
  for (const column of columns) {
    const last = groups.at(-1)
    if (last === undefined || column.rule === true) groups.push({ first: column, span: 1 })
    else last.span += 1
  }
  return groups
}

/**
 * A table inside a white card whose rows fall under green bands (design-language §5): the household look, headings
 * over groups of columns, cells that run over several columns where words stand in for figures, and lines joined
 * into one entry (a season, its campers, its note). It neither sorts nor searches; a list that does is a DataTable.
 */
export function BandTable({
  label,
  columns,
  sections,
  minWidth,
}: {
  /** Names the table: a test handle. */
  readonly label: string
  readonly columns: readonly BandColumn[]
  readonly sections: readonly BandSection[]
  /** In px; a narrower card scrolls the table sideways. */
  readonly minWidth: number
}) {
  const total = columns.reduce((sum, c) => sum + c.width, 0)
  const headClass = (c: BandColumn) =>
    `${c.num === true ? HH_TH_NUM : HH_TH}${c.rule === true ? ` ${RULE}` : ''}`
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className={`${LOOK.cardTable} table-fixed`} style={{ minWidth }}>
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={{ width: `${String((c.width / total) * 100)}%` }} />
          ))}
        </colgroup>
        <thead>
          {columns.some((c) => c.group !== undefined) && (
            <tr>
              {groupsOf(columns).map(({ first, span }) => (
                <th
                  key={first.key}
                  colSpan={span}
                  title={first.groupTitle}
                  className={[
                    first.group === undefined
                      ? unruled(HH_TH)
                      : HH_TH.replace('text-left', 'text-center'),
                    first.rule === true && RULE,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {first.group}
                </th>
              ))}
            </tr>
          )}
          <tr>
            {columns.map((c) => (
              <th key={c.key} title={c.title} className={headClass(c)}>
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sections.map((section) => (
            <Fragment key={section.key}>
              <tr>
                <td colSpan={columns.length} className={LOOK.bandCell}>
                  {section.band}
                </td>
              </tr>
              {section.rows.map((row) => (
                <Row key={row.key} row={row} columns={columns} />
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Row({ row, columns }: { row: BandRow; columns: readonly BandColumn[] }) {
  const starts = row.cells.map((_, i) =>
    row.cells.slice(0, i).reduce((at, cell) => at + (cell.span ?? 1), 0)
  )
  return (
    <tr>
      {row.cells.map((cell, i) => {
        const column = columns[starts[i] ?? 0]
        return (
          <td
            key={column?.key ?? i}
            colSpan={cell.span}
            className={cellClass(cell, column, row.joined === true)}
          >
            {cell.content}
          </td>
        )
      })}
    </tr>
  )
}
