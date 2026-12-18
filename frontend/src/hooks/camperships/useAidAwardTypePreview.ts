import { useQuery } from '@tanstack/react-query'

import { previewAidAwardType } from '../../services/camperships/aidApi'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'

/**
 * Round 1 as it stands and as the picked award type would price it (CS-5). One cached read per (request, type),
 * keyed under the household page so the write that refreshes the page drops it. A refusal is said at once.
 */
export function useAidAwardTypePreview(requestId: string, typeKey: string | null) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.aidAwardTypePreview(requestId, typeKey),
    queryFn: () => previewAidAwardType(fetchWithAuth, requestId, { type_key: typeKey }),
    retry: false,
  })
}
