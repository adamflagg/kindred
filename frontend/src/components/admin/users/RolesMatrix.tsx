import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { Card } from '../../../kit/CardSurface'
import { useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { usePermissions } from '../../../hooks/usePermissions'
import { roleHolders } from './usersPageModel'
import { RoleDrawer } from './RoleDrawer'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'
import { Chip } from '../../../kit/Chip'
import type { UsersPageProps } from './types'
import { TABLE_LOOK } from '../../../kit/tableLooks'

const LOOK = TABLE_LOOK.rolesMatrix

const peopleLabel = (n: number) => (n === 0 ? 'no one' : `${n} ${n === 1 ? 'person' : 'people'}`)

interface Row {
  code: string
  short: string
  unused: boolean
  /** False in the registry fallback, where the codename is the only label. */
  named: boolean
}

/** The permissions × roles grid (spec R1–R3, R5). */
export function RolesMatrix({ data, registry, url }: UsersPageProps) {
  const { isAdmin } = usePermissions()
  // undefined = closed, null = creating, string = editing that role
  const [drawer, setDrawer] = useState<string | null | undefined>(undefined)
  const [scrolled, setScrolled] = useState(false)
  // A role just created: until the refetch lands it is not in data.roles, and the
  // drawer would render nothing. Keep showing the editor, then switch in place.
  const [createdId, setCreatedId] = useState<string | null>(null)

  const reg = registry.data
  const groups: Array<{ area: string | null; rows: Row[] }> = []
  if (reg) {
    const areas = [...reg.areas, ...reg.permissions.map((p) => p.area)]
    for (const area of [...new Set(areas)]) {
      const rows = reg.permissions
        .filter((p) => p.area === area)
        .map((p) => ({
          code: p.codename,
          short: p.short,
          unused: p.screens.length === 0,
          named: true,
        }))
      if (rows.length) groups.push({ area, rows })
    }
  } else {
    // Registry loading or failed (§6): bare codenames, under no area.
    const codes = [...new Set(data.roles.flatMap((r) => r.permissions))].sort()
    groups.push({
      area: null,
      rows: codes.map((code) => ({ code, short: code, unused: false, named: false })),
    })
  }

  const adminCount = data.users.filter((u) => Boolean(u['is_admin'])).length
  const colSpan = data.roles.length + 2
  // A role chip on the Permissions tab arrives as `focus`. Derived in render (R10):
  // local state wins once set; a focus that is not a role id opens nothing.
  const focusRole = url.focus && data.roles.some((r) => r.id === url.focus) ? url.focus : undefined
  const open = drawer !== undefined ? drawer : focusRole
  const selected = open ?? null
  const closeDrawer = () => {
    setDrawer(undefined)
    // Drop the URL focus too, or a reload would reopen the drawer.
    if (url.focus) url.setTab('roles')
  }

  return (
    <div data-testid="roles-matrix">
      <ToolbarRow variant="rolesHead">
        <ToolbarText variant="mutedSm">
          {data.roles.length} roles. Roles bundle permissions; a person can hold several. Only
          admins create or edit roles.
        </ToolbarText>
        {isAdmin && (
          <button
            type="button"
            className={BUTTON_LOOK.lodgePrimary13}
            onClick={() => setDrawer(null)}
          >
            <Plus className="h-3.5 w-3.5" />
            New role
          </button>
        )}
      </ToolbarRow>
      <Card surface="flat" className="overflow-hidden">
        <div
          data-testid="matrix-scroll"
          data-scrolled={scrolled}
          className="group overflow-x-auto"
          onScroll={(e) => setScrolled(e.currentTarget.scrollLeft > 0)}
        >
          <table className={LOOK.table}>
            <thead>
              <tr className={LOOK.headRow}>
                <th className={LOOK.pinHead}>Permission</th>
                <th className={`${LOOK.th} text-center`}>
                  <div className="flex flex-col items-center gap-[3px]">
                    Admin
                    <button
                      type="button"
                      data-testid="admin-count"
                      disabled={adminCount === 0}
                      className="text-muted-foreground enabled:hover:text-primary text-[11.5px] font-medium tabular-nums enabled:hover:underline"
                      onClick={() => url.setBucket('admin')}
                    >
                      {adminCount} {adminCount === 1 ? 'person' : 'people'}
                    </button>
                  </div>
                </th>
                {data.roles.map((r) => {
                  const n = roleHolders(r.id, data.users, data.held).length
                  return (
                    <th
                      key={r.id}
                      className={`${LOOK.th} text-center ${selected === r.id ? 'bg-primary/8' : ''}`}
                    >
                      <div className="flex flex-col items-center gap-[3px]">
                        <button
                          type="button"
                          data-testid={`role-open-${r.id}`}
                          className="hover:text-primary font-semibold hover:underline"
                          onClick={() => setDrawer(r.id)}
                        >
                          {r.name}
                        </button>
                        <button
                          type="button"
                          data-testid={`role-count-${r.id}`}
                          disabled={n === 0}
                          className="text-muted-foreground enabled:hover:text-primary text-[11.5px] font-medium tabular-nums enabled:hover:underline"
                          onClick={() => url.setRole(r.id)}
                        >
                          {peopleLabel(n)}
                        </button>
                      </div>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows
                  key={g.area ?? 'all'}
                  group={g}
                  colSpan={colSpan}
                  data={data}
                  selected={selected}
                  onJump={(code) => url.setTab('permissions', code)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {open !== undefined && (
        <RoleDrawer
          roleId={
            open !== null && open === createdId && !data.roles.some((r) => r.id === open)
              ? null
              : open
          }
          data={data}
          registry={registry}
          url={url}
          onClose={closeDrawer}
          onCreated={(id) => {
            setCreatedId(id)
            setDrawer(id)
          }}
        />
      )}
    </div>
  )
}

function GroupRows({
  group,
  colSpan,
  data,
  selected,
  onJump,
}: {
  group: { area: string | null; rows: Row[] }
  colSpan: number
  data: UsersPageProps['data']
  selected: string | null
  onJump: (code: string) => void
}) {
  return (
    <>
      {group.area && (
        <tr>
          <td colSpan={colSpan} className={LOOK.groupCell}>
            <span className="sticky left-2.5 inline-block">{group.area}</span>
          </td>
        </tr>
      )}
      {group.rows.map((row) => (
        <tr key={row.code}>
          <td data-testid={`matrix-pin-${row.code}`} className={LOOK.pinCell}>
            <button
              type="button"
              className={
                row.named
                  ? 'hover:text-primary text-sm font-semibold hover:underline'
                  : 'hover:text-primary font-mono text-[11px] hover:underline'
              }
              onClick={() => onJump(row.code)}
            >
              {row.short}
            </button>
            {row.unused && (
              <Chip
                shape="md-1.5x0-xs-m+f+leading-18+nowrap"
                tone="rose-100.rose-700.d-rose-900_30.rose-300"
                className="ml-1.5"
              >
                not checked anywhere
              </Chip>
            )}
            {row.named && (
              <span className="text-muted-foreground block font-mono text-[11px]">{row.code}</span>
            )}
          </td>
          <td className={LOOK.td}>
            <Check
              className="inline h-[17px] w-[17px] text-purple-700 dark:text-purple-400"
              strokeWidth={2.6}
            />
          </td>
          {data.roles.map((r) => (
            <td key={r.id} className={`${LOOK.td} ${selected === r.id ? 'bg-primary/8' : ''}`}>
              {r.permissions.includes(row.code) ? (
                <Check className="text-primary inline h-[17px] w-[17px]" strokeWidth={2.6} />
              ) : (
                <span className="text-border">·</span>
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}
