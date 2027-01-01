/**
 * Writing one placement, optimistically, inside a scenario.
 *
 * ## Why the optimistic layer is written from scratch
 *
 * The spec names summer's `useCamperMovement` as the exemplar. It is not one:
 * it has no `onMutate` at all, only `onSuccess` invalidation. So this hook is
 * the first optimistic mutation in the tree rather than a copy of an existing
 * pattern, and the rollback contract below is the part worth reading.
 *
 * ## Why it is mandatory rather than a polish item
 *
 * React Query serves the PREVIOUS data while a refetch is in flight, and
 * `LodgingBoard` derives its entire layout from `parties`. An
 * invalidate-only path therefore rubber-bands the dragged card back into the
 * cabin it came from until the roster returns — and `build_roster` issues
 * eleven PocketBase fetches, so that is seconds. `HANDOFF.md:612-613` also
 * requires it in as many words: "A rejected write must roll the card back with
 * a toast… A silent revert is not acceptable."
 *
 * ## Invalidation is not optional either
 *
 * The weekend queries carry the app-default 30 minute staleTime (PR #1965, to
 * match summer). Nothing refreshes on its own. The roster key carries a
 * scenario dimension (#1967), so the write must invalidate THIS scenario's
 * slot — invalidating the mirror's would leave the draft stale for half an
 * hour, which is the kind of failure nobody reports because it looks like the
 * board simply disagreeing.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import toast from '../kit/toast'

import {
  applyPlacement,
  partyGrainBody,
  undoPlacement,
  weekendMoveScope,
  type PlacementIntent,
} from '../components/weekend/dragPlacement'
import { partyKey } from '../components/weekend/partyKey'
import { placeParty, unplaceParty } from '../services/lodgingApi'
import type { RosterPartyRow, WeekendRoster } from '../types/lodging'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

export interface UseLodgingPlacementOptions {
  year: number
  sessionCmId: number
  /** `''` is the CampMinder mirror, where nothing may be written. */
  scenario: string
}

export interface UseLodgingPlacementReturn {
  move: (intent: PlacementIntent) => Promise<void>
  isMoving: boolean
}

/**
 * What `onMutate` hands `onError` to undo an optimistic apply.
 *
 * The saves wait their turn (`weekendMoveScope`) but each drag is drawn at once,
 * so a second drag can apply on top of this one. Hence this family's row only,
 * never the whole roster, and a record of what this mutation actually wrote, so
 * `onError` can check it is still the current value before undoing it.
 */
interface PlacementContext {
  /** The family's row before the drag; undefined when the roster did not hold it. */
  before: RosterPartyRow | undefined
  /** The unit code this mutation optimistically wrote; `''` for an unplace. */
  wroteUnitCode: string
}

export function useLodgingPlacement({
  year,
  sessionCmId,
  scenario,
}: UseLodgingPlacementOptions): UseLodgingPlacementReturn {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  const rosterKey = queryKeys.weekendRoster(year, sessionCmId, scenario)

  // Generics inferred rather than spelled out: writing `<void, …>` for TData
  // trips `no-invalid-void-type`, and React Query already infers TContext from
  // what `onMutate` returns — which is where the rollback value comes from.
  const mutation = useMutation({
    // Names the board this save belongs to. Without it React Query hands a waiting or running save the options of
    // the board on screen now, so it lands in (or refreshes) the plan, weekend or season staff opened since.
    mutationKey: ['lodging-placement', year, sessionCmId, scenario],
    scope: weekendMoveScope(scenario),
    mutationFn: async (intent: PlacementIntent) => {
      const base = {
        year,
        sessionCmId,
        scenario,
        grain: partyGrainBody(intent.party),
      }
      if (intent.kind === 'place') {
        await placeParty(fetchWithAuth, { ...base, unitIds: [intent.unitId] })
        return
      }
      await unplaceParty(fetchWithAuth, base)
    },

    onMutate: async (intent): Promise<PlacementContext> => {
      // Without this an in-flight roster refetch can land AFTER the optimistic
      // write and overwrite it with pre-move data, which looks exactly like
      // the drag silently failing.
      await queryClient.cancelQueries({ queryKey: rosterKey })

      const before = queryClient
        .getQueryData<WeekendRoster>(rosterKey)
        ?.parties?.find((candidate) => partyKey(candidate) === partyKey(intent.party))
      queryClient.setQueryData<WeekendRoster>(rosterKey, (current) =>
        current === undefined ? current : applyPlacement(current, intent)
      )
      return {
        before,
        wroteUnitCode: intent.kind === 'place' ? intent.unitCode : '',
      }
    },

    onError: (error, _intent, context) => {
      // Undo ONLY if this mutation's own optimistic value is still the one on
      // screen. A second drag of the same family can be drawn while this one is
      // in flight, and putting back the row from before BOTH would drop the
      // family into the unplaced queue on its way to a cabin. A card vanishing
      // from a room is a worse lie than a slow one.
      //
      // Superseded means the newer write owns the card now; `onSettled` still
      // refetches, so nothing is left to guess. The toast fires either way —
      // this write failed, and staff have to be told regardless of who owns
      // the card.
      if (context?.before !== undefined) {
        const { before, wroteUnitCode } = context
        const current = queryClient.getQueryData<WeekendRoster>(rosterKey)
        const party = current?.parties?.find(
          (candidate) => partyKey(candidate) === partyKey(before)
        )
        // An absent party means the roster moved under us; trust the refetch
        // rather than resurrecting a snapshot that no longer describes it.
        const stillOurs = party !== undefined && (party.unit_code ?? '') === wroteUnitCode
        if (current !== undefined && stillOurs) {
          // `applyPlacement` is purely functional precisely so this row is the
          // pre-mutation state rather than an alias of the optimistic one.
          queryClient.setQueryData(rosterKey, undoPlacement(current, before))
        }
      }
      toast.error(error.message)
    },

    // On BOTH outcomes. `place_party` recovers from its own unique-index race
    // internally — the loser re-reads and updates, returning 200 — so a
    // failure here is NOT that race. It is a permission, validation or
    // transport failure, any of which can still leave the server changed (the
    // recovery path itself can fail after the create landed). Refetching is
    // what makes the board agree with the server either way.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: rosterKey })
      void queryClient.invalidateQueries({ queryKey: queryKeys.weekendSummary(year) })
    },
  })

  const { mutateAsync } = mutation
  const move = useCallback(
    async (intent: PlacementIntent) => {
      // With no scenario the board is read-only for everyone, mirroring
      // summer's `isProductionMode`. The drop targets are already disabled;
      // this is the belt to that braces, and it refuses BEFORE the optimistic
      // apply so a blocked write cannot leave the mirror's cache edited.
      if (scenario === '') {
        throw new Error('Select a scenario before moving families.')
      }
      await mutateAsync(intent)
    },
    [mutateAsync, scenario]
  )

  return { move, isMoving: mutation.isPending }
}
