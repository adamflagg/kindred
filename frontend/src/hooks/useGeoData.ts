/**
 * React Query hooks for geo management API.
 *
 * Wraps geoService functions with caching, invalidation, and auth.
 */

import { useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import toast from '../kit/toast'
import { formatCount } from '../utils/numberFormat'
import { queryKeys, userDataOptions, syncDataOptions } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import * as geoService from '../services/geoService'
import type { BatchResolveResponse, OverrideCreateData } from '../services/geoService'
import { mergeCanonical, approveSuggested, rejectSuggested } from '../services/geoService'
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
          queryKey: queryKeys.geoAllCanonicals(cat, year),
          queryFn: () => geoService.fetchAllCanonicals(cat, year, fetchWithAuth),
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
 */
export function useAllCanonicals(category: string, year: number, inUse = true) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoAllCanonicals(category, year, inUse),
    queryFn: () => geoService.fetchAllCanonicals(category, year, fetchWithAuth, inUse),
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
  enabled = false
) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoSources(category, canonicalName, year),
    queryFn: () => geoService.fetchSources(category, canonicalName, year, fetchWithAuth),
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
  /** Said when the server refuses it. */
  failed?: string | ((error: unknown) => string)
  /** Said once it is saved, when staff would otherwise look for it too early. Null says nothing. */
  saved?: (input: TInput) => string | null
  /** Said instead of `saved` by a save whose answer decides the words. */
  done?: (data: TData, input: TInput) => void
}

/** A save that gave campers another name: the page shows that at once, Analytics only after a sync. */
const RENAMED = 'Saved. Analytics shows it after the next sync.'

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
  failed = "That wasn't saved. Try again in a minute.",
  saved = () => null,
  done,
}: GeoSave<TData, TInput>) {
  const queryClient = useQueryClient()
  const { fetchWithAuth } = useApiWithAuth()
  return useMutation({
    mutationFn: (input: TInput) => save(input, fetchWithAuth),
    onSuccess: (data, input) => {
      done?.(data, input)
      const words = saved(input)
      if (words) toast.success(words)
    },
    onError: (error) => {
      toast.error(typeof failed === 'string' ? failed : failed(error))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.geoPrefix() })
    },
  })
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
 * What came of filling in the known names. It works through the whole season, so with "Active enrollees only" ticked
 * some of what is left may not be in the list: `listed` is what the list shows then.
 */
function sayWhatWasPlaced({ resolved, not_placed }: BatchResolveResponse, listed?: string[]) {
  const left = not_placed.length
  const placed = formatCount(resolved)
  if (left === 0) {
    if (resolved === 0) toast.success('They are all on the map already.')
    else
      toast.success(resolved === 1 ? 'It is on the map now.' : `All ${placed} are on the map now.`)
    return
  }
  const one = left === 1
  const hidden = listed && not_placed.some((name) => !listed.includes(name))
  const next =
    `Add ${one ? 'it' : 'them'} by hand.` +
    (hidden ? ` Untick "Active enrollees only" to see ${one ? 'it' : 'them all'}.` : '')
  if (resolved === 0) {
    toast.error(
      `${one ? 'It could not' : `None of the ${formatCount(left)} could`} be placed. ${next}`
    )
    return
  }
  toast.success(
    `${placed} ${resolved === 1 ? 'is' : 'are'} on the map now. ${formatCount(left)} could not be placed. ${next}`
  )
}

export function useBatchResolveCoords(category: string, year: number) {
  return useGeoSave({
    save: (_listed: string[] | undefined, fetchWithAuth) =>
      geoService.batchResolveCoords(category, year, fetchWithAuth),
    done: sayWhatWasPlaced,
    failed: "They aren't all filled in yet. Try again in a minute.",
  })
}

export function useMergeCanonical(category: string, year: number) {
  return useGeoSave({
    save: (data: { canonicalName: string; target: string }, fetchWithAuth) =>
      mergeCanonical(data.canonicalName, { target: data.target, category, year }, fetchWithAuth),
    saved: () => RENAMED,
  })
}

export function useApproveSuggested(category: string, year: number) {
  return useGeoSave({
    save: (
      data: { canonicalName: string; city?: string; state?: string; country?: string },
      fetchWithAuth
    ) => approveSuggested(data.canonicalName, { category, year, ...data }, fetchWithAuth),
  })
}

export function useRejectSuggested(category: string, year: number) {
  return useGeoSave({
    save: (data: { canonicalName: string }, fetchWithAuth) =>
      rejectSuggested(data.canonicalName, { category, year }, fetchWithAuth),
  })
}
