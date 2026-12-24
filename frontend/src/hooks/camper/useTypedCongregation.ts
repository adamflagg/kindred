/**
 * What the family typed for their synagogue in one year, or null: no answer,
 * still loading, or a failed read. The camper record shows it only as a second
 * line under the tidied name, so there is no loading or error state to draw.
 */
import { useQuery } from '@tanstack/react-query'

import { useAuth } from '../../contexts/AuthContext'
import type { ApiTypedCongregationResponse } from '../../types/api-types'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'

export function useTypedCongregation(personCmId: number | null, year: number): string | null {
  const { isLoading: isAuthLoading } = useAuth()
  const { fetchWithAuth } = useApiWithAuth()
  const validPerson = personCmId !== null && Number.isFinite(personCmId) && personCmId > 0

  const { data } = useQuery({
    queryKey: queryKeys.typedCongregation(personCmId ?? 0, year),
    queryFn: async (): Promise<ApiTypedCongregationResponse> => {
      const response = await fetchWithAuth(
        `/api/campers/${String(personCmId)}/congregation?year=${String(year)}`
      )
      if (!response.ok) {
        throw new Error(`Failed to load the typed synagogue (${String(response.status)})`)
      }
      return response.json() as Promise<ApiTypedCongregationResponse>
    },
    enabled: !isAuthLoading && validPerson,
  })

  return data?.typed ?? null
}
