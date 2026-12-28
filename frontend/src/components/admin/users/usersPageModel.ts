/**
 * Every count, filter and diff the Users page shows (spec 2026-10-01 §3.4, U5,
 * U10b–d, R4b, M6–M7). Pure: no React, no PocketBase.
 *
 * Counts join role links to the loaded people and roles, so an orphaned
 * user_roles row (prod has four) is never counted.
 */
import { sortRows, type CellValue, type SortDir } from '../../../kit/table'
import { tidyName } from '../../../utils/permissionNames'

export type Bucket = 'admin' | 'exec' | 'other' | 'none'
export const EXEC_SLUG = 'exec'

export interface UserLike {
  id: string
  is_admin?: boolean
  name?: string
  email?: string
  created?: string
  last_seen?: string
}
export interface RoleLike {
  id: string
  slug: string
  name: string
  permissions: string[]
}
export interface UserRoleLike {
  id: string
  user: string
  role: string
}

export function rolesByUser(
  users: UserLike[],
  userRoles: UserRoleLike[],
  roles: RoleLike[]
): Map<string, RoleLike[]> {
  const roleById = new Map(roles.map((r) => [r.id, r]))
  const out = new Map<string, RoleLike[]>(users.map((u) => [u.id, []]))
  for (const link of userRoles) {
    const list = out.get(link.user)
    const role = roleById.get(link.role)
    if (list && role && !list.includes(role)) list.push(role)
  }
  return out
}

export function bucketOf(user: UserLike, held: RoleLike[]): Bucket {
  if (user.is_admin) return 'admin'
  if (held.length === 0) return 'none'
  return held.some((r) => r.slug === EXEC_SLUG) ? 'exec' : 'other'
}

/**
 * Whether a person's row opens their role drawer: the viewer manages users,
 * and the person is neither the viewer nor an admin. The Users table and the
 * Permissions tab's "who holds it" list share this one rule.
 */
export function canOpenUserDrawer(
  user: UserLike,
  selfId: string | undefined,
  managesUsers: boolean
): boolean {
  return managesUsers && user.id !== selfId && !user.is_admin
}

export function bucketCounts(
  users: UserLike[],
  held: Map<string, RoleLike[]>
): Record<Bucket | 'all', number> {
  const c = { all: users.length, admin: 0, exec: 0, other: 0, none: 0 }
  for (const u of users) c[bucketOf(u, held.get(u.id) ?? [])] += 1
  return c
}

export function filterUsers<U extends UserLike>(
  users: U[],
  held: Map<string, RoleLike[]>,
  f: { search: string; bucket: Bucket | null; roleId: string | null }
): U[] {
  const q = f.search.trim().toLowerCase()
  return users.filter((u) => {
    const mine = held.get(u.id) ?? []
    if (q && !`${u.name ?? ''} ${u.email ?? ''}`.toLowerCase().includes(q)) return false
    if (f.bucket && bucketOf(u, mine) !== f.bucket) return false
    if (f.roleId && !mine.some((r) => r.id === f.roleId)) return false
    return true
  })
}

/** The name a row shows: a nameless person goes by the front of their email. */
export function displayName(user: UserLike): string {
  const name = user.name ?? ''
  return name === '' ? ((user.email ?? '').split('@')[0] ?? '') : name
}

export const SORT_KEYS = ['person', 'email', 'roles', 'last_active', 'joined'] as const
export type SortKey = (typeof SORT_KEYS)[number]
export interface UsersSort {
  key: SortKey
  dir: SortDir
}
/** The order the list opens in. */
export const DEFAULT_SORT: UsersSort = { key: 'person', dir: 'asc' }

/** The order the table lists a person's roles in, so two people with the same roles read and sort alike. */
export function rolesAtoZ(roles: RoleLike[]): RoleLike[] {
  return [...roles].sort((a, b) => a.name.localeCompare(b.name))
}

/** Each column sorts by what it shows; a blank ("No role", "Never") goes last either way. */
export function sortUsers<U extends UserLike>(
  users: U[],
  held: Map<string, RoleLike[]>,
  sort: UsersSort
): U[] {
  const value: Record<SortKey, (u: U) => CellValue> = {
    person: displayName,
    email: (u) => u.email ?? '',
    roles: (u) =>
      u.is_admin
        ? 'Admin'
        : rolesAtoZ(held.get(u.id) ?? [])
            .map((r) => r.name)
            .join(', '),
    last_active: (u) => u.last_seen ?? '',
    joined: (u) => u.created ?? '',
  }
  return sortRows(users, value[sort.key], sort.dir)
}

export function pageOf<T>(items: T[], page: number, perPage: number) {
  const pages = Math.max(1, Math.ceil(items.length / perPage))
  const current = Math.min(Math.max(1, page), pages)
  const start = (current - 1) * perPage
  return { items: items.slice(start, start + perPage), page: current, pages, start }
}

export function roleHolders<U extends UserLike>(
  roleId: string,
  users: U[],
  held: Map<string, RoleLike[]>
): U[] {
  return users.filter((u) => (held.get(u.id) ?? []).some((r) => r.id === roleId))
}

export function permissionHolders<U extends UserLike>(
  code: string,
  users: U[],
  held: Map<string, RoleLike[]>
): U[] {
  return users.filter(
    (u) => !u.is_admin && (held.get(u.id) ?? []).some((r) => r.permissions.includes(code))
  )
}

export function effectivePermissions(roles: RoleLike[]): Set<string> {
  return new Set(roles.flatMap((r) => r.permissions))
}

export function grantedVia(code: string, roles: RoleLike[]): RoleLike[] {
  return roles.filter((r) => r.permissions.includes(code))
}

/** Roles that add nothing, mapped to the other roles that cover them (U10c). */
export function redundantRoles(roles: RoleLike[]): Map<string, RoleLike[]> {
  const out = new Map<string, RoleLike[]>()
  for (const role of roles) {
    if (role.permissions.length === 0) continue
    const others = roles.filter((r) => r.id !== role.id)
    const cover = effectivePermissions(others)
    if (role.permissions.every((p) => cover.has(p))) {
      out.set(
        role.id,
        others.filter((o) => o.permissions.some((p) => role.permissions.includes(p)))
      )
    }
  }
  return out
}

export function draftDiff(saved: RoleLike[], draft: RoleLike[]) {
  const before = effectivePermissions(saved)
  const after = effectivePermissions(draft)
  return {
    added: draft.filter((r) => !saved.includes(r)),
    removed: saved.filter((r) => !draft.includes(r)),
    gained: new Set([...after].filter((p) => !before.has(p))),
    lost: new Set([...before].filter((p) => !after.has(p))),
  }
}

export interface ImpactLine {
  code: string
  kind: 'gain' | 'lose'
  affected: UserLike[]
  keep: UserLike[]
}

/** Who actually gains or loses each permission an edit to one role changes (R4b). */
export function roleEditImpact(
  roleId: string,
  current: string[],
  next: string[],
  holders: UserLike[],
  held: Map<string, RoleLike[]>
): ImpactLine[] {
  const viaOther = (u: UserLike, code: string) =>
    (held.get(u.id) ?? []).some((r) => r.id !== roleId && r.permissions.includes(code))
  const lines: ImpactLine[] = []
  for (const code of next.filter((c) => !current.includes(c))) {
    lines.push({
      code,
      kind: 'gain',
      affected: holders.filter((u) => !viaOther(u, code)),
      keep: [],
    })
  }
  for (const code of current.filter((c) => !next.includes(c))) {
    lines.push({
      code,
      kind: 'lose',
      affected: holders.filter((u) => !viaOther(u, code)),
      keep: holders.filter((u) => viaOther(u, code)),
    })
  }
  return lines
}

export type Freshness = 'fresh' | 'stale' | 'never' | ''
const DAY = 86_400_000

/** U8: green within 7 days, amber past 45, hollow when never seen. */
export function freshness(lastSeen: string, now: Date): Freshness {
  if (!lastSeen) return 'never'
  const days = (now.getTime() - new Date(lastSeen.replace(' ', 'T')).getTime()) / DAY
  if (days <= 7) return 'fresh'
  if (days > 45) return 'stale'
  return ''
}

interface RegistryEntry {
  codename: string
  description: string
  default_short: string
}
/** One row per permission an admin changed. A blank name or description is not changed. */
export interface OverrideRow {
  id: string
  codename: string
  name: string
  base_name: string
  description: string
  base_description: string
}
export interface MergedPermission<E extends RegistryEntry> {
  entry: E
  description: string
  override: OverrideRow | null
  edited: boolean
  defaultChanged: boolean
  renamed: boolean
  nameDefaultChanged: boolean
}

export function mergeDescriptions<E extends RegistryEntry>(
  entries: E[],
  overrides: OverrideRow[]
): Array<MergedPermission<E>> {
  const byCode = new Map(overrides.map((o) => [o.codename, o]))
  return entries.map((entry) => {
    const o = byCode.get(entry.codename) ?? null
    const edited = Boolean(o?.description)
    const renamed = Boolean(o?.name)
    return {
      entry,
      description: o?.description ? o.description : entry.description,
      override: o,
      edited,
      defaultChanged: edited && o?.base_description !== entry.description,
      renamed,
      nameDefaultChanged: renamed && o?.base_name !== entry.default_short,
    }
  })
}

type OverrideValues = Partial<Omit<OverrideRow, 'id' | 'codename'>>
export type OverrideWrite =
  | { kind: 'create'; codename: string; values: OverrideValues }
  | { kind: 'update'; id: string; values: OverrideValues }
  | { kind: 'delete'; id: string }
  | { kind: 'none' }

/**
 * One edit of a permission's name or its description. Blank, or the default itself, goes back to the
 * default (Review Focus 2). The other field is left alone, and the row goes with its last override.
 */
export function overrideWriteFor(
  { entry, override }: Pick<MergedPermission<RegistryEntry>, 'entry' | 'override'>,
  field: 'name' | 'description',
  text: string
): OverrideWrite {
  const base = field === 'name' ? entry.default_short : entry.description
  const typed = field === 'name' ? tidyName(text) : text.trim()
  const value = typed === base ? '' : typed
  if (!value) {
    if (!override?.[field]) return { kind: 'none' }
    if (!override[field === 'name' ? 'description' : 'name'])
      return { kind: 'delete', id: override.id }
  }
  const values: OverrideValues = { [field]: value, [`base_${field}`]: value && base }
  // The default name goes with every write but one that would clear the name's own "Default
  // changed": the audit log names the permission by it, and only the page knows it.
  if (field === 'name' || !override?.name) values.base_name = entry.default_short
  return override
    ? { kind: 'update', id: override.id, values }
    : { kind: 'create', codename: entry.codename, values }
}
