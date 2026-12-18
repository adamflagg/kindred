import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { Card } from '../../../kit/CardSurface'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Pencil, RotateCcw, ShieldAlert } from 'lucide-react'
import type { RecordModel } from 'pocketbase'
import { useAuth } from '../../../contexts/AuthContext'
import { QueryGuard } from '../../../kit/QueryGuard'
import { usePermissions } from '../../../hooks/usePermissions'
import { Permission } from '../../../constants/permissions'
import {
  usePermissionDescriptions,
  useSaveDescription,
} from '../../../hooks/usePermissionDescriptions'
import type { ApiPermissionRegistry } from '../../../types/api-types'
import {
  canOpenUserDrawer,
  grantedVia,
  mergeDescriptions,
  overrideWriteFor,
  permissionHolders,
  type MergedPermission,
} from './usersPageModel'
import { pbErrorText } from './pbErrorText'
import { ScreenLink } from './CanDo'
import { HoldersPopover } from './HoldersPopover'
import { UserDrawer } from './UserDrawer'
import { Chip, ChipButton } from '../../../kit/Chip'
import type { UsersPageProps } from './types'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { KIT_FIELD_LOOKS } from '../../../kit/fieldLooks'

const GRID = 'grid grid-cols-[200px_minmax(0,1fr)_260px] gap-3.5'
const LOOK = TABLE_LOOK.permissionsGrid

type Entry = ApiPermissionRegistry['permissions'][number]

const peopleLabel = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`

/** The "N people" count when someone holds it (mock `.hcbtn`): opens who holds it. */
const HOLDERS_COUNT =
  'group text-primary hover:bg-primary/9 aria-expanded:bg-primary/14 ml-0.5 inline-flex items-center gap-0.5 rounded-md py-px pr-1 pl-[5px] text-[12.5px] leading-[18px] font-semibold whitespace-nowrap tabular-nums'

/** What each permission means in plain words, where to find it, who holds it (spec M1-M8). */
export function PermissionsTab(props: UsersPageProps) {
  const { registry } = props
  return (
    <QueryGuard
      isLoading={registry.isLoading}
      error={registry.error}
      data={registry.data}
      label="permissions"
    >
      {(reg) => <PermissionsBody {...props} reg={reg} />}
    </QueryGuard>
  )
}

function PermissionsBody({
  data,
  registry,
  url,
  reg,
}: UsersPageProps & { reg: ApiPermissionRegistry }) {
  const { isAdmin, hasPermission } = usePermissions()
  const { user: currentUser } = useAuth()
  const overrides = usePermissionDescriptions()
  const save = useSaveDescription()
  // A failed overrides query shows the defaults and offers no editing at all.
  const canEdit = isAdmin && !overrides.isError
  const merged = mergeDescriptions(reg.permissions, overrides.data ?? [])

  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [rowError, setRowError] = useState<{ code: string; msg: string } | null>(null)

  // One "who holds it" card at a time, anchored to the count that opened it.
  const [holdersOf, setHoldersOf] = useState<{ code: string; anchor: HTMLElement } | null>(null)
  const closeHolders = useCallback(() => setHoldersOf(null), [])
  // The Users table's drawer, opened from a name in that card.
  const [openUserId, setOpenUserId] = useState<string | null>(null)
  const openUser = openUserId ? data.users.find((u) => u.id === openUserId) : undefined
  const managesUsers = isAdmin || hasPermission(Permission.USERS_MANAGE)
  const canOpen = (u: RecordModel) => canOpenUserDrawer(u, currentUser?.id, managesUsers)

  const boxRef = useRef<HTMLDivElement>(null)
  const focusRef = useRef<HTMLDivElement>(null)
  const [maxHeight, setMaxHeight] = useState(240)

  useLayoutEffect(() => {
    const measure = () => {
      const top = boxRef.current?.getBoundingClientRect().top ?? 0
      const next = Math.max(240, window.innerHeight - top - 24)
      setMaxHeight((prev) => (prev === next ? prev : next))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  // R10: reads `focus` only and never writes the URL.
  const focus = url.focus
  useEffect(() => {
    if (focus) focusRef.current?.scrollIntoView({ block: 'center' })
  }, [focus])

  const startEdit = (m: MergedPermission<Entry>) => {
    setEditing(m.entry.codename)
    setDraft(m.description)
    setRowError(null)
  }
  const commit = (m: MergedPermission<Entry>) => {
    const write = overrideWriteFor(m.entry, m.overrideId, draft)
    if (write.kind === 'none') {
      setEditing(null)
      return
    }
    setRowError(null)
    save.mutate(write, {
      onSuccess: () => setEditing(null),
      onError: (e: Error) =>
        setRowError({
          code: m.entry.codename,
          msg: `Couldn't save: ${pbErrorText(e)}. Your wording is still here.`,
        }),
    })
  }
  const reset = (m: MergedPermission<Entry>) => {
    if (!m.overrideId) return
    setRowError(null)
    save.mutate(
      { kind: 'delete', id: m.overrideId },
      {
        onError: (e: Error) =>
          setRowError({ code: m.entry.codename, msg: `Couldn't reset: ${pbErrorText(e)}.` }),
      }
    )
  }

  const areas = [...new Set([...reg.areas, ...reg.permissions.map((p) => p.area)])]
    .map((area) => ({ area, rows: merged.filter((m) => m.entry.area === area) }))
    .filter((g) => g.rows.length > 0)

  return (
    <div data-testid="permissions-tab" className="space-y-2.5">
      <div
        data-testid="admin-strip"
        className="flex items-center gap-2 rounded-[10px] bg-purple-100/45 px-3 py-[7px] text-[13px] dark:bg-purple-900/20"
      >
        <ShieldAlert className="h-4 w-4 shrink-0 text-purple-700 dark:text-purple-400" />
        <span>
          <b>Admins can do everything</b>, plus these, which no permission grants:{' '}
          {reg.admin_only.join(', ')}.
        </span>
      </div>
      {/* Same box model as the scroll box and its cards (gutter, pr-1, 1px border, px-4),
          so the header columns sit over the card columns whether or not a scrollbar shows. */}
      <div className="[scrollbar-gutter:stable] overflow-hidden pr-1">
        <div className={`${GRID} ${LOOK.head}`}>
          <span>Permission</span>
          <span>What it lets someone do</span>
          <span>Granted by · people</span>
        </div>
      </div>
      <div
        data-testid="perm-scroll"
        ref={boxRef}
        className="flex [scrollbar-gutter:stable] flex-col gap-2.5 overflow-y-auto pr-1"
        style={{ maxHeight }}
      >
        {areas.map(({ area, rows }) => (
          <div key={area} data-testid={`perm-area-${area}`}>
            <h3 className="bg-background text-muted-foreground sticky top-0 z-[2] py-1 text-[11px] font-bold tracking-wider uppercase">
              {area}
            </h3>
            <Card surface="flat-bare" className="divide-border divide-y">
              {rows.map((m) => {
                const code = m.entry.codename
                const focused = focus === code
                const roles = grantedVia(code, data.roleLikes)
                const holders = permissionHolders(code, data.users, data.held)
                const isEditing = canEdit && editing === code
                return (
                  <div
                    key={code}
                    ref={focused ? focusRef : undefined}
                    data-testid={`perm-${code}`}
                    className={`${GRID} ${LOOK.row} ${focused ? 'bg-primary/8 shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''}`}
                  >
                    <div>
                      <span className="text-sm font-semibold">{m.entry.short}</span>
                      <code className="text-muted-foreground block font-mono text-[11.5px]">
                        {code}
                      </code>
                      {m.entry.screens.length === 0 && (
                        <Chip
                          shape="md-1.5x0-xs-m+f+leading-18+nowrap"
                          tone="rose-100.rose-700.d-rose-900_30.rose-300"
                          className="mt-1"
                        >
                          Not checked anywhere
                        </Chip>
                      )}
                    </div>
                    <div className="min-w-0">
                      {isEditing ? (
                        <div className="space-y-1.5">
                          <textarea
                            rows={3}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            className={`${KIT_FIELD_LOOKS.permissionNote} w-full`}
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              className={BUTTON_LOOK.solidSm}
                              disabled={save.isPending}
                              onClick={() => commit(m)}
                            >
                              <Check className="h-3.5 w-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              className={BUTTON_LOOK.quietSm}
                              onClick={() => {
                                setEditing(null)
                                setRowError(null)
                              }}
                            >
                              Cancel
                            </button>
                            <span className="text-muted-foreground text-[11.5px]">
                              Shown to everyone on this tab and in the user drawer.
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start gap-1.5 text-sm">
                          <span className="flex-1">{m.description}</span>
                          {canEdit && m.edited && (
                            <Chip shape="full-1.5xpx-10.5-m" tone="muted.muted-foreground.nodark">
                              Edited
                            </Chip>
                          )}
                          {canEdit && m.defaultChanged && (
                            <Chip
                              shape="full-1.5xpx-10.5-m"
                              tone="amber-100.amber-800.d-amber-900_40.amber-300"
                            >
                              Default changed
                            </Chip>
                          )}
                          {canEdit && m.overrideId && (
                            <button
                              type="button"
                              aria-label="Reset to default"
                              disabled={save.isPending}
                              title="Reset to default"
                              className="text-muted-foreground hover:text-foreground"
                              onClick={() => reset(m)}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              aria-label="Edit description"
                              title="Edit description"
                              className="text-muted-foreground hover:text-foreground"
                              onClick={() => startEdit(m)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                      {rowError?.code === code && (
                        <div className="mt-1 text-xs text-red-600">{rowError.msg}</div>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-dashed pt-1.5">
                        <span className="text-muted-foreground text-[10.5px] font-bold tracking-wider uppercase">
                          Find it in
                        </span>
                        {m.entry.screens.length === 0 ? (
                          <span className="text-muted-foreground text-[12.5px] italic">
                            No screen yet
                          </span>
                        ) : (
                          m.entry.screens.map((s) => (
                            <span key={s.path} className="text-[12.5px]">
                              <ScreenLink screen={s} />
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap content-start items-start gap-1">
                      {roles.map((r) => (
                        <ChipButton
                          key={r.id}
                          shape="md-2x0.5-12.5-m+leading-18+nowrap"
                          tone="primary_12.primary.nodark.hov"
                          onClick={() => url.setTab('roles', r.id)}
                        >
                          {r.name}
                        </ChipButton>
                      ))}
                      {holders.length === 0 ? (
                        <span className="text-muted-foreground text-[12px] tabular-nums">
                          {peopleLabel(0)}
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-expanded={holdersOf?.code === code}
                          title={`${holdersOf?.code === code ? 'Hide' : 'Show'} who holds it`}
                          className={HOLDERS_COUNT}
                          onClick={(e) => {
                            const anchor = e.currentTarget
                            setHoldersOf((was) => (was?.code === code ? null : { code, anchor }))
                          }}
                        >
                          <span className="underline-offset-3 group-hover:underline">
                            {peopleLabel(holders.length)}
                          </span>
                          {holdersOf?.code === code ? (
                            <ChevronUp className="h-[13px] w-[13px]" />
                          ) : (
                            <ChevronDown className="h-[13px] w-[13px]" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </Card>
          </div>
        ))}
      </div>
      {holdersOf && (
        <HoldersPopover
          code={holdersOf.code}
          anchor={holdersOf.anchor}
          clip={boxRef}
          data={data}
          canOpen={canOpen}
          onOpen={(id) => {
            setHoldersOf(null)
            setOpenUserId(id)
          }}
          onClose={closeHolders}
        />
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
