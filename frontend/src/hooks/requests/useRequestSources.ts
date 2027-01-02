import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import { useAuth } from '../../contexts/AuthContext'
import { pb } from '../../lib/pocketbase'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import { sourcesOf } from '../../components/requests/model'
import { ownSourceField } from '../../utils/ownSourceField'
import { queryKeys } from '../../utils/queryKeys'

interface SourceLink {
  id: string
  original_request: string
  source_field: string
  is_primary?: boolean
  expand?: { original_request?: { content?: string; created?: string } }
}

/** What a family told staff has no answer of its own to link to: its words stand on the request that was typed in. */
const TYPED_IN = 'manual'

/** The answers one joined request came from, each with its own words. */
export function useJoinedAnswers(request: BunkRequestsResponse, joined: boolean) {
  const { user, isLoading: isAuthLoading } = useAuth()
  const read = useQuery({
    queryKey: queryKeys.expandedSourceLinks(request.id),
    queryFn: async () => {
      const [links, typed] = await Promise.all([
        pb.collection('bunk_request_sources').getFullList<SourceLink>({
          filter: `bunk_request = "${request.id}"`,
          sort: '-is_primary,created',
          expand: 'original_request',
        }),
        sourcesOf(request).includes(TYPED_IN)
          ? pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
              filter: `merged_into = "${request.id}" && source_field = "${TYPED_IN}"`,
              sort: 'created',
            })
          : [],
      ])
      return { links, typed }
    },
    enabled: !isAuthLoading && !!user && joined,
    staleTime: 60000,
  })
  // After a split the links stay on this request, so its source list says which still count.
  const counting = Array.isArray(request.source_fields) ? (request.source_fields as string[]) : []
  const { links = [], typed = [] } = read.data ?? {}
  // With no link of its own, the request the others were merged into was the one typed in.
  const own =
    counting.includes(TYPED_IN) && request.original_text && !links.some((link) => link.is_primary)
      ? [request]
      : []
  const answers = [
    ...links
      .filter((link) => counting.length === 0 || counting.includes(link.source_field))
      .map((link) => ({
        id: link.id || link.original_request,
        field: link.source_field,
        text: link.expand?.original_request?.content?.trim() ?? '',
        day: link.expand?.original_request?.created ?? '',
      })),
    ...[...own, ...typed].map((r) => ({
      id: r.id,
      field: TYPED_IN,
      text: r.original_text,
      day: r.created,
    })),
  ]
  return { ...read, answers }
}

/** Stands where the Split window names a source, when the read that tells it failed. */
const SOURCE_UNREAD = "source couldn't be read"

/** What the Split window lists: the kept request, then the ones merged into it, each with the source that is its own. */
export function useSplitSources(request: BunkRequestsResponse | null) {
  const { user, isLoading: isAuthLoading } = useAuth()
  const enabled = !isAuthLoading && !!user && !!request

  // Merged-away rows, read only to undo a merge: they feed no count, mark or alert.
  const absorbed = useQuery({
    queryKey: queryKeys.absorbedRequests(request?.id),
    queryFn: async () =>
      request
        ? pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
            filter: `merged_into = "${request.id}"`,
            sort: 'created',
          })
        : [],
    enabled,
  })
  // Which source was the kept request's own: the merge wrote over it with the strongest one.
  const own = useQuery({
    queryKey: queryKeys.ownSourceLink(request?.id),
    queryFn: async () =>
      request
        ? pb.collection('bunk_request_sources').getFullList<{ source_field: string }>({
            filter: `bunk_request = "${request.id}" && is_primary = true`,
          })
        : [],
    enabled,
  })

  // Its merged-in requests usually tell (`ownSourceField`), else its own link does. With neither, it is not known: the
  // strongest source is likely another request's.
  const ownSource = useMemo(() => {
    if (!request) return undefined
    const linked = own.data?.[0]?.source_field
    const link = !linked && (own.isLoadingError || absorbed.isLoadingError) ? SOURCE_UNREAD : linked
    // An unread list explains nothing, so nothing may be read off it.
    const mergedIn = absorbed.isLoadingError ? [request] : (absorbed.data ?? [])
    return ownSourceField(request, mergedIn, link) || 'Unknown'
  }, [request, absorbed.data, absorbed.isLoadingError, own.data, own.isLoadingError])

  const sourceLinks = useMemo(() => {
    const line = (r: BunkRequestsResponse, source_field: string, is_primary: boolean) => {
      const metadata = r.metadata as Record<string, unknown> | null
      return {
        original_request_id: r.id,
        source_field,
        original_content: metadata?.['original_text'] as string | undefined,
        created: r.created,
        parse_notes: metadata?.['parse_notes'] as string | undefined,
        is_primary,
        requested_person_name: r.requested_person_name || undefined,
        requestee_id: r.requestee_id,
        request_type: r.request_type,
        age_preference_target: r.age_preference_target,
      }
    }
    if (!request) return []
    return [
      line(request, ownSource ?? 'Unknown', true),
      ...(absorbed.data ?? []).map((r) => line(r, r.source_field || 'Unknown', false)),
    ]
  }, [request, absorbed.data, ownSource])

  return {
    sourceLinks,
    isLoadingSourceLinks: absorbed.isLoading || own.isLoading,
    sourceLinksFailed: absorbed.isLoadingError,
    sourceLinksStale: absorbed.isRefetchError,
    ownSourceFailed: own.isLoadingError && ownSource === SOURCE_UNREAD,
    onRetrySources: () => {
      if (absorbed.isLoadingError || absorbed.isRefetchError) void absorbed.refetch()
      if (own.isLoadingError) void own.refetch()
    },
  }
}
