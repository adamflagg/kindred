import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'

import { weekendMoveScope } from '../components/weekend/dragPlacement'
import { applySwap } from '../components/weekend/spaceSwap'
import toast from '../kit/toast'
import { BatchMoveError, moveFailureMessage } from '../services/batchMove'
import { swapSpaces } from '../services/lodgingApi'
import type { LodgingUnitRow, WeekendRoster } from '../types/lodging'
import { invalidateLodgingRegistryQueries, queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

export interface UseSpaceSwapOptions {
  year: number
  sessionCmId: number
  /** Swapping writes a draft, so there is no swap on the CampMinder board. */
  scenario: string
}

export interface SpaceSwapIntent {
  source: LodgingUnitRow
  target: LodgingUnitRow
  /** Said once it is saved: "3 guests moved". */
  movedText: string
}

export interface UseSpaceSwapReturn {
  /** Resolves when the swap is saved or refused; the toast has already said which. */
  swap: (intent: SpaceSwapIntent) => Promise<void>
}

/** Everyone in two weekend spaces trades places: drawn at once, saved in one request, undone if it is refused. */
export function useSpaceSwap({
  year,
  sessionCmId,
  scenario,
}: UseSpaceSwapOptions): UseSpaceSwapReturn {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  const rosterKey = queryKeys.weekendRoster(year, sessionCmId, scenario)

  const { mutateAsync } = useMutation({
    // The board it belongs to: see `useLodgingPlacement`.
    mutationKey: ['space-swap', year, sessionCmId, scenario],
    scope: weekendMoveScope(scenario),
    mutationFn: ({ source, target }: SpaceSwapIntent) =>
      swapSpaces(fetchWithAuth, {
        year,
        sessionCmId,
        scenario,
        unitId: source.unit_id,
        withUnitId: target.unit_id,
      }),
    onMutate: async ({ source, target }) => {
      await queryClient.cancelQueries({ queryKey: rosterKey })
      const before = queryClient.getQueryData<WeekendRoster>(rosterKey)
      queryClient.setQueryData<WeekendRoster>(rosterKey, (current) =>
        current === undefined ? current : applySwap(current, source.code, target.code)
      )
      // Read back: the cache may store its own copy of what it was given.
      return { before, drawn: queryClient.getQueryData<WeekendRoster>(rosterKey) }
    },
    onSuccess: (_saved, { movedText }) => {
      toast.success(movedText)
    },
    onError: (error, _intent, context) => {
      // Only while the board still shows this swap: a newer drag or a refetch is not this one's to undo.
      if (context && queryClient.getQueryData(rosterKey) === context.drawn) {
        queryClient.setQueryData(rosterKey, context.before)
      }
      const refused = error instanceof BatchMoveError && error.status === 409
      toast.error(refused ? error.message : moveFailureMessage('Swap', error))
    },
    onSettled: () => {
      // Placements and write-ins both moved. Not `invalidateJotformQueries` as well: it repeats the roster, and the
      // second invalidation cancels the first one's fetch and starts it again.
      invalidateLodgingRegistryQueries(queryClient)
      void queryClient.invalidateQueries({ queryKey: queryKeys.scenarioComparePrefix() })
    },
  })

  const swap = useCallback(
    async (intent: SpaceSwapIntent) => {
      if (scenario === '') throw new Error('Select a scenario before swapping spaces.')
      await mutateAsync(intent).catch(() => undefined)
    },
    [mutateAsync, scenario]
  )

  return { swap }
}
