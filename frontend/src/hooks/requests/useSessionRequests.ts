import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import { WAITLIST, makeBook, type Book, type Person } from '../../components/requests/model'
import { useAuth } from '../../contexts/AuthContext'
import { pb } from '../../lib/pocketbase'
import { fetchLastYearHistory } from '../../providers/camperHistoryRead'
import type { BunkRequestsResponse, PersonsResponse } from '../../types/pocketbase-types'
import { RUNNING_FILTER } from '../../utils/cancelled'
import { queryKeys } from '../../utils/queryKeys'
import { liveRequestsFilter } from '../session/pendingRequests'
import { useSessionCamperPersons } from '../useSessionCamperPersons'

const CHUNK = 50
/** One read for each 50 ids: PocketBase limits how long a filter may be. */
async function inChunks<T>(
  ids: readonly number[],
  read: (chunk: readonly number[]) => Promise<T[]>
) {
  const reads: Array<Promise<T[]>> = []
  for (let i = 0; i < ids.length; i += CHUNK) reads.push(read(ids.slice(i, i + CHUNK)))
  return (await Promise.all(reads)).flat()
}
const oneOf = (field: string, ids: readonly number[]) =>
  `(${ids.map((id) => `${field} = ${String(id)}`).join(' || ')})`

interface PlacedAttendee {
  person_id: number
  status?: string
  expand?: { session?: { cm_id: number; name: string } }
}

/**
 * Everything the Requests page shows of one session: every live request, pending, approved and declined, and who the
 * campers are. The page filters on its own, so its numbers and its lists come from one read.
 */
export function useSessionRequests({
  sessionId,
  relatedSessionIds,
  year,
  sessionName,
  seedPersons,
}: {
  sessionId: number
  relatedSessionIds: readonly number[]
  year: number
  sessionName: string
  seedPersons: readonly PersonsResponse[] | undefined
}) {
  const { user, isLoading: isAuthLoading } = useAuth()
  const ready = !isAuthLoading && !!user
  // By what is in it: the board hands over a new list on every render.
  const idsKey = [sessionId, ...relatedSessionIds].join(',')
  const sessionIds = useMemo(() => idsKey.split(',').map(Number), [idsKey])

  const list = useQuery({
    queryKey: queryKeys.sessionRequests(sessionIds, year),
    queryFn: () =>
      pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
        filter: liveRequestsFilter(sessionIds, year),
      }),
    staleTime: 30000,
    enabled: ready,
  })
  const requests = list.data

  // Gender, school and who is in an all-gender cabin: what a name is matched with.
  const campers = useSessionCamperPersons(sessionId, year, { enabled: ready })
  const here = useMemo(
    () => campers.data && new Map(campers.data.map((p) => [p.cm_id, p])),
    [campers.data]
  )

  // Names of those the board did not hand over: a friend in another session, one who left.
  const seed = useMemo(() => new Map((seedPersons ?? []).map((p) => [p.cm_id, p])), [seedPersons])
  const unnamed = useMemo(() => {
    const ids = new Set((requests ?? []).flatMap((r) => [r.requester_id, r.requestee_id]))
    return [...ids].filter((id) => id > 0 && !seed.has(id)).toSorted((a, b) => a - b)
  }, [requests, seed])
  const names = useQuery({
    queryKey: ['persons-for-requests', unnamed.join(','), year],
    queryFn: () =>
      inChunks(unnamed, (ids) =>
        pb.collection<PersonsResponse>('persons').getFullList({
          filter: `${oneOf('cm_id', ids)} && year = ${String(year)}`,
        })
      ),
    enabled: ready && unnamed.length > 0,
  })

  const elsewhere = useMemo(() => {
    const ids = (requests ?? [])
      .filter(
        (r) => r.status === 'pending' && r.requestee_id > 0 && here && !here.has(r.requestee_id)
      )
      .map((r) => r.requestee_id)
    return [...new Set(ids)].toSorted((a, b) => a - b)
  }, [requests, here])
  const placed = useQuery({
    queryKey: queryKeys.friendPlaces(sessionIds, year, elsewhere),
    queryFn: () =>
      inChunks(elsewhere, (ids) =>
        pb.collection('attendees').getFullList<PlacedAttendee>({
          filter: `${oneOf('person_id', ids)} && year = ${String(year)} && retired_at = "" && (status = "enrolled" || status = "waitlisted") && session.${RUNNING_FILTER}`,
          expand: 'session',
        })
      ),
    enabled: ready && elsewhere.length > 0,
  })
  const places = useMemo(() => {
    const found = new Map<number, string>()
    if (!placed.data) return found
    for (const id of elsewhere) {
      const own = placed.data.filter((a) => a.person_id === id)
      const waits = own.some(
        (a) => a.status === 'waitlisted' && sessionIds.includes(a.expand?.session?.cm_id ?? 0)
      )
      const enrolled = own.find((a) => a.status === 'enrolled')?.expand?.session?.name
      found.set(id, waits ? WAITLIST : (enrolled ?? ''))
    }
    return found
  }, [placed.data, elsewhere, sessionIds])

  // Only a hint beside a name ("same cabin last summer"): when it can't be read the hint is not there.
  const camperIds = useMemo(() => [...(here?.keys() ?? [])].toSorted((a, b) => a - b), [here])
  const history = useQuery({
    queryKey: queryKeys.lastYearCabins(sessionId, year, camperIds),
    queryFn: () => fetchLastYearHistory(pb, camperIds, year),
    enabled: ready && camperIds.length > 0,
  })
  const cabins = useMemo(
    () =>
      new Map(
        Object.entries(history.data ?? {}).flatMap(([id, last]) =>
          last ? [[Number(id), `${last.sessionName}|${last.bunkName}`] as const] : []
        )
      ),
    [history.data]
  )

  const book: Book = useMemo(() => {
    const people = new Map<number, Person>(seed)
    for (const p of names.data ?? []) people.set(p.cm_id, p)
    for (const [id, p] of here ?? []) people.set(id, p)
    return makeBook({
      requests: requests ?? [],
      people,
      here,
      places,
      cabins,
      session: sessionName,
      sessionId,
    })
  }, [requests, seed, names.data, here, places, cabins, sessionName, sessionId])

  return {
    book,
    list,
    campers,
    names,
    // As in CamperRequestSummary: it stays failed until the names are read, also while they are asked for again.
    namesFailed: names.isFetched && names.data === undefined,
    placed,
    placesFailed: placed.isFetched && placed.data === undefined,
  }
}
