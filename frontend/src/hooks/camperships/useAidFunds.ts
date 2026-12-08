import { useQuery } from '@tanstack/react-query'

import { Permission } from '../../constants/permissions'
import { useAuth } from '../../contexts/AuthContext'
import { fetchAidFunds } from '../../services/camperships/aidApi'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'
import { useYear } from '../useCurrentYear'
import { usePermissions } from '../usePermissions'

/**
 * Every fund (the camp's own and archived ones included) with its terms for the season picked (who-pays spec §5).
 * `view` or `grantors`, as the route: development, which has no `view`, reads what it edits. Inherits the app's
 * cache defaults: every who-pays and fund write refreshes it (`invalidateAidMoneyQueries`'s `registry`), and a
 * ledger sync through the 'financial-aid' prefix.
 */
export function useAidFunds({ enabled = true }: { readonly enabled?: boolean } = {}) {
  const year = useYear()
  const { fetchWithAuth } = useApiWithAuth()
  const { isLoading: authLoading } = useAuth()
  const { hasPermission } = usePermissions()
  const allowed =
    hasPermission(Permission.FINANCIAL_AID_VIEW) || hasPermission(Permission.FINANCIAL_AID_GRANTORS)
  return useQuery({
    queryKey: queryKeys.aidFunds(year),
    queryFn: () => fetchAidFunds(fetchWithAuth, year),
    enabled: enabled && year > 0 && !authLoading && allowed,
  })
}
