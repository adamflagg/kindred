import { useCallback, useEffect, useRef } from 'react'
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'

import { needsAgeAnswer } from '../../components/requestEditableHelpers'
import {
  inWords,
  isAge,
  isKnown,
  isSetAside,
  nameOf,
  SESSION_MOVE_KEY,
  sessionMoveNote,
  statusDay,
  type Book,
  type Req,
} from '../../components/requests/model'
import { toast } from '../../kit/toast'
import { pb } from '../../lib/pocketbase'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import { invalidateRequestQueries } from '../../utils/queryKeys'
import { saveRefusedWords } from '../../utils/requestRepeats'
import { useRepeatCheck } from '../useRepeatCheck'
import { useUndoStack, type UndoEntry } from '../useUndoStack'

export type Updates = Partial<BunkRequestsResponse>

/** How many requesters a partly failed bulk action names before "and N more". */
const MAX_FAILED_NAMES = 5

/** Every save on this page, an Undo too: Undo waits for the one under way. */
const STEP = ['request-step']
/** Tells the server since when it stood like that; never stored (`StatusPutBackKey` in pocketbase/bunk_requests/hooks.go). */
const STATUS_PUT_BACK_KEY = 'status_put_back'

const requests = () => pb.collection<BunkRequestsResponse>('bunk_requests')

/** Puts what a step changed back to how it was. An undo is a staff edit too (`staff_touched`). */
async function putBack(before: Req, changed: ReadonlyArray<keyof Req>): Promise<void> {
  const was = Object.fromEntries(
    // PocketBase clears a number with null; 0 counts as a camper in its unique index.
    changed.map((key) => [key, key === 'requestee_id' ? before.requestee_id || null : before[key]])
  ) as Updates
  const note = sessionMoveNote(before)
  const now = await requests().getOne(before.id)
  const metadata = {
    ...(now.metadata as Record<string, unknown> | null),
    [STATUS_PUT_BACK_KEY]: statusDay(before),
  }
  if (!note) {
    await requests().update(before.id, { ...was, staff_touched: true, metadata })
    return
  }
  // The job's again, as the job left it: staff_touched would stop it from coming back.
  await requests().update(before.id, {
    ...was,
    disposition_reason: before.disposition_reason,
    staff_touched: before.staff_touched,
    metadata: { ...metadata, [SESSION_MOVE_KEY]: note },
  })
}

interface Save {
  before: Req
  updates: Updates
  words: string
}

/** What a step did, for Undo and the messages. */
function stepWords(before: Req, updates: Updates, book: Book): string {
  const after = { ...before, ...updates }
  const who = nameOf(before.requester_id, book)
  if (updates.status === 'declined') return `${inWords(before, book)}, declined`
  if (updates.request_type && updates.status === 'pending') {
    return `${who}: changed to ${updates.request_type === 'not_bunk_with' ? 'apart' : 'together'}`
  }
  if (updates.status === 'pending') return `${inWords(before, book)}, back to pending`
  return `${inWords(after, book)}, approved`
}

/**
 * Everything staff do with a request here. Each step is saved at once and can be undone, ten back. `onStart` is told
 * before the save, so the page can go on to the next question; `onDone` and `onUndone` once the server has answered.
 */
export function useRequestSteps({
  book,
  scope,
  onStart,
  onDone,
  onUndone,
}: {
  book: Book
  /** Whose requests are on screen. */
  scope: string
  onStart: (id: string, updates: Updates) => void
  onDone: (ids: readonly string[], scope: string) => void
  onUndone: (ids: readonly string[]) => void
}) {
  const queryClient = useQueryClient()
  const undo = useUndoStack()
  const steps = useRef(0)
  // What is being looked up or saved, so a key pressed twice does it once.
  const looking = useRef(new Set<string>())
  const saving = useRef(new Set<string>())
  const latest = useRef({ book, scope })
  useEffect(() => {
    latest.current = { book, scope }
  })

  /** The row shows its answer at once; the read that follows brings the rest. */
  const showSaved = useCallback(
    (saved: BunkRequestsResponse) =>
      queryClient.setQueriesData<BunkRequestsResponse[]>(
        { queryKey: ['bunk-requests', 'session'] },
        (rows) => rows?.map((r) => (r.id === saved.id ? { ...r, ...saved } : r))
      ),
    [queryClient]
  )

  const remember = useCallback(
    (words: string, before: readonly Req[], changed: ReadonlyArray<keyof Req>) => {
      steps.current += 1
      undo.push({
        id: `step-${String(steps.current)}`,
        label: words,
        inverse: async () => {
          const { failed } = await saveEach(before, (r) => putBack(r, changed))
          onUndone(before.map((r) => r.id).filter((id) => !failed.includes(id)))
          invalidateRequestQueries(queryClient)
          if (failed.length > 0) throw new Error(`${String(failed.length)} requests not put back`)
        },
      })
    },
    [undo, onUndone, queryClient]
  )

  const { mutate } = useMutation<BunkRequestsResponse, Error, Save & { scope: string }>({
    mutationKey: STEP,
    // GUI-originated write: staff_touched says a person changed this row (kindred#1458).
    mutationFn: ({ before, updates }) =>
      requests().update(before.id, { ...updates, staff_touched: true }),
    onSuccess: (saved, { before, updates, words, scope: savedIn }) => {
      showSaved({ ...before, ...updates, ...saved })
      onDone([before.id], savedIn)
      remember(words, [before], Object.keys(updates) as Array<keyof Req>)
      invalidateRequestQueries(queryClient)
    },
    onError: (error, { words }) => {
      toast.error(saveRefusedWords(error, `Not saved: ${words}`))
    },
    onSettled: (_saved, _error, { before }) => saving.current.delete(before.id),
  })

  const save = useCallback(
    ({ request, updates }: { request: Req; updates: Updates }) => {
      // Looked up first, and staff may have opened another session meanwhile: it is saved, but moves nothing there.
      const here = latest.current.scope === scope
      const then = here ? latest.current.book : book
      const before = then.requests.find((r) => r.id === request.id) ?? request
      saving.current.add(before.id)
      if (here) onStart(before.id, updates)
      mutate({ before, updates, words: stepWords(before, updates, then), scope })
    },
    [mutate, onStart, scope, book]
  )
  const repeat = useRepeatCheck(save, scope)

  const change = async (r: Req, updates: Updates) => {
    if (looking.current.has(r.id) || saving.current.has(r.id)) return
    looking.current.add(r.id)
    try {
      await repeat.update(r, updates)
    } finally {
      looking.current.delete(r.id)
    }
  }

  const bulk = useMutation({
    mutationKey: STEP,
    mutationFn: async ({
      rows,
      updates,
    }: {
      rows: Req[]
      updates: Updates
      scope: string
      book: Book
    }) =>
      saveEach(
        rows.filter(
          (r) =>
            // Set aside, not declined by staff: a Decline changes no field here, but takes the note off. Any other that
            // is so already is passed over, so staff_touched says only what a person changed (kindred#1458).
            isSetAside(r) ||
            (Object.keys(updates) as Array<keyof Req>).some((key) => r[key] !== updates[key])
        ),
        (r) => requests().update(r.id, { ...updates, staff_touched: true })
      ),
    onSuccess: ({ saved, failed }, { rows, updates, scope: savedIn, book: then }) => {
      onDone(
        rows.map((r) => r.id).filter((id) => !failed.includes(id)),
        savedIn
      )
      const undone = rows.filter((r) => saved.includes(r.id))
      if (undone.length > 0) {
        const n = `${String(undone.length)} ${undone.length === 1 ? 'request' : 'requests'}`
        remember(
          `${n} ${updates.status === 'declined' ? 'declined' : 'approved'}`,
          undone,
          Object.keys(updates) as Array<keyof Req>
        )
      }
      // Also when some failed: the others are saved.
      invalidateRequestQueries(queryClient)
      if (failed.length === 0) {
        toast.success('Requests updated')
        return
      }
      const names = failed.map((id) =>
        nameOf(rows.find((r) => r.id === id)?.requester_id ?? 0, then)
      )
      const more = names.length - MAX_FAILED_NAMES
      toast.error(
        `${String(failed.length)} of ${String(saved.length + failed.length)} requests not updated: ` +
          `${names.slice(0, MAX_FAILED_NAMES).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}.`
      )
    },
  })

  const { mutate: putStepBack } = useMutation({
    mutationKey: STEP,
    networkMode: 'always', // without a connection it fails at once, as it says below
    mutationFn: (step: UndoEntry) => step.inverse(),
    onSuccess: (_done, step) => toast.success(`Undone: ${step.label}`),
    onError: (_error, step) => {
      undo.push(step)
      toast.error('Undo failed. Try again.')
    },
  })
  const busy = useIsMutating({ mutationKey: STEP }) > 0
  const takeBack = () => {
    const step = undo.pop()
    if (step) putStepBack(step)
  }

  return {
    change,
    repeat,
    bulk: (rows: Req[], action: 'approve' | 'decline') =>
      bulk.mutate({
        rows,
        updates: { status: action === 'approve' ? 'resolved' : 'declined' },
        scope,
        book,
      }),
    undo: { count: undo.stackSize, last: undo.peek()?.label, busy, run: takeBack },
  }
}

/** Save each request on its own, letting the rest finish when one fails. */
async function saveEach(rows: readonly Req[], save: (r: Req) => Promise<unknown>) {
  const saved: string[] = []
  const failed: string[] = []
  await Promise.all(
    rows.map(async (r) => {
      try {
        await save(r)
        saved.push(r.id)
      } catch (error) {
        console.error('Failed to update request', r.id, error)
        failed.push(r.id)
      }
    })
  )
  return { saved, failed }
}

/** An Approve of several can't ask anything, so one that names nobody, or neither older nor younger, stays as it is. */
export const canApprove = (r: Req) => (isAge(r) ? !needsAgeAnswer(r) : isKnown(r))
