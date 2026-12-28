import { useMemo } from 'react'
import { withPermissionNames } from '../utils/permissionNames'
import { usePermissionDescriptions } from './usePermissionDescriptions'
import { usePermissionRegistry } from './usePermissionRegistry'

/**
 * The permission registry with the names admins gave. It waits for those names, so no screen shows a
 * default one that is about to change; if they can't be read, the default names show.
 */
export function usePermissionNames({ enabled = true }: { enabled?: boolean } = {}) {
  const registry = usePermissionRegistry({ enabled })
  const overrides = usePermissionDescriptions({ enabled })
  const data = useMemo(
    () =>
      registry.data && !overrides.isLoading
        ? withPermissionNames(registry.data, overrides.data ?? [])
        : undefined,
    [registry.data, overrides.data, overrides.isLoading]
  )
  return {
    data,
    isLoading: registry.isLoading || overrides.isLoading,
    error: registry.error,
    refetch: registry.refetch,
  }
}
