import type { ReactNode } from 'react'
import { SortableColumnHeader, type SortDirection } from './SortableColumnHeader'
import { TABLE_LOOK } from './tableLooks'

/**
 * A sortable column header for an Analytics table (#3207 PR 10): the shared SortableColumnHeader in the head of the
 * table's own look.
 */
export interface TableSortHeaderProps {
  readonly label: string
  readonly direction: SortDirection | null
  readonly onSort: () => void
  /** Which way a first click sorts; `useTableSort`'s `head` brings it with the other two. */
  readonly firstSort?: SortDirection
  /** Which side the label sits, matching the column's cells; 'center' for a grouped band. */
  readonly align?: 'left' | 'right' | 'center'
  readonly className?: string
  /** Its table's own look, with the choices made there (`inCard`, `roomy`); `figures` unless told. */
  readonly look?: { readonly th: string }
  /** Replaces the default header look, for a matrix with its own cell styling. */
  readonly bare?: boolean
  /** A note's number. */
  readonly labelSuffix?: ReactNode
  readonly title?: string
  readonly colSpan?: number
  readonly rowSpan?: number
}

export function TableSortHeader({
  align = 'right',
  className = '',
  look = TABLE_LOOK.figures,
  bare = false,
  ...header
}: TableSortHeaderProps) {
  return (
    <SortableColumnHeader
      {...header}
      align={align}
      className={bare ? className : `${look.th.replace('text-left', `text-${align}`)} ${className}`}
    />
  )
}
