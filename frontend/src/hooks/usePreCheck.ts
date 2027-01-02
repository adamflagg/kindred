import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { pb } from '../lib/pocketbase'
import { solverService } from '../services/solver'
import type { OpposedPair, PairLeft, PreCheckCacheValue } from '../services/solver'
import { declinedSides, type PairAnswer } from '../components/preCheck/opposedWords'
import { checkFailureWords } from '../utils/checkFailure'
import { invalidateRequestQueries, queryKeys } from '../utils/queryKeys'
import { toast } from '../kit/toast'

/** A pair staff answered in this window. It keeps its place until the window is opened anew. */
export interface SettledPair {
  pair: OpposedPair
  answer: PairAnswer
  /** Its place in the list as shown. */
  at: number
}

/** What the window can do about its pairs. */
export interface PreCheckActions {
  year: number
  settled: SettledPair[]
  /** The pairs left as they are in this window, by `pairKey`. Who left any other one stands on the pair. */
  leftHere: string[]
  /** The pairs whose answer or Undo is being saved. */
  savingKey: string | null
  settle: (pair: OpposedPair, answer: PairAnswer) => void
  undo: (settled: SettledPair) => void
  recheck: () => void
  /** A request was saved in the window with all requests: read again, and forget an answer that used it. */
  savedElsewhere: (requestId: string) => void
  /** Why the last read again failed; the answer on screen is then the older one. */
  recheckFailed: string | null
}

/** Two campers, whatever their requests are called: a request's id changes when its answer is read again. */
export function pairKey(pair: OpposedPair): string {
  return pair.campers
    .map((camper) => camper.cm_id)
    .sort((a, b) => a - b)
    .join('-')
}

interface ShownPair {
  pair: OpposedPair
  done?: SettledPair
}

/** The list as shown: the pairs of the answer, one left as it is being done, with each settled one where it stood. */
export function pairsShown(pairs: OpposedPair[], settled: SettledPair[]): ShownPair[] {
  const rows: ShownPair[] = pairs.map((pair, at) =>
    pair.left ? { pair, done: { pair, answer: 'left', at } } : { pair }
  )
  for (const done of [...settled].sort((a, b) => a.at - b.at))
    rows.splice(done.at, 0, { pair: done.pair, done })
  return rows
}

interface Board {
  sessionCmId: number
  year: number
  scenarioId: string | null
  lockedBunkCmIds: number[]
  onFailed: (words: string | null) => void
}

interface Answer {
  results: PreCheckCacheValue
  settled: SettledPair[]
  leftHere: string[]
}

function withPairs(results: PreCheckCacheValue, pairs: OpposedPair[]): PreCheckCacheValue {
  return { ...results, opposed_requests: { ages: results.opposed_requests?.ages ?? [], pairs } }
}

/** Pre-Check's answer for the board on screen, with what staff settled in it since. */
export function usePreCheck({ sessionCmId, year, scenarioId, lockedBunkCmIds, onFailed }: Board) {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  const [isChecking, setIsChecking] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [recheckFailed, setRecheckFailed] = useState<string | null>(null)
  // Only the newest read counts: an older one may have left before a request was declined.
  const newest = useRef(0)
  const isOpen = useRef(false)
  const saves = useRef(0)

  const read = async (): Promise<PreCheckCacheValue | null> => {
    const mine = ++newest.current
    try {
      let results: PreCheckCacheValue
      let before: number
      do {
        before = saves.current
        results = await solverService.preValidateRequests(sessionCmId, year, fetchWithAuth, {
          scenarioId,
          lockedBunkCmIds,
        })
        if (mine !== newest.current) return null
        // A save that ended meanwhile, after its own window was closed, may be missing from this one.
      } while (before !== saves.current)
      // Publish to the shared React Query cache so the post-check modal and
      // SolverDebugPage serve from the same source — see #1441 / #1442 part 2.
      queryClient.setQueryData<PreCheckCacheValue>(queryKeys.preCheck(sessionCmId, year), results)
      return results
    } catch (err) {
      if (mine !== newest.current) return null
      throw err
    }
  }

  const check = async () => {
    setIsChecking(true)
    onFailed(null)
    try {
      const results = await read()
      if (results) {
        setRecheckFailed(null)
        isOpen.current = true
        setAnswer({ results, settled: [], leftHere: [] })
      }
    } catch (err) {
      console.error('Pre-validation failed:', err)
      onFailed(checkFailureWords('Pre-Check', year, err))
    } finally {
      setIsChecking(false)
    }
  }

  /** The same board once more, behind the open window. */
  const recheck = async () => {
    // A save can end after the window was closed. Its read would push out that of a new click on the button.
    if (!isOpen.current) return
    try {
      const results = await read()
      if (!results) return
      const live = new Set((results.opposed_requests?.pairs ?? []).map(pairKey))
      setRecheckFailed(null)
      setAnswer((shown) => ({
        results,
        // One that is still there, or there again, waits for an answer.
        settled: (shown?.settled ?? []).filter(({ pair }) => !live.has(pairKey(pair))),
        leftHere: shown?.leftHere ?? [],
      }))
    } catch (err) {
      console.error('Pre-validation failed:', err)
      setRecheckFailed(checkFailureWords('Pre-Check', year, err))
    }
  }

  const savedElsewhere = (requestId: string) => {
    saves.current++
    setAnswer(
      (shown) =>
        shown && {
          ...shown,
          settled: shown.settled.filter(
            ({ pair }) => !pair.sides.some((side) => side.request_id === requestId)
          ),
        }
    )
    void recheck()
  }

  const save = useMutation({
    mutationFn: async ({
      pair,
      answer: kept,
      undo,
    }: SettledPair & { undo: boolean }): Promise<(PairLeft & { is_yours: boolean }) | null> => {
      if (kept === 'left') {
        const key = { sessionCmId, year, campers: pair.campers.map((camper) => camper.cm_id) }
        if (!undo) return solverService.leavePair({ ...key, said: pair.said }, fetchWithAuth)
        await solverService.undoLeavePair(key, fetchWithAuth)
        return null
      }
      // All of the pair's requests or none.
      const batch = pb.createBatch()
      for (const side of declinedSides(pair, kept)) {
        // The writes of Approve and Decline (AllCamperRequestsModal): staff's own decision, with no reason of the
        // job's. Undo puts back the mark the request had.
        batch
          .collection('bunk_requests')
          .update(
            side.request_id,
            undo
              ? { status: 'resolved', staff_touched: side.staff_touched }
              : { status: 'declined', staff_touched: true }
          )
      }
      await batch.send()
      return null
    },
    onSuccess: (left, { undo, ...done }) => {
      const key = pairKey(done.pair)
      setAnswer((shown) => {
        if (!shown) return shown
        const pairs = shown.results.opposed_requests?.pairs ?? []
        if (done.answer === 'left')
          return {
            ...shown,
            results: withPairs(
              shown.results,
              pairs.map((pair) => (pairKey(pair) === key ? { ...pair, left } : pair))
            ),
            leftHere: [
              ...shown.leftHere.filter((one) => one !== key),
              ...(left?.is_yours ? [key] : []),
            ],
          }
        const others = pairs.filter((pair) => pairKey(pair) !== key)
        const settled = shown.settled.filter(({ pair }) => pairKey(pair) !== key)
        if (!undo)
          return {
            ...shown,
            results: withPairs(shown.results, others),
            settled: [...settled, done],
          }
        const back = pairsShown(others, [...settled, done])
          .filter((row) => !row.done || row.done === done || row.pair.left)
          .map((row) => row.pair)
        return { ...shown, results: withPairs(shown.results, back), settled }
      })
    },
    onError: (error, { undo, answer: kept }) => {
      console.error('Failed to settle a pair:', error)
      // No answer at all (the SDK's status 0, fetch's TypeError): it may still have been saved. The read below tells.
      const unanswered = (error as { status?: unknown }).status === 0 || error instanceof TypeError
      toast.error(
        unanswered
          ? 'Lost the connection while saving. Check the pair before trying again.'
          : undo
            ? 'Failed to undo'
            : kept === 'left'
              ? 'Failed to save'
              : 'Failed to update the requests'
      )
    },
    onSettled: () => {
      saves.current++
      invalidateRequestQueries(queryClient)
      void recheck()
    },
  })

  return {
    isChecking,
    results: answer?.results ?? null,
    check,
    close: () => {
      isOpen.current = false
      newest.current++ // a read still on its way belongs to the closed window
      setAnswer(null)
    },
    actions: {
      year,
      settled: answer?.settled ?? [],
      leftHere: answer?.leftHere ?? [],
      savingKey: save.isPending ? pairKey(save.variables.pair) : null,
      settle: (pair, kept) => {
        const waiting = answer?.results.opposed_requests?.pairs ?? []
        const at = pairsShown(waiting, answer?.settled ?? []).findIndex((row) => row.pair === pair)
        save.mutate({ pair, answer: kept, at, undo: false })
      },
      undo: (settled) => save.mutate({ ...settled, undo: true }),
      recheck: () => void recheck(),
      savedElsewhere,
      recheckFailed,
    } satisfies PreCheckActions,
  }
}
