import { Users as UsersIcon, ShieldCheck, KeyRound, Shield } from 'lucide-react'
import { QueryGuard } from '../kit/QueryGuard'
import { PageTab, PAGE_TAB_BAR } from '../kit/PageTab'
import { PageBand } from '../kit/PageBand'
import { usePermissionRegistry } from '../hooks/usePermissionRegistry'
import { useUsersPageUrl, type UsersTab } from './admin/users/useUsersPageUrl'
import { useUsersPageData } from './admin/users/useUsersPageData'
import { UsersTable } from './admin/users/UsersTable'
import { RolesMatrix } from './admin/users/RolesMatrix'
import { PermissionsTab } from './admin/users/PermissionsTab'

/** System Access (spec 2026-10-01 P1): the forest band holds the title and the three tabs. */
export default function Users() {
  const url = useUsersPageUrl()
  const data = useUsersPageData()
  const registry = usePermissionRegistry()
  const counted = !data.isLoading && !data.error
  const tabs: Array<[UsersTab, typeof UsersIcon, string, number | undefined]> = [
    ['users', UsersIcon, 'Users', counted ? data.users.length : undefined],
    ['roles', ShieldCheck, 'Roles', counted ? data.roles.length : undefined],
    ['permissions', KeyRound, 'Permissions', registry.data?.total],
  ]
  return (
    <div className="space-y-3.5">
      <PageBand
        variant="bar"
        icon={Shield}
        title="System Access"
        subtitle="Who can sign in, and what each role lets them do"
        stats={
          <div className={PAGE_TAB_BAR['on-band']}>
            {tabs.map(([id, Icon, label, count]) => (
              <PageTab
                key={id}
                look="on-band"
                type="button"
                active={url.tab === id}
                onClick={() => url.setTab(id)}
                icon={Icon}
                count={count}
              >
                {label}
              </PageTab>
            ))}
          </div>
        }
      />
      <QueryGuard
        isLoading={data.isLoading}
        error={data.error}
        data={data.isLoading ? undefined : data}
        label="access"
        onRetry={data.refetch}
      >
        {(d) =>
          url.tab === 'roles' ? (
            <RolesMatrix data={d} registry={registry} url={url} />
          ) : url.tab === 'permissions' ? (
            <PermissionsTab data={d} registry={registry} url={url} />
          ) : (
            <UsersTable data={d} registry={registry} url={url} />
          )
        }
      </QueryGuard>
    </div>
  )
}
