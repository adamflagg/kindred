import { useQuery } from '@tanstack/react-query'

import { Permission } from '../../constants/permissions'
import { useAuth } from '../../contexts/AuthContext'
import { fetchAidPricesReport } from '../../services/camperships/aidApi'
import { aidRetry } from '../../services/camperships/aidRetry'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'
import { useYear } from '../useCurrentYear'
import { usePermissions } from '../usePermissions'

/**
 * Prices beside aid (kindred#3668): one read, a row a season from 2022 to this one. Live only, and no control on the
 * page moves it. `view`. Refreshed like the page's other tables: every money write (the reports prefix) and a sync.
 */
export function useAidPricesReport() {
  const year = useYear()
  const { fetchWithAuth } = useApiWithAuth()
  const { isLoading: authLoading } = useAuth()
  const { hasPermission } = usePermissions()
  return useQuery({
    queryKey: queryKeys.aidReport(year, 'prices', {}),
    queryFn: () => fetchAidPricesReport(fetchWithAuth, year),
    enabled: year > 0 && !authLoading && hasPermission(Permission.FINANCIAL_AID_VIEW),
    retry: aidRetry,
  })
}
