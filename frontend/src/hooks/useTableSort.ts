import { useState } from 'react'
import type { SortDirection } from '../kit/SortableColumnHeader'
import { sortRows, type SortDir, type SortValue } from '../utils/tableSort'

/** The part of `useTableSort` a sortable header takes: `{...sort.head('enrolled')}`. */
export interface SortHeads<K extends string> {
  readonly head: (field: K) => {
    readonly direction: SortDirection | null
    /** Which way the first click on it goes. */
    readonly firstSort: SortDirection
    readonly onSort: () => void
  }
}

/**
 * Click-to-sort state for an Analytics table (#3207 PR 10, ruling #60): a click flips up and down, the
 * first click on a number column goes high to low and on a text column A to Z, and there is no third
 * "unsorted" step. Until the first click the table keeps its natural order and the `leadField` header
 * shows the default arrow.
 */
export function useTableSort<K extends string>(
  leadField: K,
  /** The columns whose first click goes up: text, A to Z, and a change ranked from the most behind. */
  risingFields: readonly K[] = [leadField],
  /** Which way the natural order runs along the lead column (a list ranked by count runs high to low). */
  leadDirection: SortDirection = 'ascending'
) {
  const [state, setState] = useState<{ field: K; dir: SortDir } | null>(null)

  const toggle = (field: K) =>
    setState((prev) =>
      prev?.field === field
        ? { field, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { field, dir: risingFields.includes(field) ? 'asc' : 'desc' }
    )

  const direction = (field: K): SortDirection | null => {
    if (state === null) return field === leadField ? leadDirection : null
    if (state.field !== field) return null
    return state.dir === 'asc' ? 'ascending' : 'descending'
  }

  /** What a column's sortable header needs, to spread on it. */
  const head: SortHeads<K>['head'] = (field) => ({
    direction: direction(field),
    firstSort: risingFields.includes(field) ? 'ascending' : 'descending',
    onSort: () => toggle(field),
  })

  /** The rows in the chosen order; `value` reads the active column off a row. */
  const apply = <T>(rows: readonly T[], value: (row: T, field: K) => SortValue): T[] =>
    state === null ? [...rows] : sortRows(rows, (row) => value(row, state.field), state.dir)

  return { toggle, direction, head, apply, active: state }
}
