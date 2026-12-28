import { formatDateLook } from '../../../kit/dateFormats'
import { Card } from '../../../kit/CardSurface'
import { EmptyPanel } from '../../../kit/States'
import { useMemo, useState } from 'react'
import { ChevronRight, Lock } from 'lucide-react'
import type { RecordModel } from 'pocketbase'
import { useAuth } from '../../../contexts/AuthContext'
import { usePermissions } from '../../../hooks/usePermissions'
import { Permission } from '../../../constants/permissions'
import { PagerInline } from '../../../kit/PagerInline'
import { FilterPill, ToolbarRow } from '../../../kit/ToolbarParts'
import { ToolbarSearch } from '../../../kit/ToolbarSearch'
import { Segmented } from '../../../kit/Segmented'
import { KeyRow, KeySwatch } from '../../../kit/Legend'
import {
  bucketCounts,
  canOpenUserDrawer,
  DEFAULT_SORT,
  displayName,
  EXEC_SLUG,
  filterUsers,
  freshness,
  pageOf,
  rolesAtoZ,
  sortUsers,
  type Bucket,
  type SortKey,
} from './usersPageModel'
import { UserDrawer } from './UserDrawer'
import { UserAvatar } from './UserAvatar'
import { Chip, ChipButton } from '../../../kit/Chip'
import type { UsersPageProps } from './types'
import { SortableColumnHeader } from '../../../kit/SortableColumnHeader'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

export const PER_PAGE = 15

const COLUMNS: Array<[SortKey, string]> = [
  ['person', 'Person'],
  ['email', 'Email'],
  ['roles', 'Roles'],
  ['last_active', 'Last active'],
  ['joined', 'Joined'],
]

const FRESH_DOT: Record<string, string> = {
  fresh: 'bg-emerald-500',
  stale: 'bg-amber-500',
  never: 'border border-muted-foreground/60',
  '': 'bg-muted-foreground/40',
}

const LOOK = TABLE_LOOK.users

export function UsersTable({ data, registry, url }: UsersPageProps) {
  const { user: currentUser } = useAuth()
  const { isAdmin, hasPermission } = usePermissions()
  const [search, setSearch] = useState('')
  const [openUserId, setOpenUserId] = useState<string | null>(null)

  const canSeeLastLogin = isAdmin || hasPermission(Permission.USERS_MANAGE)
  const canManage = (u: RecordModel) => canOpenUserDrawer(u, currentUser?.id, canSeeLastLogin)

  const counts = useMemo(() => bucketCounts(data.users, data.held), [data.users, data.held])
  // A ?role= naming a role that no longer exists is ignored: filtering by it would
  // show "Nobody matches" with no chip to clear.
  const roleFilter = url.roleId ? data.roles.find((r) => r.id === url.roleId) : undefined
  const roleId = roleFilter ? url.roleId : null
  // One role has a filter of its own, for as long as it exists; an old ?bucket=exec link shows everybody.
  const execRole = data.roles.find((r) => r.slug === EXEC_SLUG)
  const bucket = url.bucket === 'exec' && !execRole ? null : url.bucket
  const buckets: Array<[Bucket | null, string]> = [
    [null, 'All'],
    ['admin', 'Admin'],
    ...(execRole ? [['exec', execRole.name] as [Bucket, string]] : []),
    ['other', 'Other roles'],
    ['none', 'No role'],
  ]
  const filtered = useMemo(
    () => filterUsers(data.users, data.held, { search, bucket, roleId }),
    [data.users, data.held, search, bucket, roleId]
  )
  // A ?sort=last_active link opened by someone without that column falls back to the opening order.
  const { key: sortKey, dir: sortDir } =
    url.sort.key === 'last_active' && !canSeeLastLogin ? DEFAULT_SORT : url.sort
  const sorted = useMemo(
    () => sortUsers(filtered, data.held, { key: sortKey, dir: sortDir }),
    [filtered, data.held, sortKey, sortDir]
  )
  const paged = pageOf(sorted, url.page, PER_PAGE)
  const openUser = openUserId ? data.users.find((u) => u.id === openUserId) : undefined
  const now = new Date()

  return (
    <div data-testid="users-table" className="space-y-3">
      <ToolbarRow variant="users" data-testid="users-toolbar">
        <ToolbarSearch
          variant="users"
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            url.setPage(1)
          }}
          placeholder="Search name or email"
        />
        <Segmented<Bucket | 'all'>
          label="Show"
          // A role filter replaces the bucket, so no bucket reads as active beside it.
          value={roleFilter ? null : (bucket ?? 'all')}
          options={buckets.map(([id, label]) => ({
            value: id ?? 'all',
            label,
            count: id ? counts[id] : counts.all,
          }))}
          onChange={(id) =>
            url.setBucket(id === 'all' || (id === bucket && !roleFilter) ? null : id)
          }
        />
        {roleFilter && (
          <FilterPill
            variant="usersRole"
            data-testid="role-filter"
            clear={{
              type: 'button',
              'aria-label': 'Clear role filter',
              onClick: () => url.setRole(null),
            }}
          >
            Role: <b>{roleFilter.name}</b>
          </FilterPill>
        )}
        {canSeeLastLogin && (
          <KeyRow
            variant="freshness"
            items={[
              {
                key: 'fresh',
                swatch: <KeySwatch shape="pip" tone={FRESH_DOT['fresh'] ?? ''} />,
                label: 'this week',
              },
              {
                key: 'mid',
                swatch: <KeySwatch shape="pip" tone={FRESH_DOT[''] ?? ''} />,
                label: '8–45 days',
              },
              {
                key: 'stale',
                swatch: <KeySwatch shape="pip" tone={FRESH_DOT['stale'] ?? ''} />,
                label: '45+ days',
              },
              {
                key: 'never',
                swatch: <KeySwatch shape="pip" tone={FRESH_DOT['never'] ?? ''} />,
                label: 'never',
              },
            ]}
          />
        )}
        <PagerInline
          testId="users-pager"
          placementClass={canSeeLastLogin ? 'border-border border-l pl-3' : 'ml-auto'}
          count={
            paged.items.length === 0 ? (
              'Nobody matches'
            ) : (
              <>
                <b>{`${String(paged.start + 1)}–${String(paged.start + paged.items.length)}`}</b> of{' '}
                <b>{filtered.length}</b>
              </>
            )
          }
          page={paged.page}
          pages={paged.pages}
          onPageChange={url.setPage}
        />
      </ToolbarRow>

      {data.users.length === 0 ? (
        <EmptyPanel title="Users will appear here after signing in via Pocket ID" />
      ) : (
        <Card surface="flat" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className={LOOK.table}>
              <thead>
                <tr className={LOOK.headRow}>
                  {COLUMNS.filter(([key]) => key !== 'last_active' || canSeeLastLogin).map(
                    ([key, label]) => (
                      <SortableColumnHeader
                        key={key}
                        label={label}
                        direction={
                          sortKey !== key ? null : sortDir === 'asc' ? 'ascending' : 'descending'
                        }
                        onSort={() => url.toggleSort(key, { key: sortKey, dir: sortDir })}
                        className={LOOK.th}
                        // Browsers reset a button's text-transform, so the header's caps are set again here.
                        buttonClassName="uppercase"
                        {...(sortKey !== key && {
                          indicator: <span className="opacity-40">↕</span>,
                        })}
                      />
                    )
                  )}
                  <th className={LOOK.th} />
                </tr>
              </thead>
              <tbody>
                {paged.items.map((user) => {
                  const email = String(user['email'] ?? '')
                  const name = displayName(user)
                  const isSelf = user.id === currentUser?.id
                  const isAdminUser = Boolean(user['is_admin'])
                  const manageable = canManage(user)
                  const mine = rolesAtoZ(data.held.get(user.id) ?? [])
                  const lastSeen = String(user['last_seen'] ?? '')
                  const created = String(user['created'] ?? '')
                  const fresh = freshness(lastSeen, now)
                  const selected = openUserId === user.id
                  return (
                    <tr
                      key={user.id}
                      data-testid={`user-row-${user.id}`}
                      data-selected={selected || undefined}
                      onClick={manageable ? () => setOpenUserId(user.id) : undefined}
                      className={`border-border/50 border-b last:border-b-0 ${
                        selected ? 'bg-primary/8' : 'hover:bg-muted/50'
                      } ${manageable ? 'cursor-pointer' : ''}`}
                    >
                      <td
                        className={`${LOOK.td} ${selected ? 'shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''}`}
                      >
                        <div className="flex items-center gap-2.5">
                          <UserAvatar user={user} />
                          {manageable ? (
                            <button
                              type="button"
                              data-testid={`manage-${user.id}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setOpenUserId(user.id)
                              }}
                              className={BUTTON_LOOK.inkSemibold}
                            >
                              {name}
                            </button>
                          ) : (
                            <span className="text-foreground font-semibold">{name}</span>
                          )}
                          {isSelf && (
                            <Chip shape="pill" tone="stone">
                              you
                            </Chip>
                          )}
                        </div>
                      </td>
                      <td className={`${LOOK.td} text-muted-foreground`}>
                        <span className="block max-w-[260px] truncate">{email}</span>
                      </td>
                      <td className={LOOK.td}>
                        <div className="flex flex-nowrap gap-1">
                          {isAdminUser ? (
                            <Chip shape="role" tone="purple">
                              Admin · everything
                            </Chip>
                          ) : mine.length > 0 ? (
                            mine.map((role) => (
                              <ChipButton
                                key={role.id}
                                shape="role"
                                tone="ok"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  url.setRole(role.id)
                                }}
                              >
                                {role.name}
                              </ChipButton>
                            ))
                          ) : (
                            <span className="text-muted-foreground">No role</span>
                          )}
                        </div>
                      </td>
                      {canSeeLastLogin && (
                        <td
                          data-testid={`last-active-${user.id}`}
                          className={`${LOOK.td} text-muted-foreground`}
                        >
                          <span className="flex items-center gap-1.5">
                            <KeySwatch shape="pip" tone={FRESH_DOT[fresh] ?? ''} />
                            {lastSeen
                              ? formatDateLook(new Date(lastSeen.replace(' ', 'T')), 'fnsAgo')
                              : 'Never'}
                          </span>
                        </td>
                      )}
                      <td className={`${LOOK.td} text-muted-foreground`}>
                        {created
                          ? formatDateLook(new Date(created.replace(' ', 'T')), 'usMonthDayYear')
                          : ''}
                      </td>
                      <td className={`${LOOK.td} text-muted-foreground text-right`}>
                        {manageable ? (
                          <ChevronRight className="inline h-4 w-4" />
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs">
                            <Lock className="h-3 w-3" />
                            {isSelf
                              ? 'You'
                              : isAdminUser
                                ? 'Admin'
                                : canSeeLastLogin
                                  ? ''
                                  : 'View only'}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {openUser && (
        <UserDrawer
          user={openUser}
          data={data}
          registry={registry}
          onClose={() => setOpenUserId(null)}
        />
      )}
    </div>
  )
}
