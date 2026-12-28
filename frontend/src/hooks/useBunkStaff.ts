/**
 * useBunkStaff - Who staffed each cabin in a season, from the server.
 *
 * The staff table itself is admin only (pay, contracts); `/api/metrics/bunk-staff` answers people with Staff retention
 * with the names and cabins alone, and adds a counselor's status for an admin.
 *
 * Returns Map<"sessionName|bunkName", BunkStaffInfo[]>, the keys the retention figures use: an all-gender session's
 * cabins are under its parent's name.
 */
import { useQuery } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import type { ApiBunkStaff } from '../types/api-types'

export interface BunkStaffInfo {
  name: string
  personId: string
  /** Resigned, dismissed…: comes for admins only. */
  status?: string
  /** The person's `retired_at` (OD-08 = a), only when CampMinder no longer returns them: the name wears the mark. */
  retiredAt?: string
}

export function useBunkStaff(year: number) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.bunkStaff(year),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/metrics/bunk-staff?year=${year}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? "Failed to fetch the cabins' staff", response.status)
      }
      const { cabins } = (await response.json()) as ApiBunkStaff
      return new Map<string, BunkStaffInfo[]>(
        cabins.map(({ session, bunk, staff }) => [
          `${session}|${bunk}`,
          staff.map((s) => ({
            name: s.name,
            personId: String(s.person_id),
            ...(s.status ? { status: s.status } : {}),
            ...(s.retired_at ? { retiredAt: s.retired_at } : {}),
          })),
        ])
      )
    },
    enabled: year > 0 && !isAuthLoading,
    ...syncDataOptions,
  })
}
