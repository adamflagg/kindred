/**
 * The Jotform queue as it sits in the query cache, and how a write moves a filing through it. Shared by
 * the submission actions (`useJotformAdmin`) and the board's write-in (`useUnitAvailability`), which
 * makes a write-in from a filing.
 */
import type { QueryClient } from '@tanstack/react-query'

import type { JotformQueue, JotformQueueEntry } from '../types/jotform'

export type JotformAction =
  | { kind: 'link'; submissionId: string; personCmId: number }
  | { kind: 'ignore' | 'unlink'; submissionId: string }
  | { kind: 'write_in'; submissionId: string; unitId: string; occupantName: string }

const LISTS = ['unmatched', 'resolved', 'cancelled', 'write_ins'] as const

/**
 * The queue as it will read once `action` lands on `submissionIds`: each
 * filing leaves whichever list holds it and joins the one the action puts it
 * in, as the server's next read will (kindred#2839 follow-up). A read that
 * does not hold the filing -- another weekend's -- comes back unchanged.
 * Suggestions and pre-selections are left for the refetch to fill in.
 */
export function queueAfterAction(
  queue: JotformQueue,
  action: JotformAction,
  submissionIds: readonly string[]
): JotformQueue {
  const moving = new Set(submissionIds)
  const found: JotformQueueEntry[] = []
  const next: JotformQueue = { ...queue }
  for (const list of LISTS) {
    const rows = queue[list] ?? []
    if (!rows.some((row) => moving.has(row.submission_id))) continue
    next[list] = rows.filter((row) => {
      if (!moving.has(row.submission_id)) return true
      found.push(row)
      return false
    })
  }
  if (found.length === 0) return queue
  const cleared = {
    person_cm_id: 0,
    guest_name: '',
    registration_status: '',
    write_in_name: '',
    write_in_unit: '',
    write_in_placed: null,
    suggestions: [],
    write_in_suggestion: '',
  }
  let list: (typeof LISTS)[number]
  let moved: (row: JotformQueueEntry) => JotformQueueEntry
  if (action.kind === 'link') {
    const guest = (queue.guests ?? []).find((g) => g.person_cm_id === action.personCmId)
    list = 'resolved'
    moved = (row) => ({
      ...row,
      ...cleared,
      match_status: 'staff',
      person_cm_id: action.personCmId,
      guest_name: guest?.display_name ?? '',
    })
  } else if (action.kind === 'ignore') {
    list = 'resolved'
    moved = (row) => ({ ...row, ...cleared, match_status: 'ignored' })
  } else if (action.kind === 'write_in') {
    const option = (queue.write_in_options ?? []).find(
      (o) => o.unit_id === action.unitId && o.occupant_name === action.occupantName
    )
    list = 'write_ins'
    moved = (row) => ({
      ...row,
      ...cleared,
      match_status: 'write_in',
      write_in_name: action.occupantName,
      write_in_unit: option?.unit_name ?? '',
      // Placed in a scope whose own write-ins hold it -- the link stamps every
      // copy -- and not in a cached scenario without it; the year-wide read
      // views no scenario.
      write_in_placed: queue.session_cm_id != null ? option !== undefined : null,
    })
  } else {
    list = 'unmatched'
    moved = (row) => ({
      ...row,
      ...cleared,
      match_status: 'unmatched',
      name_tiers: row.name_tiers ?? [],
    })
  }
  next[list] = [...(next[list] ?? []), ...found.map(moved)]
  return next
}

/** Every staff action on a filing, so one can tell whether another is in flight. */
export const JOTFORM_ACTION = ['jotform', 'submission-action'] as const

/** Every cached queue: each scenario's Requests tab, and the year's queue. */
export const QUEUE_READS = {
  predicate: (query: { queryKey: readonly unknown[] }) =>
    query.queryKey[0] === 'jotform' &&
    (query.queryKey[1] === 'queue' || query.queryKey[1] === 'weekend-queue'),
}

/** Is a staff action still in flight? Its own settle refetches the queue, and a read before then undoes it. */
export function jotformActionInFlight(queryClient: QueryClient): boolean {
  return queryClient.isMutating({ mutationKey: JOTFORM_ACTION }) > 0
}

/**
 * A write-in just made from a filing, moved in every cached queue as the link action moves one. The
 * board it was written to (`scenario`, `''` for the live one) gains it as a choice too, which is what
 * makes the filing read as placed there and nowhere else.
 */
export function moveFilingToNewWriteIn(
  queryClient: QueryClient,
  made: {
    /** The filing it was made from, then the same filer's others the server linked with it. */
    submissionIds: readonly [string, ...string[]]
    sessionCmId: number
    scenario: string
    unitId: string
    unitName: string
    occupantName: string
  }
): void {
  const { submissionIds, sessionCmId, scenario, unitId, unitName, occupantName } = made
  const option = {
    option_id: `${unitId}/${occupantName}`,
    session_cm_id: sessionCmId,
    unit_id: unitId,
    unit_name: unitName,
    occupant_name: occupantName,
  }
  for (const [key, queue] of queryClient.getQueriesData<JotformQueue>(QUEUE_READS)) {
    if (queue === undefined) continue
    const options = queue.write_in_options ?? []
    const isThere = options.some((o) => o.unit_id === unitId && o.occupant_name === occupantName)
    const onThisBoard = queue.session_cm_id === sessionCmId && key.at(-1) === scenario
    queryClient.setQueryData(
      key,
      queueAfterAction(
        onThisBoard && !isThere ? { ...queue, write_in_options: [...options, option] } : queue,
        { kind: 'write_in', submissionId: submissionIds[0], unitId, occupantName },
        submissionIds
      )
    )
  }
}
