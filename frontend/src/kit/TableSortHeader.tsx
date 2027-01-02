import type { ReactNode } from 'react'
import { SortableColumnHeader, type SortDirection } from './SortableColumnHeader'
import { TABLE_LOOK } from './tableLooks'

/** The button fills the cell, so the label's side is set on the button, not by the cell's text-align. */
const JUSTIFY = { left: 'justify-start', right: 'justify-end', center: 'justify-center' } as const

/**
 * A sortable column header for an Analytics table (#3207 PR 10): the shared SortableColumnHeader in the
 * head of the table's own look, with a faint two-way arrow on every unsorted column so the headers read
 * as clickable without a hover (owner taste). The sorted column shows its direction.
 */
export interface TableSortHeaderProps {
  readonly label: string
  readonly direction: SortDirection | null
  readonly onSort: () => void
  /** Which side the label sits, matching the column's cells; 'center' for a grouped band. */
  readonly align?: 'left' | 'right' | 'center'
  readonly className?: string
  /** Its table's own look, with the choices made there (`inCard`, `roomy`); `figures` unless told. */
  readonly look?: { readonly th: string }
  /** Replaces the default header look, for a matrix with its own cell styling. */
  readonly bare?: boolean
  readonly labelSuffix?: ReactNode
  /**
   * With align 'center': the label alone sits on the column's centre line. The arrow and the note mark
   * hang out into the cell's side padding instead of pushing the label off-centre, which also keeps the
   * header no wider than its words. The cell needs side padding of at least the arrow's width.
   */
  readonly hangMarks?: boolean
  readonly title?: string
  readonly colSpan?: number
  readonly rowSpan?: number
}

const ARROW = { none: '↕', ascending: '↑', descending: '↓' } as const

export function TableSortHeader({
  label,
  direction,
  onSort,
  align = 'right',
  className = '',
  look = TABLE_LOOK.figures,
  bare = false,
  labelSuffix,
  hangMarks = false,
  title,
  colSpan,
  rowSpan,
}: TableSortHeaderProps) {
  const arrow =
    direction === null ? <span className="opacity-40">{ARROW.none}</span> : ARROW[direction]
  return (
    <SortableColumnHeader
      label={label}
      direction={direction}
      onSort={onSort}
      indicator={
        hangMarks ? (
          <span
            className={`absolute inset-y-0 flex items-center text-[10px] ${labelSuffix === undefined ? '-right-2' : '-right-3.5'}`}
          >
            {arrow}
          </span>
        ) : direction === null ? (
          <span className="opacity-40">↕</span>
        ) : direction === 'ascending' ? (
          '↑'
        ) : (
          '↓'
        )
      }
      labelSuffix={
        hangMarks && labelSuffix !== undefined ? (
          <span className="-ml-1 w-0">{labelSuffix}</span>
        ) : (
          labelSuffix
        )
      }
      title={title}
      colSpan={colSpan}
      rowSpan={rowSpan}
      className={bare ? className : `${look.th.replace('text-left', `text-${align}`)} ${className}`}
      layoutClassName={`items-center gap-1 ${JUSTIFY[align]}`}
      buttonClassName={`font-semibold${hangMarks ? ' relative' : ''}`}
    />
  )
}
