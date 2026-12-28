import { useMemo } from 'react'
import { withPermissionNames } from '../utils/permissionNames'
import { usePermissionDescriptions } from './usePermissionDescriptions'
import { usePermissionRegistry } from './usePermissionRegistry'

/**
 * The permission registry with the names admins gave. It waits for those names, so no screen shows a
 * default one that is about to change; if they can't be read, the default names show, also while they
 * are asked for again: a tab that is drawn from here reads them too, and taking it away for that read
 * would start the next one, without end.
 */
export function usePermissionNames({ enabled = true }: { enabled?: boolean } = {}) {
  const registry = usePermissionRegistry({ enabled })
  const overrides = usePermissionDescriptions({ enabled })
  const waiting = overrides.isLoading && overrides.errorUpdateCount === 0
  const data = useMemo(
    () =>
      registry.data && !waiting
        ? withPermissionNames(registry.data, overrides.data ?? [])
        : undefined,
    [registry.data, overrides.data, waiting]
  )
  return {
    data,
    isLoading: registry.isLoading || waiting,
    error: registry.error,
    refetch: registry.refetch,
  }
}
