import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import type { OverrideRow, OverrideWrite } from '../components/admin/users/usersPageModel'
import { queryKeys } from '../utils/queryKeys'

/** Admins' own names and wording for permissions (spec §3.2). Inherits the app's default caching. */
export function usePermissionDescriptions({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.permissionDescriptions(),
    queryFn: () =>
      pb.collection('permission_descriptions').getFullList<OverrideRow>({ requestKey: null }),
    enabled,
  })
}

/** Writes one change to a permission's name or description. Admin-only by collection rule; audited as `roles`. */
export function useSaveDescription() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (write: OverrideWrite): Promise<void> => {
      const col = pb.collection('permission_descriptions')
      if (write.kind === 'create') {
        await col.create({ codename: write.codename, ...write.values })
      } else if (write.kind === 'update') {
        await col.update(write.id, write.values)
      } else if (write.kind === 'delete') {
        await col.delete(write.id)
      }
    },
    // After a refusal too: another admin's change is the likely reason, and the page must show it.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.permissionDescriptions() })
    },
  })
}
