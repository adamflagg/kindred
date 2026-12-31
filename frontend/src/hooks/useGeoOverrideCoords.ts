/**
 * The spots staff saved and the ones that were looked up, for the Geographic map to draw over its built-in table.
 *
 * Returns a Map<string, LatLng> keyed by "category:canonical_name" for `getLocationCoordsWithOverrides`. Reads the
 * endpoint anyone signed in may call: the full rows need metrics.geo, and most people who open that page lack it.
 */

import { useQuery } from '@tanstack/react-query'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import { fetchPlaceCoords } from '../services/geoService'
import type { LatLng } from '../data/californiaGeo'

export function useGeoOverrideCoords(year: number) {
  const { fetchWithAuth } = useApiWithAuth()

  const query = useQuery({
    queryKey: queryKeys.geoOverrideCoords(year),
    queryFn: async () => {
      const places = await fetchPlaceCoords(year, fetchWithAuth)
      return new Map<string, LatLng>(
        places.map(({ category, name, lat, lng }) => [`${category}:${name}`, [lat, lng]])
      )
    },
    ...syncDataOptions,
  })

  return {
    data: query.data,
    isLoading: query.isLoading,
  }
}
