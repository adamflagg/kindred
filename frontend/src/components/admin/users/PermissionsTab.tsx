import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { KIT_BTN, KIT_BTN2, KIT_GLYPH_BTN } from '../../../kit/tokens'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Pencil, RotateCcw } from 'lucide-react'
import type { RecordModel } from 'pocketbase'
import { useAuth } from '../../../contexts/AuthContext'
import { QueryGuard } from '../../../kit/QueryGuard'
import { usePermissions } from '../../../hooks/usePermissions'
import { Permission } from '../../../constants/permissions'
import { ADMIN_ROWS, EVERYBODY_ROWS, PERMISSION_PAGES } from '../../../config/accessMap'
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
  peopleLabel,
  permissionHolders,
  type MergedPermission,
} from './usersPageModel'
import { pbErrorText } from './pbErrorText'
import { AccessRowsCard, FindItIn, MapCard, MapHead, MapRow } from './AccessMapParts'
import { HoldersPopover } from './HoldersPopover'
import { UserDrawer } from './UserDrawer'
import { Chip, ChipButton } from '../../../kit/Chip'
import { Segmented } from '../../../kit/Segmented'
import type { UsersPageProps } from './types'
import type { AccessKind } from './useUsersPageUrl'
import { TEXT_LOOK } from '../../../kit/textLooks'
import { KIT_FIELD, KIT_FIELD_AREA } from '../../../kit/tokens'

type Entry = NamedPermission
type Field = 'name' | 'description'

/** What a permission that is no use alone takes beside it, a chip each: "Needs Family detail too", or "Needs … " "or …". */
function needsLabels(code: string, permissions: Entry[]): string[] {
  // The server may already know a permission this page doesn't.
  const known: Partial<Record<string, { needs: readonly string[] }>> = PERMISSION_PAGES
  const names = (known[code]?.needs ?? []).map(
    (need) => permissions.find((p) => p.codename === need)?.short ?? need
  )
  if (names.length === 1) return names.map((name) => `Needs ${name} too`)
  return names.map((name, i) => (i === 0 ? `Needs ${name}` : `or ${name}`))
}

/** What a refused save says about each field. */
const WORDING_FIELDS = {
  name: { label: 'Name', taken: 'another permission has this name' },
  description: { label: 'Description' },
  codename: {
    label: 'Permission',
    taken: 'another admin just changed this permission. Look at it again, then save',
  },
}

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
  const { show } = url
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
      <div className="flex items-center gap-3">
        <Segmented<AccessKind | 'all'>
          label="Show"
          value={show ?? 'all'}
          options={[
            {
              value: 'all',
              label: 'All',
              count: EVERYBODY_ROWS.length + merged.length + ADMIN_ROWS.length,
            },
            { value: 'everybody', label: 'Everybody', count: EVERYBODY_ROWS.length },
            { value: 'permission', label: 'Needs a permission', count: merged.length },
            { value: 'admins', label: 'Admins only', count: ADMIN_ROWS.length },
          ]}
          onChange={(kind) => url.setShow(kind === 'all' ? null : kind)}
        />
        <span className="text-muted-foreground text-[13px]">
          Admins can do everything on this list.
        </span>
      </div>
      {/* Same box model as the scroll box and its cards (gutter, pr-1, 1px border, px-4),
          so the header columns sit over the card columns whether or not a scrollbar shows. */}
      <div className="[scrollbar-gutter:stable] overflow-hidden pr-1">
        <MapHead />
      </div>
      <div
        data-testid="perm-scroll"
        ref={boxRef}
        className="flex [scrollbar-gutter:stable] flex-col gap-2.5 overflow-y-auto pr-1"
        style={{ maxHeight }}
      >
        {(show ?? 'everybody') === 'everybody' && (
          <AccessRowsCard
            id="everybody"
            title="Everybody who signs in, no role needed"
            rows={EVERYBODY_ROWS}
            people={data.users.length}
          />
        )}
        {(show ?? 'permission') === 'permission' &&
          areas.map(({ area, rows }) => (
            <MapCard key={area} id={area} title={area}>
              {rows.map((m) => {
                const code = m.entry.codename
                const focused = focus === code
                const needs = needsLabels(code, reg.permissions)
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
                  <MapRow
                    key={code}
                    ref={focused ? focusRef : undefined}
                    testId={`perm-${code}`}
                    focused={focused}
                    name={
                      <>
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
                        {needs.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {needs.map((label) => (
                              <Chip key={label} shape="pill" tone="amber" title={label}>
                                {label}
                              </Chip>
                            ))}
                          </div>
                        )}
                        {m.entry.screens.length === 0 && (
                          <Chip shape="pill" tone="red" className="mt-1">
                            Not checked anywhere
                          </Chip>
                        )}
                      </>
                    }
                    does={
                      <>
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
                        <FindItIn screens={m.entry.screens} />
                      </>
                    }
                    who={
                      <>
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
                      </>
                    }
                  />
                )
              })}
            </MapCard>
          ))}
        {(show ?? 'admins') === 'admins' && (
          <AccessRowsCard
            id="admins"
            title="Admins only, no permission gives these"
            rows={ADMIN_ROWS}
            people={data.users.filter((u) => u['is_admin']).length}
          />
        )}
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
