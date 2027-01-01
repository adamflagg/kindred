/**
 * Merging a house into one card, or splitting it back into rooms.
 *
 * ## Why this is not `useLodgingPlacement` with a different body
 *
 * A placement is read-only on the mirror because the mirror IS CampMinder's
 * truth and a sync would overwrite a draft write. A draw level has no such
 * truth to protect: no sync ever writes `lodging_slot_merges`, so `scenario:
 * ''` is a legitimate write here — the weekend-level row, seen on the mirror
 * and inherited by every scenario that has not overridden it locally (see the
 * `SlotMergeRequest` doc in `types.gen.ts`). Gating this write on having a
 * scenario selected, the way placement does, would reintroduce a dimension
 * this hook does not need — the same mistake `useUnitAvailability` already
 * exists to avoid, and for the same underlying reason: 1500000135 established
 * that nothing here is CampMinder-sourced.
 *
 * `sessionCmId > 0` is the only refusal left, because the schema declares
 * `session_cm_id` `gt=0` regardless of which scenario (if any) is selected.
 *
 * ## What it shares
 *
 * The invalidation is BY PREFIX, for the reason `useUnitAvailability`
 * documents: the roster key carries a scenario (#1967), so invalidating only
 * the visible key leaves every other draft of the weekend drawing the house at
 * the old level. `invalidateLodgingRegistryQueries` already invalidates
 * `['weekend-roster']`, `['weekend-summary']` and `['weekend-sessions']` as
 * prefixes.
 *
 * And there is no optimistic CACHE layer, because patching the cache
 * optimistically would have to patch every cached scenario of the weekend.
 * That refusal stands. What DOES exist since kindred#2537 is a VIEW overlay
 * in `LodgingBoard` (`drawOverrides`): the board adjusts what it draws in
 * the same commit as the gesture — the owner ruled the morph must play at
 * the click, not after the write round-trip — while every cached scenario
 * stays untouched and this hook still only writes and invalidates. The
 * overlay reconciles against the refetched payload and reverts on a
 * refused write; none of that lives here.
 */
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import toast from '../kit/toast'

import { setSlotMerge } from '../services/lodgingApi'
import { invalidateLodgingRegistryQueries } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

export interface UseUnitMergeOptions {
  year: number
  /** The weekend. `0` is "no weekend selected" and refuses to write. */
  sessionCmId: number
  /**
   * `''` is the CampMinder mirror — sent through, not refused. A draw level
   * is never CampMinder-sourced, so unlike a placement the mirror is a
   * legitimate write target; `''` becomes the weekend-level row.
   */
  scenario: string
}

export function useUnitMerge({ year, sessionCmId, scenario }: UseUnitMergeOptions) {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()

  // The board it belongs to: see `useLodgingPlacement`.
  const mutationKey = ['unit-merge', year, sessionCmId, scenario]

  const mutation = useMutation({
    mutationKey,
    mutationFn: async (vars: { unitId: string; unitName: string; combined: boolean }) =>
      setSlotMerge(fetchWithAuth, {
        year,
        session_cm_id: sessionCmId,
        scenario,
        unit_id: vars.unitId,
        combined: vars.combined,
      }),
    onError: (error: unknown, vars) => {
      toast.error(
        `Could not ${vars.combined ? 'merge' : 'split'} ${vars.unitName}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`
      )
    },
    // After a failure too, as the placement hook does: a save whose answer was lost may have landed.
    onSettled: () => {
      invalidateLodgingRegistryQueries(queryClient)
    },
  })

  const { mutateAsync } = mutation

  const setCombined = useCallback(
    async (unitId: string, unitName: string, combined: boolean) => {
      // ONE condition, not three, and not `scenario === ''` — see the file
      // doc. `sessionCmId > 0` stays because the schema declares
      // `session_cm_id` `gt=0`, and the board defaults it to 0 for the tests
      // that do not exercise writes.
      if (sessionCmId <= 0) return
      await mutateAsync({ unitId, unitName, combined })
    },
    // `mutateAsync`, NOT `mutation` — the whole result object is a new
    // identity on every render, which made `setCombined` unstable, and with it
    // the board's `onSplit`/`onMerge`. That is a prop change on every unit
    // card on EVERY board render, defeating their `memo` on renders where
    // nothing about them changed. (Drag start itself legitimately re-renders
    // every card — `draggingParty` is a real prop change there; the bug's cost
    // was every OTHER render paying the same price.) Both sibling hooks —
    // `useUnitAvailability` and `useLodgingPlacement` — already depend on
    // `mutateAsync`; this one was the outlier.
    [mutateAsync, sessionCmId]
  )

  // From the cache, not `mutation`: that one lets go of a running save when staff open another board, and does not
  // take it back when they return.
  const pending = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: (save) => (save.state.variables as { unitId: string }).unitId,
  })

  return {
    setCombined,
    /** The unit whose write is in flight, so its card can disable itself. */
    pendingUnitId: pending.at(-1) ?? null,
  }
}
