/**
 * Saves one lineage edit: plan, ask when the words say so, save, then refresh everything and offer Undo. `edit` never
 * rejects. Every way it can end says so in a toast, except a "no" to the question.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { editWords, type EditWords } from '../../components/lineage/editWords'
import type { EditRequest } from '../../components/lineage/lineageIndex'
import toast from '../../kit/toast'
import { showUndoToast } from '../../kit/undoToast'
import type { LineagePlanResponse, SessionLineageExplorerResponse } from '../../types/api-generated'
import { invalidateAfterLineageEdit } from '../../utils/queryInvalidation'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'
import {
  BROKE,
  LEFT,
  planWords,
  SAVE_UNCLEAR,
  saveWords,
  STALE_NUMBERS,
  STALE_PAGE,
  UNDO_BUSY,
  UNDO_UNCLEAR,
  undoWords,
} from './failureWords'
import {
  clearServerCache,
  planEdit,
  saveRows,
  type FetchWithAuth,
  type SavedRows,
} from './lineageCalls'
import { editRunning, onEditRunning, oneEdit } from './oneEdit'
import { undoRows } from './undoRows'

/** How long an edit waits for the page to show it. */
const REFRESH_MS = 4000
/** For a failure's words, and a save's warning: longer than most toasts, and nothing else on the page repeats them. */
const FAILURE_MS = 8000

const fail = (words: string) => void toast.error(words, { duration: FAILURE_MS })

interface Question {
  /** One object per question: the confirm keeps its place and its one answer by it. */
  readonly words: EditWords
  readonly confirm: () => void
  readonly cancel: () => void
}

export interface LineageEdit {
  /** It settles when the edit is over, a "no" included. */
  readonly edit: (request: EditRequest) => Promise<void>
  readonly pending: Question | null
  /** From the first request until the edit, or an Undo, is over. */
  readonly saving: boolean
}

/** Waits for a read already asked for to reach the page; false when the page may still show the old links. */
async function refreshed(qc: QueryClient): Promise<boolean> {
  const queryKey = queryKeys.lineageExplorer()
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    qc.refetchQueries({ queryKey, type: 'active' }, { cancelRefetch: false }),
    new Promise<void>((resolve) => (timer = setTimeout(resolve, REFRESH_MS))),
  ])
  clearTimeout(timer)
  const query = qc.getQueryCache().find({ queryKey })
  // Nobody is looking at it after the page was left; it is read again when it opens.
  return !query?.isActive() || !query.state.isInvalidated
}

/** Reads the page again after an edit that did not go through: it may have been behind. */
function reread(qc: QueryClient): Promise<boolean> {
  void qc.invalidateQueries({ queryKey: queryKeys.lineageExplorer() })
  return refreshed(qc)
}

/** The same when the edit may have gone through, so every number may have moved. */
function rereadAll(qc: QueryClient): Promise<boolean> {
  invalidateAfterLineageEdit(qc)
  return refreshed(qc)
}

/** What a finished save adds to its toast, after every number that rests on the links was dropped. */
async function settled(
  qc: QueryClient,
  fetchWithAuth: FetchWithAuth,
  saved: SavedRows
): Promise<string> {
  // The server's answers go first, or the browser would fetch the old ones again.
  const cleared = saved.cache_cleared || (await clearServerCache(fetchWithAuth))
  const fresh = await rereadAll(qc)
  return `${cleared ? '' : ` ${STALE_NUMBERS}`}${fresh ? '' : ` ${STALE_PAGE}`}`
}

/** Works after the page was left too: it needs nothing of it. */
async function undoEdit(
  qc: QueryClient,
  fetchWithAuth: FetchWithAuth,
  request: EditRequest,
  saved: SavedRows
): Promise<void> {
  const end = await saveRows(fetchWithAuth, {
    edit: request.action,
    undo: true,
    subject: { year: request.year, cm_id: request.cm_id },
    revision: saved.revision,
    rows: undoRows(saved.changes),
  })
  if ('saved' in end) {
    const warning = await settled(qc, fetchWithAuth, end.saved)
    const words = `Undone. It is back as it was.${warning}`
    if (warning) toast.success(words, { duration: FAILURE_MS })
    else toast.success(words)
    return
  }
  const fresh = await ('unclear' in end ? rereadAll(qc) : reread(qc))
  const stale = fresh ? '' : ` ${STALE_PAGE}`
  fail(('unclear' in end ? UNDO_UNCLEAR : undoWords(end.refused)) + stale)
}

async function saveEdit(
  qc: QueryClient,
  fetchWithAuth: FetchWithAuth,
  request: EditRequest,
  plan: LineagePlanResponse,
  words: EditWords
): Promise<void> {
  const end = await saveRows(fetchWithAuth, {
    edit: request.action,
    undo: false,
    subject: { year: request.year, cm_id: request.cm_id },
    revision: plan.revision,
    rows: plan.rows,
  })
  if ('saved' in end) {
    const { saved } = end
    const warning = await settled(qc, fetchWithAuth, saved)
    showUndoToast({
      message: words.toast + warning,
      ...(warning && { ms: FAILURE_MS }),
      onUndo: () =>
        void oneEdit(() => undoEdit(qc, fetchWithAuth, request, saved)).then(
          (ran) => !ran && fail(UNDO_BUSY),
          () => fail(BROKE)
        ),
    })
    return
  }
  const fresh = await ('unclear' in end ? rereadAll(qc) : reread(qc))
  if ('refused' in end && end.refused.status === 409) {
    fail(
      fresh
        ? 'Someone else just changed this session; the page has been refreshed.'
        : `Someone else just changed this session. ${STALE_PAGE}`
    )
    return
  }
  fail(('unclear' in end ? SAVE_UNCLEAR : saveWords(end.refused)) + (fresh ? '' : ` ${STALE_PAGE}`))
}

export function useLineageEdit(): LineageEdit {
  const qc = useQueryClient()
  const { fetchWithAuth } = useApiWithAuth()
  const saving = useSyncExternalStore(onEditRunning, editRunning)
  const [pending, setPending] = useState<Question | null>(null)

  const here = useRef(false)
  /** Answers the open question when the page is left. */
  const leave = useRef<(() => void) | null>(null)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      leave.current?.()
    }
  }, [])

  const ask = useCallback(
    (words: EditWords) =>
      new Promise<boolean>((resolve) => {
        const left = () => {
          leave.current = null
          fail(LEFT)
          resolve(false)
        }
        if (!here.current) {
          left()
          return
        }
        const answer = (yes: boolean) => () => {
          leave.current = null
          setPending(null)
          resolve(yes)
        }
        leave.current = left
        setPending({ words, confirm: answer(true), cancel: answer(false) })
      }),
    []
  )

  const edit = useCallback(
    async (request: EditRequest) => {
      const work = async () => {
        const end = await planEdit(fetchWithAuth, request)
        if ('refused' in end) {
          fail(planWords(end.refused))
          // The page offered what the server refuses, so it may be behind.
          if (end.refused.status === 422) await reread(qc)
          return
        }
        const { plan } = end
        const page = qc.getQueryData<SessionLineageExplorerResponse>(queryKeys.lineageExplorer())
        const words = editWords(request, plan, page?.sessions ?? [])
        if (words.nothing) {
          const fresh = await reread(qc)
          toast(words.toast + (fresh ? '' : ` ${STALE_PAGE}`))
          return
        }
        if (words.confirm !== 'none' && !(await ask(words))) return
        await saveEdit(qc, fetchWithAuth, request, plan, words)
      }
      try {
        // A second click while one runs is dropped: the first one reports.
        await oneEdit(work)
      } catch {
        fail(BROKE)
      }
    },
    [ask, fetchWithAuth, qc]
  )

  return { edit, pending, saving }
}
