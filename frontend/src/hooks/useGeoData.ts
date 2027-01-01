/**
 * React Query hooks for geo management API.
 *
 * Wraps geoService functions with caching, invalidation, and auth.
 */

import { useEffect } from 'react'
import { useIsMutating, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import toast from '../kit/toast'
import { formatCount } from '../utils/numberFormat'
import { queryKeys, userDataOptions, syncDataOptions } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import * as geoService from '../services/geoService'
import type { BatchResolveResponse, OverrideCreateData } from '../services/geoService'
import {
  GeoSaveError,
  mergeCanonical,
  approveSuggested,
  rejectSuggested,
} from '../services/geoService'
import { GEO_CATEGORIES, type GeoCategory } from '../components/admin/geoConstants'

/**
 * Prefetch gaps + canonicals for non-active geo categories so tab switches are instant.
 * Fires on mount and whenever the active category changes.
 *
 * The prefetch is deferred via `requestIdleCallback` so it doesn't compete with the
 * active tab's initial paint and interactivity. Falls back to setTimeout for browsers
 * that don't expose requestIdleCallback (notably Safari pre-16.4).
 */
export function useGeoPagePrefetch(activeCategory: string, year: number, activeOnly: boolean) {
  const queryClient = useQueryClient()
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  useEffect(() => {
    // Skip while auth is restoring — firing fetchWithAuth without a token returns 401,
    // which trips the global handler in useApiWithAuth → /login redirect.
    if (isAuthLoading) return

    const doPrefetch = () => {
      const otherCategories: GeoCategory[] = GEO_CATEGORIES.filter((c) => c !== activeCategory)
      for (const cat of otherCategories) {
        void queryClient.prefetchQuery({
          queryKey: queryKeys.geoGaps(cat, year, activeOnly),
          queryFn: () => geoService.fetchGeoGaps(cat, year, fetchWithAuth, { activeOnly }),
          ...userDataOptions,
        })
        void queryClient.prefetchQuery({
          queryKey: queryKeys.geoAllCanonicals(cat, year, true, activeOnly),
          queryFn: () =>
            geoService.fetchAllCanonicals(cat, year, fetchWithAuth, { inUse: true, activeOnly }),
          ...syncDataOptions,
        })
      }
    }

    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(doPrefetch, { timeout: 2000 })
      return () => window.cancelIdleCallback?.(handle)
    }
    const handle = window.setTimeout(doPrefetch, 1)
    return () => window.clearTimeout(handle)
  }, [activeCategory, year, activeOnly, queryClient, fetchWithAuth, isAuthLoading])
}

export function useGeoGaps(category: string, year: number, activeOnly = true) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoGaps(category, year, activeOnly),
    queryFn: () => geoService.fetchGeoGaps(category, year, fetchWithAuth, { activeOnly }),
    ...userDataOptions,
  })
}

/**
 * Fetch all in-use canonicals for a category/year. Cached with syncDataOptions (1hr)
 * since this data only changes on sync. Used for instant client-side search.
 * Its counts follow "Active enrollees only", by the same rule as `useGeoGaps`.
 */
export function useAllCanonicals(category: string, year: number, inUse = true, activeOnly = true) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoAllCanonicals(category, year, inUse, activeOnly),
    queryFn: () =>
      geoService.fetchAllCanonicals(category, year, fetchWithAuth, { inUse, activeOnly }),
    ...syncDataOptions,
  })
}

export function useCanonicalSearch(category: string, query: string, year: number, enabled = true) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoCanonicals(category, query, year),
    queryFn: () => geoService.searchCanonicals(category, query, year, fetchWithAuth),
    enabled,
    ...userDataOptions,
  })
}

export function useCanonicalSources(
  category: string,
  canonicalName: string,
  year: number,
  enabled = false,
  activeOnly = true
) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoSources(category, canonicalName, year, activeOnly),
    queryFn: () =>
      geoService.fetchSources(category, canonicalName, year, fetchWithAuth, activeOnly),
    enabled,
    ...userDataOptions,
  })
}

export function useGeoOverrides(category: string, year: number) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoOverrides(category, year),
    queryFn: () => geoService.fetchOverrides(category, year, fetchWithAuth),
    ...userDataOptions,
  })
}

type FetchWithAuth = ReturnType<typeof useApiWithAuth>['fetchWithAuth']

interface GeoSave<TData, TInput> {
  save: (input: TInput, fetchWithAuth: FetchWithAuth) => Promise<TData>
  /** Said when it did not work, before the reason. */
  failed?: string
  /** All that is said instead, for a refusal this returns words for. */
  refused?: (error: unknown) => string | undefined
  /** Said once it is saved, when staff would otherwise look for it too early. Null says nothing. */
  saved?: (input: TInput) => string | null
  /** Said instead of `saved` by a save whose answer decides the words. */
  done?: (data: TData, input: TInput) => void
  /** The list a save belongs to, when its input does not name it: see `useLodgingPlacement`. */
  board?: readonly unknown[]
}

/** A save that gave campers another name: the page shows that at once, Analytics only after a sync. */
const RENAMED = 'Saved. Analytics shows it after the next sync.'

/** Why a save did not work: what the server has against it, or a fault that may pass. */
function reason(error: unknown): string {
  if (!(error instanceof GeoSaveError) || error.status < 400 || error.status >= 500)
    return 'Try again in a minute.'
  if (error.status === 403) return "It isn't allowed. Ask an admin to look at it."
  return error.detail ?? "It can't be saved as it is."
}

/**
 * Every save on the Geographic Data page. It makes all geo reads ask again, not only this category and season: a
 * spot or a name saved here is also on the map, behind "Search all", and in later seasons. Reads nobody is looking at
 * wait until they are opened. After a failure too, since a save can stop halfway.
 *
 * The app's default mutation handler signs out on a 401, and an `onError` here replaces it; `fetchWithAuth` does the
 * same by itself.
 */
export function useGeoSave<TData, TInput>({
  save,
  failed = "That wasn't saved.",
  refused,
  saved = () => null,
  done,
  board,
}: GeoSave<TData, TInput>) {
  const queryClient = useQueryClient()
  const { fetchWithAuth } = useApiWithAuth()
  const mutationKey = ['geo-save', ...(board ?? [])]
  // From the cache, not the mutation: see `useUnitMerge`.
  const saving = useIsMutating({ mutationKey })
  const mutation = useMutation({
    ...(board && { mutationKey }),
    mutationFn: (input: TInput) => save(input, fetchWithAuth),
    onSuccess: (data, input) => {
      done?.(data, input)
      const words = saved(input)
      if (words) toast.success(words)
    },
    onError: (error) => {
      toast.error(refused?.(error) ?? `${failed} ${reason(error)}`)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.geoPrefix() })
    },
  })
  return { ...mutation, isPending: board ? saving > 0 : mutation.isPending }
}

export function useCreateOverride() {
  return useGeoSave({
    save: geoService.createOverride,
    saved: ({ raw_value, canonical_name }) =>
      raw_value && raw_value !== canonical_name ? RENAMED : null,
  })
}

export function useUpdateOverride() {
  return useGeoSave({
    save: (
      { overrideId, data }: { overrideId: string; data: Partial<OverrideCreateData> },
      fetchWithAuth
    ) => geoService.updateOverride(overrideId, data, fetchWithAuth),
  })
}

/**
 * What came of filling in the known names. One the lookup did not find is for staff to add; one it gave no answer for
 * is asked for again at the next press. It works through the whole season, so with "Active enrollees only" ticked some
 * of what is left may not be in the list: `listed` is what the list shows then.
 */
function sayWhatWasPlaced(
  { resolved, not_placed, no_answer }: BatchResolveResponse,
  listed?: string[]
) {
  const byHand = not_placed.filter((name) => !no_answer.includes(name))
  const words: string[] = []
  if (not_placed.length === 0) {
    if (resolved === 0) words.push('They are all on the map already.')
    else if (resolved === 1) words.push('It is on the map now.')
    else words.push(`All ${formatCount(resolved)} are on the map now.`)
  } else if (resolved > 0) {
    words.push(`${formatCount(resolved)} ${resolved === 1 ? 'is' : 'are'} on the map now.`)
  }
  /** Who could not, said as "It" or "None of the 2" when that is everyone. */
  const couldNot = (count: number) => {
    if (resolved > 0 || count < not_placed.length) return `${formatCount(count)} could not`
    return count === 1 ? 'It could not' : `None of the ${formatCount(count)} could`
  }
  if (byHand.length > 0) {
    const one = byHand.length === 1
    words.push(`${couldNot(byHand.length)} be placed. Add ${one ? 'it' : 'them'} by hand.`)
    if (listed && byHand.some((name) => !listed.includes(name)))
      words.push(`Untick "Active enrollees only" to see ${one ? 'it' : 'them all'}.`)
  }
  if (no_answer.length > 0)
    words.push(`${couldNot(no_answer.length)} be looked up. Try again in a minute.`)
  const say = resolved === 0 && not_placed.length > 0 ? toast.error : toast.success
  say(words.join(' '))
}

export function useBatchResolveCoords(category: string, year: number) {
  return useGeoSave({
    board: ['fill-in', category, year],
    save: (_listed: string[] | undefined, fetchWithAuth) =>
      geoService.batchResolveCoords(category, year, fetchWithAuth),
    done: sayWhatWasPlaced,
    failed: "They aren't all filled in yet.",
  })
}

export function useMergeCanonical(category: string, year: number) {
  return useGeoSave({
    board: ['merge', category, year],
    save: (data: { canonicalName: string; target: string }, fetchWithAuth) =>
      mergeCanonical(data.canonicalName, { target: data.target, category, year }, fetchWithAuth),
    saved: () => RENAMED,
  })
}

export function useApproveSuggested(category: string, year: number) {
  return useGeoSave({
    board: ['approve', category, year],
    save: (
      data: { canonicalName: string; city?: string; state?: string; country?: string },
      fetchWithAuth
    ) => approveSuggested(data.canonicalName, { category, year, ...data }, fetchWithAuth),
  })
}

export function useRejectSuggested(category: string, year: number) {
  return useGeoSave({
    board: ['reject', category, year],
    save: (data: { canonicalName: string }, fetchWithAuth) =>
      rejectSuggested(data.canonicalName, { category, year }, fetchWithAuth),
  })
}
