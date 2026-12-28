import type { usePermissionNames } from '../../../hooks/usePermissionNames'
import type { useUsersPageData } from './useUsersPageData'
import type { useUsersPageUrl } from './useUsersPageUrl'

export type UsersPageData = ReturnType<typeof useUsersPageData>
export interface UsersPageProps {
  data: UsersPageData
  registry: ReturnType<typeof usePermissionNames>
  url: ReturnType<typeof useUsersPageUrl>
}
