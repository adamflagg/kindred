import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { KIT_BTN, KIT_BTN2, KIT_GLYPH_BTN } from '../../../kit/tokens'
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
import {
  nameProblem,
  type NamedPermission,
  type NamedPermissionRegistry,
} from '../../../utils/permissionNames'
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
import { TEXT_LOOK } from '../../../kit/textLooks'
import { KIT_FIELD, KIT_FIELD_AREA } from '../../../kit/tokens'

const GRID = 'grid grid-cols-[200px_minmax(0,1fr)_260px] gap-3.5'
const LOOK = TABLE_LOOK.permissionsGrid

type Entry = NamedPermission
type Field = 'name' | 'description'

/** What a refused save says about each field. */
const WORDING_FIELDS = {
  name: { label: 'Name', taken: 'another permission has this name' },
  description: { label: 'Description' },
  codename: {
    label: 'Permission',
    taken: 'another admin just changed this permission. Look at it again, then save',
  },
}

const peopleLabel = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`

/** What each permission means in plain words, where to find it, who holds it (spec M1-M8). */
export function PermissionsTab(props: UsersPageProps) {
  const { registry } = props
  return (
    <QueryGuard
      isLoading={registry.isLoading}
      error={registry.error}
      data={registry.data}
      label="permissions"
      onRetry={() => void registry.refetch()}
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
}: UsersPageProps & { reg: NamedPermissionRegistry }) {
  const { isAdmin, hasPermission } = usePermissions()
  const { user: currentUser } = useAuth()
  const overrides = usePermissionDescriptions()
  const save = useSaveDescription()
  // An overrides query that failed, or is being asked again, shows the defaults and offers no editing at all.
  const canEdit = isAdmin && !overrides.isError && overrides.data !== undefined
  const merged = mergeDescriptions(reg.permissions, overrides.data ?? [])

  // One field of one permission at a time.
  const [editing, setEditing] = useState<{ code: string; field: Field } | null>(null)
  const [draft, setDraft] = useState('')
  const [rowError, setRowError] = useState<{ code: string; field: Field; msg: string } | null>(null)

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

  const startEdit = (m: MergedPermission<Entry>, field: Field) => {
    setEditing({ code: m.entry.codename, field })
    setDraft(field === 'name' ? m.entry.short : m.description)
    setRowError(null)
  }
  const cancel = () => {
    setEditing(null)
    setRowError(null)
  }
  const write = (
    m: MergedPermission<Entry>,
    field: Field,
    text: string,
    failed: (why: string) => string,
    onSuccess?: () => void
  ) => {
    const change = overrideWriteFor(m, field, text)
    setRowError(null)
    if (change.kind === 'none') {
      onSuccess?.()
      return
    }
    save.mutate(change, {
      ...(onSuccess && { onSuccess }),
      onError: (e: Error) =>
        setRowError({
          code: m.entry.codename,
          field,
          msg: failed(pbErrorText(e, WORDING_FIELDS)),
        }),
    })
  }
  const commit = (m: MergedPermission<Entry>, field: Field) =>
    write(
      m,
      field,
      draft,
      (why) => `Couldn't save: ${why}. Your wording is still here.`,
      // Another edit may have been opened while this one was saving.
      () =>
        setEditing((open) =>
          open?.code === m.entry.codename && open.field === field ? null : open
        )
    )
  // Another edit may be open, so a reset closes nothing.
  const reset = (m: MergedPermission<Entry>, field: Field) =>
    write(m, field, '', (why) => `Couldn't reset: ${why}.`)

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
                const isEditing = (field: Field) =>
                  canEdit && editing?.code === code && editing.field === field
                const errorOf = (field: Field) =>
                  rowError?.code === code &&
                  rowError.field === field && (
                    <div className={`mt-1 text-xs ${TEXT_LOOK.warnText}`}>{rowError.msg}</div>
                  )
                return (
                  <div
                    key={code}
                    ref={focused ? focusRef : undefined}
                    data-testid={`perm-${code}`}
                    className={`${GRID} ${LOOK.row} ${focused ? 'bg-primary/8 shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''}`}
                  >
                    <div className="min-w-0">
                      {isEditing('name') ? (
                        <NameEditor
                          value={draft}
                          onChange={setDraft}
                          problem={nameProblem(draft, code, reg.permissions)}
                          pending={save.isPending}
                          onSave={() => commit(m, 'name')}
                          onCancel={cancel}
                        />
                      ) : (
                        <div className="flex items-start gap-1.5">
                          <span className="min-w-0 flex-1 text-sm font-semibold break-words">
                            {m.entry.short}
                          </span>
                          {canEdit && (
                            <EditGlyphs
                              edit="Rename"
                              reset={m.renamed ? 'Reset name to default' : null}
                              pending={save.isPending}
                              onEdit={() => startEdit(m, 'name')}
                              onReset={() => reset(m, 'name')}
                            />
                          )}
                        </div>
                      )}
                      {errorOf('name')}
                      <code className="text-muted-foreground block font-mono text-[11.5px]">
                        {code}
                      </code>
                      {m.renamed && (
                        // For everyone: the guide keeps the default names.
                        <span className="text-muted-foreground block text-[11.5px]">
                          Default name: {m.entry.default_short}
                        </span>
                      )}
                      {canEdit && m.nameDefaultChanged && (
                        <Chip shape="pill" tone="amber" className="mt-1">
                          Default changed
                        </Chip>
                      )}
                      {m.entry.screens.length === 0 && (
                        <Chip shape="pill" tone="red" className="mt-1">
                          Not checked anywhere
                        </Chip>
                      )}
                    </div>
                    <div className="min-w-0">
                      {isEditing('description') ? (
                        <div className="space-y-1.5">
                          <textarea
                            rows={3}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            className={`${KIT_FIELD_AREA} w-full`}
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              className={KIT_BTN}
                              disabled={save.isPending}
                              onClick={() => commit(m, 'description')}
                            >
                              <Check className="h-3.5 w-3.5" />
                              Save
                            </button>
                            <button type="button" className={KIT_BTN2} onClick={cancel}>
                              Cancel
                            </button>
                            <span className="text-muted-foreground text-[11.5px]">
                              Shown on this tab and in the role editor.
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start gap-1.5 text-sm">
                          <span className="flex-1">{m.description}</span>
                          {canEdit && m.edited && (
                            <Chip shape="pill" tone="stone">
                              Edited
                            </Chip>
                          )}
                          {canEdit && m.defaultChanged && (
                            <Chip shape="pill" tone="amber">
                              Default changed
                            </Chip>
                          )}
                          {canEdit && (
                            <EditGlyphs
                              edit="Edit description"
                              reset={m.edited ? 'Reset to default' : null}
                              pending={save.isPending}
                              onEdit={() => startEdit(m, 'description')}
                              onReset={() => reset(m, 'description')}
                            />
                          )}
                        </div>
                      )}
                      {errorOf('description')}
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
                          shape="role"
                          tone="ok"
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
                          className={`${BUTTON_LOOK.holdersCount} ml-0.5`}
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

/** The pencil, and before it the way back while an admin's own text stands. */
function EditGlyphs({
  edit,
  reset,
  pending,
  onEdit,
  onReset,
}: {
  edit: string
  /** Its name, or null while the default shows. */
  reset: string | null
  pending: boolean
  onEdit: () => void
  onReset: () => void
}) {
  return (
    <>
      {reset && (
        <button
          type="button"
          aria-label={reset}
          disabled={pending}
          title={reset}
          className={KIT_GLYPH_BTN}
          onClick={onReset}
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        aria-label={edit}
        title={edit}
        className={KIT_GLYPH_BTN}
        onClick={onEdit}
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
    </>
  )
}

/** The name, edited where it stands. Enter saves; a name it can't have says why and can't be saved. */
function NameEditor({
  value,
  onChange,
  problem,
  pending,
  onSave,
  onCancel,
}: {
  value: string
  onChange: (value: string) => void
  problem: string | null
  pending: boolean
  onSave: () => void
  onCancel: () => void
}) {
  const refused = pending || problem !== null
  return (
    <form
      className="mb-1 space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!refused) onSave()
      }}
    >
      <input
        aria-label="Name"
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${KIT_FIELD} w-full`}
      />
      {problem && <div className={`text-xs ${TEXT_LOOK.warnText}`}>{problem}</div>}
      <div className="flex items-center gap-2">
        <button type="submit" className={KIT_BTN} disabled={refused}>
          <Check className="h-3.5 w-3.5" />
          Save
        </button>
        <button type="button" className={KIT_BTN2} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="text-muted-foreground text-[11.5px]">
        Shown wherever this permission is listed. The guide keeps the default name.
      </div>
    </form>
  )
}
