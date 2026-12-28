/** What staff chose about names on Geographic Data, and undoing one choice. */
import { useQuery } from '@tanstack/react-query'

import * as geoService from '../services/geoService'
import type { SavedNameItem } from '../types/api-generated'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import { useGeoSave } from './useGeoData'

export function useSavedNames(category: string, year: number) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.geoSavedNames(category, year),
    queryFn: () => geoService.fetchSavedNames(category, year, fetchWithAuth),
    ...userDataOptions,
  })
}

/** Someone else undid this choice, or mapped the name again: the question asked was about what is no longer there. */
export function movedOn(error: unknown): boolean {
  return (
    error instanceof Error && 'status' in error && (error.status === 404 || error.status === 409)
  )
}

const UNDONE: Readonly<Partial<Record<SavedNameItem['kind'], string>>> = {
  approval: 'Undone.',
  rejection: 'Undone. The lists here show it after the next sync.',
}

export function useUndoSavedName() {
  return useGeoSave({
    save: (item: SavedNameItem, fetchWithAuth) => geoService.undoSavedName(item, fetchWithAuth),
    saved: ({ kind }) =>
      UNDONE[kind] ?? 'Undone. The lists here and Analytics show it after the next sync.',
    failed: "That wasn't undone.",
    refused: (error) =>
      movedOn(error)
        ? 'Someone changed this name since the list loaded. Here is the list as it is now.'
        : undefined,
  })
}
