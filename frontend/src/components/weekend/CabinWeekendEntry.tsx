/**
 * The cabin-weekend chip's stats-bar entry point — Home 1 (kindred#2648 UI
 * half). Owns the modal's open state, exactly as `PushWriteInsEntry` owns
 * `PushWriteInsModal`'s: rendered through `WeekendStatsBar`'s inline chip
 * slot (Q1, decided 2026-08-31 — inline in the stats bar, not the trailing
 * slot the push/compare buttons use).
 *
 * Hidden for a user without `bunking.manage`, who may neither read the queue
 * nor confirm a row: the collection's own rules refuse both.
 */
import { useState } from 'react'

import { useSessionAttributionQueue } from '../../hooks/useSessionAttributionQueue'
import type { RosterPartyRow } from '../../types/lodging'
import { CabinWeekendChip } from './CabinWeekendChip'
import { CabinWeekendModal } from './CabinWeekendModal'

export interface CabinWeekendEntryProps {
  /** `0` is "no weekend selected" and hides the entry. */
  sessionCmId: number
  weekendLabel: string
  canManage: boolean
  /**
   * Threaded straight through to `CabinWeekendModal` (kindred#2650) — this
   * chip holds no roster of its own, `WeekendRosterPage` does. See that
   * modal's own doc for why.
   */
  parties?: RosterPartyRow[]
  /** Threaded straight through to `CabinWeekendModal`. */
  onOpenFamily?: ((party: RosterPartyRow) => void) | undefined
}

export function CabinWeekendEntry({ canManage, ...entry }: CabinWeekendEntryProps) {
  // Before any hook: the queue is a list of cabin names families typed, which the server refuses
  // without `bunking.manage` (owner ruling 307, 2026-12-28), so nobody else may ask for it.
  if (!canManage || entry.sessionCmId <= 0) return null
  return <ShownEntry {...entry} />
}

function ShownEntry({
  sessionCmId,
  weekendLabel,
  parties = [],
  onOpenFamily,
}: Omit<CabinWeekendEntryProps, 'canManage'>) {
  const [open, setOpen] = useState(false)
  // ⚠️ `evidence: false` IS LOAD-BEARING. The §12.8 occupancy evidence is deliberately uncached and
  // refetches on window focus; this entry is mounted on the board for the whole session and draws a
  // COUNT, not a verdict. Left on, it would re-read every candidate weekend's board on each alt-tab
  // back for a value nothing here renders.
  const { data } = useSessionAttributionQueue({ evidence: false })

  const count = (data ?? []).filter(
    (i) => !i.isStale && i.candidates.some((c) => c.sessionCmId === sessionCmId)
  ).length

  return (
    <>
      <CabinWeekendChip
        count={count}
        onClick={() => {
          setOpen(true)
        }}
      />
      <CabinWeekendModal
        isOpen={open}
        onClose={() => {
          setOpen(false)
        }}
        weekendCmId={sessionCmId}
        weekendLabel={weekendLabel}
        parties={parties}
        onOpenFamily={onOpenFamily}
      />
    </>
  )
}
