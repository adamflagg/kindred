/** The undo of one saved lineage edit: its row changes turned round, in the order they were made. */
import type { LineageRowOp } from '../../types/api-generated'

/** A stored link row with its version, as the save's reply has it (`RowImage`, pocketbase/lineage/edit.go). */
export type RowImage = Omit<LineageRowOp, 'op' | 'expect'> & { readonly updated: string }

/** One row before and after a save; null means there is no row. */
export interface RowChange {
  readonly year: number
  readonly session_cm_id: number
  readonly before: RowImage | null
  readonly after: RowImage | null
}

/** Each expects the version its save wrote, so a row someone has changed since is left alone. */
export function undoRows(changes: readonly RowChange[]): LineageRowOp[] {
  return changes.flatMap(({ before, after }): LineageRowOp[] => {
    const back = before ?? after
    if (!back) return []
    return [
      {
        op: before ? 'upsert' : 'delete',
        year: back.year,
        session_cm_id: back.session_cm_id,
        lineage_key: back.lineage_key,
        role: back.role,
        lineage_season: back.lineage_season,
        note: back.note,
        reviewed_name: back.reviewed_name,
        expect: after?.updated ?? null,
      },
    ]
  })
}
