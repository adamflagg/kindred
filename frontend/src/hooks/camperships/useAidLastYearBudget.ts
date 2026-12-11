import { useQuery } from '@tanstack/react-query'

import { Permission } from '../../constants/permissions'
import { useAuth } from '../../contexts/AuthContext'
import { fetchAidBudget } from '../../services/camperships/aidApi'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'
import { useYear } from '../useCurrentYear'
import { usePermissions } from '../usePermissions'

/**
 * Last season's Rounds & budget, live (#3034): the reference "last year's split" on each pool card divides what each
 * pool committed by round. It is the same read as `useAidBudget` for the year before the page's, never as of a past
 * day, so it shares the budget key prefix and every money write refreshes it. A failed read just leaves the bars off.
 */
export function useAidLastYearBudget() {
  const year = useYear()
  const { fetchWithAuth } = useApiWithAuth()
  const { isLoading: authLoading } = useAuth()
  const { hasPermission } = usePermissions()
  return useQuery({
    queryKey: queryKeys.aidBudget(year - 1, null, null),
    queryFn: () => fetchAidBudget(fetchWithAuth, year - 1, {}),
    enabled: year > 1 && !authLoading && hasPermission(Permission.FINANCIAL_AID_VIEW),
    retry: false,
  })
}
