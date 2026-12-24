import { useQuery } from '@tanstack/react-query'

import { Permission } from '../../constants/permissions'
import { useAuth } from '../../contexts/AuthContext'
import { fetchAidPastSeasons } from '../../services/camperships/aidApi'
import { aidRetry } from '../../services/camperships/aidRetry'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'
import { useYear } from '../useCurrentYear'
import { usePermissions } from '../usePermissions'

/**
 * The household page's past seasons (#3526), read when its tab opens so the page never waits on it. It inherits the
 * app's cache defaults, and its key sits under the household page's prefix, so every aid write refreshes it too.
 */
export function useAidPastSeasons(householdCmId: number) {
  const year = useYear()
  const { fetchWithAuth } = useApiWithAuth()
  const { isLoading: authLoading } = useAuth()
  const { hasPermission } = usePermissions()
  return useQuery({
    queryKey: queryKeys.aidPastSeasons(year, householdCmId),
    queryFn: () => fetchAidPastSeasons(fetchWithAuth, year, householdCmId),
    enabled:
      year > 0 && householdCmId > 0 && !authLoading && hasPermission(Permission.FINANCIAL_AID_VIEW),
    retry: aidRetry,
  })
}
